package api

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"
)

const tokenTTL = 8 * time.Hour

// dummyHash is compared against when the email is unknown, so both paths cost the same.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("not-a-real-password"), bcrypt.DefaultCost)

// Claims is what we keep in the JWT and in the request context.
type Claims struct {
	UserID int64  `json:"uid"`
	Name   string `json:"name"`
	Role   string `json:"role"`
	jwt.RegisteredClaims
}

func (c *Claims) IsAdmin() bool { return c.Role == "admin" }

// ownerScope returns 0 for admins (see everything) or the user's id for sales reps.
// Every query uses it as: ($n = 0 OR owner_id = $n).
func (c *Claims) ownerScope() int64 {
	if c.IsAdmin() {
		return 0
	}
	return c.UserID
}

type ctxKey struct{}

func claimsFrom(ctx context.Context) *Claims { return ctx.Value(ctxKey{}).(*Claims) }

type User struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	Email     string    `json:"email"`
	Role      string    `json:"role"`
	CreatedAt time.Time `json:"created_at"`
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	in.Email = strings.TrimSpace(in.Email)
	var v validator
	v.check(in.Email != "", "email", "Email is required")
	v.check(in.Password != "", "password", "Password is required")
	if err := v.err(); err != nil {
		return err
	}

	var u User
	var hash string
	err := s.db.QueryRow(r.Context(),
		`SELECT id, name, email, role, created_at, password_hash FROM crm.users WHERE lower(email) = lower($1)`,
		in.Email).Scan(&u.ID, &u.Name, &u.Email, &u.Role, &u.CreatedAt, &hash)
	if errors.Is(err, pgx.ErrNoRows) {
		// Compare against a dummy hash anyway so response time does not reveal unknown emails.
		_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(in.Password))
		return newError(http.StatusUnauthorized, "INVALID_CREDENTIALS", "Email or password is incorrect")
	}
	if err != nil {
		return err
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Password)) != nil {
		return newError(http.StatusUnauthorized, "INVALID_CREDENTIALS", "Email or password is incorrect")
	}

	token, err := s.signToken(u)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": token, "user": u})
	return nil
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) error {
	c := claimsFrom(r.Context())
	var u User
	err := s.db.QueryRow(r.Context(), `SELECT id, name, email, role, created_at FROM crm.users WHERE id = $1`, c.UserID).
		Scan(&u.ID, &u.Name, &u.Email, &u.Role, &u.CreatedAt)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, u)
	return nil
}

func (s *Server) signToken(u User) (string, error) {
	now := time.Now()
	claims := Claims{
		UserID: u.ID, Name: u.Name, Role: u.Role,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   strconv.FormatInt(u.ID, 10),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(tokenTTL)),
			Issuer:    "leaddesk",
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(s.cfg.JWTSecret))
}

// requireAuth checks the Bearer token and stores its claims in the request context.
func (s *Server) requireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || raw == "" {
			writeJSON(w, http.StatusUnauthorized, newError(http.StatusUnauthorized, "UNAUTHENTICATED", "Please log in"))
			return
		}
		claims := &Claims{}
		_, err := jwt.ParseWithClaims(raw, claims, func(t *jwt.Token) (any, error) {
			return []byte(s.cfg.JWTSecret), nil
		}, jwt.WithValidMethods([]string{"HS256"}), jwt.WithIssuer("leaddesk"), jwt.WithExpirationRequired())
		if err != nil {
			writeJSON(w, http.StatusUnauthorized, newError(http.StatusUnauthorized, "UNAUTHENTICATED", "Your session has expired"))
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, claims)))
	})
}

func requireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !claimsFrom(r.Context()).IsAdmin() {
			writeJSON(w, http.StatusForbidden, errForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}
