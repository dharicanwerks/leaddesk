package api

import (
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var sources = []string{"website", "referral", "call", "event", "social", "other"}

type Contact struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	Company   *string   `json:"company"`
	Email     *string   `json:"email"`
	Phone     *string   `json:"phone"`
	City      *string   `json:"city"`
	Source    string    `json:"source"`
	OwnerID   int64     `json:"owner_id"`
	OwnerName string    `json:"owner_name"`
	OpenDeals int       `json:"open_deals"`
	OpenValue float64   `json:"open_value"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

const contactSelect = `
	SELECT c.id, c.name, c.company, c.email, c.phone, c.city, c.source, c.owner_id, u.name,
	       (SELECT count(*) FROM crm.deals d WHERE d.contact_id = c.id AND d.stage NOT IN ('won','lost')),
	       (SELECT COALESCE(sum(d.value), 0)::float8 FROM crm.deals d WHERE d.contact_id = c.id AND d.stage NOT IN ('won','lost')),
	       c.created_at, c.updated_at
	FROM crm.contacts c JOIN crm.users u ON u.id = c.owner_id`

func scanContact(row pgx.CollectableRow) (Contact, error) {
	var c Contact
	err := row.Scan(&c.ID, &c.Name, &c.Company, &c.Email, &c.Phone, &c.City, &c.Source, &c.OwnerID, &c.OwnerName,
		&c.OpenDeals, &c.OpenValue, &c.CreatedAt, &c.UpdatedAt)
	return c, err
}

func (s *Server) listContacts(w http.ResponseWriter, r *http.Request) error {
	c := claimsFrom(r.Context())
	q := r.URL.Query()
	page := queryInt(r, "page", 1, 1, 10000)
	size := queryInt(r, "pageSize", 20, 5, 100)

	// Sales reps only ever see their own contacts; admins can filter by owner.
	owner := c.ownerScope()
	if owner == 0 {
		owner, _ = strconv.ParseInt(q.Get("owner"), 10, 64)
	}
	where := `WHERE ($1::bigint = 0 OR c.owner_id = $1)
	            AND ($2 = '' OR c.source = $2)
	            AND ($3 = '' OR c.name ILIKE '%' || $3 || '%' OR c.company ILIKE '%' || $3 || '%' OR c.email ILIKE '%' || $3 || '%')`
	args := []any{owner, q.Get("source"), escapeLike(strings.TrimSpace(q.Get("q")))}

	var total int
	if err := s.db.QueryRow(r.Context(), `SELECT count(*) FROM crm.contacts c `+where, args...).Scan(&total); err != nil {
		return err
	}
	rows, err := s.db.Query(r.Context(), contactSelect+" "+where+` ORDER BY c.updated_at DESC, c.id DESC LIMIT $4 OFFSET $5`,
		append(args, size, (page-1)*size)...)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, scanContact)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, Paged[Contact]{Data: list, Page: page, PageSize: size, Total: total})
	return nil
}

// TimelineItem is one entry in a contact's history: an activity or a deal stage change.
type TimelineItem struct {
	Type      string    `json:"type"` // activity | stage
	Kind      string    `json:"kind"` // call/meeting/... or the new stage
	Title     string    `json:"title"`
	Detail    *string   `json:"detail"`
	UserName  *string   `json:"user_name"`
	At        time.Time `json:"at"`
	Done      bool      `json:"done"`
	DealTitle *string   `json:"deal_title"`
}

func (s *Server) getContact(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	ctx, cl := r.Context(), claimsFrom(r.Context())
	contact, err := s.findContact(ctx, cl, id)
	if err != nil {
		return err
	}

	rows, err := s.db.Query(ctx, dealSelect+` WHERE d.contact_id = $1 ORDER BY d.created_at DESC`, id)
	if err != nil {
		return err
	}
	deals, err := pgx.CollectRows(rows, scanDeal)
	if err != nil {
		return err
	}

	rows, err = s.db.Query(ctx, `
		SELECT 'activity', a.kind, a.subject, a.notes, u.name, COALESCE(a.done_at, a.due_at, a.created_at), a.done_at IS NOT NULL, d.title
		FROM crm.activities a JOIN crm.users u ON u.id = a.owner_id LEFT JOIN crm.deals d ON d.id = a.deal_id
		WHERE a.contact_id = $1 AND (a.done_at IS NOT NULL OR a.kind = 'note')
		UNION ALL
		SELECT 'stage', e.to_stage, d.title, e.from_stage, u.name, e.created_at, true, d.title
		FROM crm.deal_events e JOIN crm.deals d ON d.id = e.deal_id LEFT JOIN crm.users u ON u.id = e.user_id
		WHERE d.contact_id = $1
		ORDER BY 6 DESC
		LIMIT 100`, id)
	if err != nil {
		return err
	}
	timeline, err := pgx.CollectRows(rows, pgx.RowToStructByPos[TimelineItem])
	if err != nil {
		return err
	}

	rows, err = s.db.Query(ctx, activitySelect+` WHERE a.contact_id = $1 AND a.done_at IS NULL AND a.kind <> 'note' ORDER BY a.due_at NULLS LAST`, id)
	if err != nil {
		return err
	}
	open, err := pgx.CollectRows(rows, scanActivity)
	if err != nil {
		return err
	}

	writeJSON(w, http.StatusOK, map[string]any{"contact": contact, "deals": deals, "timeline": timeline, "openActivities": open})
	return nil
}

// findContact loads a contact the current user is allowed to see (404 otherwise).
func (s *Server) findContact(ctx context.Context, cl *Claims, id int64) (Contact, error) {
	rows, err := s.db.Query(ctx, contactSelect+` WHERE c.id = $1 AND ($2::bigint = 0 OR c.owner_id = $2)`, id, cl.ownerScope())
	if err != nil {
		return Contact{}, err
	}
	return pgx.CollectExactlyOneRow(rows, scanContact)
}

type contactInput struct {
	Name    string `json:"name"`
	Company string `json:"company"`
	Email   string `json:"email"`
	Phone   string `json:"phone"`
	City    string `json:"city"`
	Source  string `json:"source"`
	OwnerID int64  `json:"owner_id"`
}

func (in *contactInput) normalize() {
	in.Name = strings.TrimSpace(in.Name)
	in.Company = strings.TrimSpace(in.Company)
	in.Email = strings.ToLower(strings.TrimSpace(in.Email))
	in.Phone = strings.TrimSpace(in.Phone)
	in.City = strings.TrimSpace(in.City)
	in.Source = strings.ToLower(strings.TrimSpace(in.Source))
	if in.Source == "" {
		in.Source = "website"
	}
}

func (in *contactInput) validate() []FieldError {
	var v validator
	v.required(in.Name, "name", "Name", 120)
	v.maxLen(in.Company, "company", "Company", 120)
	v.check(in.Email == "" || validEmail(in.Email), "email", "Enter a valid email")
	v.maxLen(in.Email, "email", "Email", 160)
	v.check(in.Phone == "" || validPhone(in.Phone), "phone", "Enter a valid phone number")
	v.maxLen(in.City, "city", "City", 80)
	v.check(slices.Contains(sources, in.Source), "source", "Choose a valid source")
	return v.errs
}

// ownerFor decides who owns a new or edited record: sales reps always own their
// own records; admins may assign any user (default: themselves).
func ownerFor(cl *Claims, requested int64) int64 {
	if cl.IsAdmin() && requested > 0 {
		return requested
	}
	return cl.UserID
}

func (s *Server) createContact(w http.ResponseWriter, r *http.Request) error {
	var in contactInput
	if err := decode(r, &in); err != nil {
		return err
	}
	in.normalize()
	if errs := in.validate(); len(errs) > 0 {
		return (&validator{errs}).err()
	}
	cl := claimsFrom(r.Context())
	var id int64
	err := s.db.QueryRow(r.Context(), `
		INSERT INTO crm.contacts (name, company, email, phone, city, source, owner_id)
		VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
		in.Name, optional(in.Company), optional(in.Email), optional(in.Phone), optional(in.City), in.Source,
		ownerFor(cl, in.OwnerID)).Scan(&id)
	if err != nil {
		return contactWriteError(err)
	}
	c, err := s.findContact(r.Context(), cl, id)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, c)
	return nil
}

