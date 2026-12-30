package api

import (
	"net/http"
	"strings"
	"unicode"

	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"
)

type UserStats struct {
	User
	Contacts  int     `json:"contacts"`
	OpenDeals int     `json:"open_deals"`
	OpenValue float64 `json:"open_value"`
	WonValue  float64 `json:"won_value_90d"`
}

func (s *Server) listUsers(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.db.Query(r.Context(), `
		SELECT u.id, u.name, u.email, u.role, u.created_at,
		       (SELECT count(*) FROM crm.contacts c WHERE c.owner_id = u.id),
		       count(d.id) FILTER (WHERE d.stage NOT IN ('won','lost')),
		       COALESCE(sum(d.value) FILTER (WHERE d.stage NOT IN ('won','lost')), 0)::float8,
		       COALESCE(sum(d.value) FILTER (WHERE d.stage = 'won' AND d.closed_at > now() - interval '90 days'), 0)::float8
		FROM crm.users u
		LEFT JOIN crm.deals d ON d.owner_id = u.id
		GROUP BY u.id
		ORDER BY u.role, u.name`)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (UserStats, error) {
		var u UserStats
		err := row.Scan(&u.ID, &u.Name, &u.Email, &u.Role, &u.CreatedAt, &u.Contacts, &u.OpenDeals, &u.OpenValue, &u.WonValue)
		return u, err
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, list)
	return nil
}

// userOptions is the short list used by "owner" dropdowns.
func (s *Server) userOptions(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.db.Query(r.Context(), `SELECT id, name, role FROM crm.users ORDER BY name`)
	if err != nil {
		return err
	}
	type option struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
		Role string `json:"role"`
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[option])
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, list)
	return nil
}

func (s *Server) createUser(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Name     string `json:"name"`
		Email    string `json:"email"`
		Password string `json:"password"`
		Role     string `json:"role"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	in.Name, in.Email = strings.TrimSpace(in.Name), strings.ToLower(strings.TrimSpace(in.Email))

	var v validator
	v.required(in.Name, "name", "Name", 80)
	v.check(validEmail(in.Email), "email", "Enter a valid email")
	v.check(strongPassword(in.Password), "password", "Use at least 8 characters with a letter and a number")
	v.check(in.Role == "admin" || in.Role == "sales", "role", "Role must be admin or sales")
	if err := v.err(); err != nil {
		return err
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	var u User
	err = s.db.QueryRow(r.Context(), `
		INSERT INTO crm.users (name, email, password_hash, role) VALUES ($1, $2, $3, $4)
		RETURNING id, name, email, role, created_at`,
		in.Name, in.Email, string(hash), in.Role).Scan(&u.ID, &u.Name, &u.Email, &u.Role, &u.CreatedAt)
	if err != nil {
		if isUniqueViolation(err) {
			return &Error{Status: http.StatusConflict, Code: "DUPLICATE", Message: "This email is already used",
				Details: []FieldError{{"email", "This email is already used"}}}
		}
		return err
	}
	writeJSON(w, http.StatusCreated, u)
	return nil
}

func strongPassword(p string) bool {
	var letter, digit bool
	for _, c := range p {
		letter = letter || unicode.IsLetter(c)
		digit = digit || unicode.IsDigit(c)
	}
	return len(p) >= 8 && len(p) <= 72 && letter && digit
}
