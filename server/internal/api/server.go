// Package api holds the HTTP layer: routing, middleware and the JSON handlers.
package api

import (
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
	"github.com/go-chi/httprate"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dharicanwerks/leaddesk/server/internal/config"
)

type Server struct {
	db  *pgxpool.Pool
	cfg config.Config
}

func NewServer(db *pgxpool.Pool, cfg config.Config) *Server {
	return &Server{db: db, cfg: cfg}
}

// Routes builds the full router.
func (s *Server) Routes() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID, middleware.RealIP, requestLogger, middleware.Recoverer, securityHeaders)
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins: s.cfg.CORSOrigins,
		AllowedMethods: []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders: []string{"Authorization", "Content-Type"},
		MaxAge:         600,
	}))
	r.Use(httprate.LimitByIP(300, time.Minute)) // general limit per IP

	r.Get("/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	r.Route("/api", func(r chi.Router) {
		// Strict limit on login to slow down password guessing.
		r.With(httprate.LimitByIP(10, time.Minute)).Post("/auth/login", s.wrap(s.login))

		r.Group(func(r chi.Router) {
			r.Use(s.requireAuth)
			r.Get("/auth/me", s.wrap(s.me))

			r.Get("/users/options", s.wrap(s.userOptions))
			r.With(requireAdmin).Get("/users", s.wrap(s.listUsers))
			r.With(requireAdmin).Post("/users", s.wrap(s.createUser))

			r.Get("/contacts", s.wrap(s.listContacts))
			r.Post("/contacts", s.wrap(s.createContact))
			r.Post("/contacts/import", s.wrap(s.importContacts))
			r.Get("/contacts/{id}", s.wrap(s.getContact))
			r.Put("/contacts/{id}", s.wrap(s.updateContact))
			r.Delete("/contacts/{id}", s.wrap(s.deleteContact))

			r.Get("/deals", s.wrap(s.listDeals))
			r.Post("/deals", s.wrap(s.createDeal))
			r.Get("/deals/{id}", s.wrap(s.getDeal))
			r.Put("/deals/{id}", s.wrap(s.updateDeal))
			r.Patch("/deals/{id}/stage", s.wrap(s.moveDeal))
			r.With(requireAdmin).Delete("/deals/{id}", s.wrap(s.deleteDeal))

			r.Get("/activities", s.wrap(s.listActivities))
			r.Post("/activities", s.wrap(s.createActivity))
			r.Patch("/activities/{id}/done", s.wrap(s.setActivityDone))
			r.Delete("/activities/{id}", s.wrap(s.deleteActivity))

			r.Get("/dashboard", s.wrap(s.dashboard))
		})
	})

	r.NotFound(func(w http.ResponseWriter, r *http.Request) { writeJSON(w, http.StatusNotFound, errNotFound) })
	return r
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		next.ServeHTTP(w, r)
	})
}

func requestLogger(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		next.ServeHTTP(ww, r)
		if r.URL.Path != "/health" {
			slog.Info("http", "method", r.Method, "path", r.URL.Path, "status", ww.Status(),
				"ms", time.Since(start).Milliseconds())
		}
	})
}
