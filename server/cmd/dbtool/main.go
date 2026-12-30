// Command dbtool manages the database: migrate | seed | reset (drop, migrate, seed).
package main

import (
	"context"
	"fmt"
	"os"

	"github.com/dharicanwerks/leaddesk/server/internal/config"
	"github.com/dharicanwerks/leaddesk/server/internal/seed"
	"github.com/dharicanwerks/leaddesk/server/internal/store"
)

func main() {
	if len(os.Args) < 2 {
		fmt.Println("usage: dbtool migrate|seed|reset")
		os.Exit(2)
	}
	if err := run(os.Args[1]); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func run(cmd string) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx := context.Background()
	db, err := store.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()

	switch cmd {
	case "migrate":
		applied, err := store.Migrate(ctx, db)
		fmt.Println("applied:", applied)
		return err
	case "seed":
		return seed.Run(ctx, db)
	case "reset":
		if err := store.Reset(ctx, db); err != nil {
			return err
		}
		if _, err := store.Migrate(ctx, db); err != nil {
			return err
		}
		return seed.Run(ctx, db)
	default:
		return fmt.Errorf("unknown command %q", cmd)
	}
}
