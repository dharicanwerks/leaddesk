// Command api runs the LeadDesk HTTP server.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/dharicanwerks/leaddesk/server/internal/api"
	"github.com/dharicanwerks/leaddesk/server/internal/config"
	"github.com/dharicanwerks/leaddesk/server/internal/seed"
	"github.com/dharicanwerks/leaddesk/server/internal/store"
)

func main() {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, nil)))
	if err := run(); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := store.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()

	// Apply any pending migrations on start-up so a fresh deploy is ready to use.
	if applied, err := store.Migrate(ctx, db); err != nil {
		return err
	} else if len(applied) > 0 {
		slog.Info("migrations applied", "files", applied)
	}

	// Demo mode: refresh sample data when it gets old, so dates on the dashboard stay current.
	if cfg.DemoReseedDays > 0 {
		last := seed.LastSeeded(ctx, db)
		if time.Since(last) > time.Duration(cfg.DemoReseedDays)*24*time.Hour {
			slog.Info("refreshing demo data", "last_seeded", last)
			if err := seed.Run(ctx, db); err != nil {
				return err
			}
		}
	}

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           api.NewServer(db, cfg).Routes(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		slog.Info("LeadDesk API listening", "port", cfg.Port)
		errCh <- srv.ListenAndServe()
	}()

	select {
	case err := <-errCh:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		slog.Info("shutting down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(shutdownCtx)
	}
	return nil
}