func (s *Server) updateContact(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var in contactInput
	if err := decode(r, &in); err != nil {
		return err
	}
	in.normalize()
	if errs := in.validate(); len(errs) > 0 {
		return (&validator{errs}).err()
	}
	cl := claimsFrom(r.Context())
	existing, err := s.findContact(r.Context(), cl, id)
	if err != nil {
		return err
	}
	owner := existing.OwnerID
	if cl.IsAdmin() && in.OwnerID > 0 {
		owner = in.OwnerID
	}
	_, err = s.db.Exec(r.Context(), `
		UPDATE crm.contacts SET name=$2, company=$3, email=$4, phone=$5, city=$6, source=$7, owner_id=$8, updated_at=now()
		WHERE id = $1`,
		id, in.Name, optional(in.Company), optional(in.Email), optional(in.Phone), optional(in.City), in.Source, owner)
	if err != nil {
		return contactWriteError(err)
	}
	c, err := s.findContact(r.Context(), cl, id)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, c)
	return nil
}

func (s *Server) deleteContact(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	tag, err := s.db.Exec(r.Context(), `DELETE FROM crm.contacts WHERE id = $1 AND ($2::bigint = 0 OR owner_id = $2)`,
		id, claimsFrom(r.Context()).ownerScope())
	if err != nil {
		if isFKViolation(err) {
			return newError(http.StatusConflict, "IN_USE", "This contact has deals. Delete or move the deals first.")
		}
		return err
	}
	if tag.RowsAffected() == 0 {
		return errNotFound
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func contactWriteError(err error) error {
	if isUniqueViolation(err) {
		return &Error{Status: http.StatusConflict, Code: "DUPLICATE", Message: "A contact with this email already exists",
			Details: []FieldError{{"email", "A contact with this email already exists"}}}
	}
	if isFKViolation(err) {
		return &Error{Status: http.StatusBadRequest, Code: "VALIDATION_ERROR", Message: "Choose a valid owner",
			Details: []FieldError{{"owner_id", "Choose a valid owner"}}}
	}
	return err
}

// importContacts reads a CSV (header: name,company,email,phone,city,source),
// validates every row, and inserts the valid ones in a single transaction.
// Rows whose email already exists are skipped, not duplicated.
func (s *Server) importContacts(w http.ResponseWriter, r *http.Request) error {
	const maxRows = 500
	reader := csv.NewReader(io.LimitReader(r.Body, 512<<10))
	reader.FieldsPerRecord = -1
	reader.TrimLeadingSpace = true

	header, err := reader.Read()
	if err != nil {
		return newError(http.StatusBadRequest, "BAD_CSV", "The file is empty or is not a CSV")
	}
	col := map[string]int{}
	for i, h := range header {
		col[strings.ToLower(strings.TrimSpace(strings.TrimPrefix(h, "\ufeff")))] = i
	}
	if _, ok := col["name"]; !ok {
		return newError(http.StatusBadRequest, "BAD_CSV", "The first row must be a header with at least a \"name\" column")
	}
	get := func(rec []string, key string) string {
		if i, ok := col[key]; ok && i < len(rec) {
			return rec[i]
		}
		return ""
	}

	type rowError struct {
		Row     int    `json:"row"`
		Message string `json:"message"`
	}
	var valid []contactInput
	var rowErrors []rowError
	for line := 2; ; line++ {
		rec, err := reader.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return newError(http.StatusBadRequest, "BAD_CSV", fmt.Sprintf("Row %d could not be read", line))
		}
		if len(valid)+len(rowErrors) >= maxRows {
			return newError(http.StatusBadRequest, "TOO_MANY_ROWS", fmt.Sprintf("Import at most %d rows at a time", maxRows))
		}
		in := contactInput{Name: get(rec, "name"), Company: get(rec, "company"), Email: get(rec, "email"),
			Phone: get(rec, "phone"), City: get(rec, "city"), Source: get(rec, "source")}
		in.normalize()
		if errs := in.validate(); len(errs) > 0 {
			rowErrors = append(rowErrors, rowError{line, errs[0].Message})
			continue
		}
		valid = append(valid, in)
	}

	owner := claimsFrom(r.Context()).UserID
	imported := 0
	err = pgx.BeginFunc(r.Context(), s.db, func(tx pgx.Tx) error {
		for _, in := range valid {
			tag, err := tx.Exec(r.Context(), `
				INSERT INTO crm.contacts (name, company, email, phone, city, source, owner_id)
				VALUES ($1, $2, $3, $4, $5, $6, $7)
				ON CONFLICT (lower(email)) WHERE email IS NOT NULL DO NOTHING`,
				in.Name, optional(in.Company), optional(in.Email), optional(in.Phone), optional(in.City), in.Source, owner)
			if err != nil {
				return err
			}
			imported += int(tag.RowsAffected())
		}
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"imported": imported, "skipped": len(valid) - imported, "errors": rowErrors,
	})
	return nil
}

func escapeLike(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}

func isUniqueViolation(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505"
}

func isFKViolation(err error) bool {
	var pg *pgconn.PgError
	// 23503 = foreign_key_violation, 23001 = restrict_violation (ON DELETE RESTRICT)
	return errors.As(err, &pg) && (pg.Code == "23503" || pg.Code == "23001")
}
