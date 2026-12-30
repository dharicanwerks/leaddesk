package api

import (
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

var activityKinds = []string{"call", "meeting", "email", "task", "note"}

type Activity struct {
	ID          int64      `json:"id"`
	Kind        string     `json:"kind"`
	Subject     string     `json:"subject"`
	Notes       *string    `json:"notes"`
	DueAt       *time.Time `json:"due_at"`
	DoneAt      *time.Time `json:"done_at"`
	ContactID   int64      `json:"contact_id"`
	ContactName string     `json:"contact_name"`
	DealID      *int64     `json:"deal_id"`
	DealTitle   *string    `json:"deal_title"`
	OwnerID     int64      `json:"owner_id"`
	OwnerName   string     `json:"owner_name"`
	Overdue     bool       `json:"overdue"`
	CreatedAt   time.Time  `json:"created_at"`
}

const activitySelect = `
	SELECT a.id, a.kind, a.subject, a.notes, a.due_at, a.done_at, a.contact_id, c.name, a.deal_id, d.title,
	       a.owner_id, u.name, (a.done_at IS NULL AND a.due_at < now()), a.created_at
	FROM crm.activities a
	JOIN crm.contacts c ON c.id = a.contact_id
	JOIN crm.users u ON u.id = a.owner_id
	LEFT JOIN crm.deals d ON d.id = a.deal_id`

func scanActivity(row pgx.CollectableRow) (Activity, error) {
	var a Activity
	err := row.Scan(&a.ID, &a.Kind, &a.Subject, &a.Notes, &a.DueAt, &a.DoneAt, &a.ContactID, &a.ContactName,
		&a.DealID, &a.DealTitle, &a.OwnerID, &a.OwnerName, &a.Overdue, &a.CreatedAt)
	return a, err
}

// "Today" is a calendar day in India, not in the server's time zone.
const istToday = `(now() AT TIME ZONE 'Asia/Kolkata')::date`

var activityViews = map[string]string{
	"overdue":  `a.done_at IS NULL AND a.kind <> 'note' AND a.due_at < now()`,
	"today":    `a.done_at IS NULL AND a.kind <> 'note' AND a.due_at >= now() AND (a.due_at AT TIME ZONE 'Asia/Kolkata')::date = ` + istToday,
	"upcoming": `a.done_at IS NULL AND a.kind <> 'note' AND (a.due_at IS NULL OR (a.due_at AT TIME ZONE 'Asia/Kolkata')::date > ` + istToday + `)`,
	"done":     `a.done_at IS NOT NULL`,
}

func (s *Server) listActivities(w http.ResponseWriter, r *http.Request) error {
	cl := claimsFrom(r.Context())
	view := r.URL.Query().Get("view")
	cond, ok := activityViews[view]
	if !ok {
		view, cond = "overdue", activityViews["overdue"]
	}
	order := "a.due_at ASC NULLS LAST, a.id"
	if view == "done" {
		order = "a.done_at DESC, a.id DESC"
	}
	page := queryInt(r, "page", 1, 1, 10000)
	size := queryInt(r, "pageSize", 20, 5, 100)
	owner := cl.ownerScope()
	if owner == 0 {
		owner, _ = strconv.ParseInt(r.URL.Query().Get("owner"), 10, 64)
	}

	where := ` WHERE ($1::bigint = 0 OR a.owner_id = $1) AND ` + cond
	var total int
	if err := s.db.QueryRow(r.Context(), `SELECT count(*) FROM crm.activities a`+where, owner).Scan(&total); err != nil {
		return err
	}
	rows, err := s.db.Query(r.Context(), activitySelect+where+` ORDER BY `+order+` LIMIT $2 OFFSET $3`,
		owner, size, (page-1)*size)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, scanActivity)
	if err != nil {
		return err
	}

	// Counts for the tab badges.
	counts := map[string]int{}
	for _, v := range []string{"overdue", "today", "upcoming"} {
		var n int
		if err := s.db.QueryRow(r.Context(), `SELECT count(*) FROM crm.activities a WHERE ($1::bigint = 0 OR a.owner_id = $1) AND `+activityViews[v], owner).Scan(&n); err != nil {
			return err
		}
		counts[v] = n
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"data": list, "page": page, "pageSize": size, "total": total, "counts": counts,
	})
	return nil
}

func (s *Server) createActivity(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Kind      string `json:"kind"`
		Subject   string `json:"subject"`
		Notes     string `json:"notes"`
		DueAt     string `json:"due_at"` // RFC 3339
		ContactID int64  `json:"contact_id"`
		DealID    int64  `json:"deal_id"`
		Done      bool   `json:"done"` // log something that already happened
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	in.Subject = strings.TrimSpace(in.Subject)
	var v validator
	v.check(slices.Contains(activityKinds, in.Kind), "kind", "Choose a type")
	v.required(in.Subject, "subject", "Subject", 200)
	v.maxLen(in.Notes, "notes", "Notes", 2000)
	v.check(in.ContactID > 0, "contact_id", "Choose a contact")
	var due *time.Time
	if in.DueAt != "" {
		t, err := time.Parse(time.RFC3339, in.DueAt)
		v.check(err == nil, "due_at", "Use a valid date and time")
		due = &t
	}
	in.Done = in.Done || in.Kind == "note"
	v.check(in.Done || due != nil, "due_at", "Pick a due date")
	if err := v.err(); err != nil {
		return err
	}

	ctx, cl := r.Context(), claimsFrom(r.Context())
	contact, err := s.findContact(ctx, cl, in.ContactID)
	if errors.Is(err, pgx.ErrNoRows) {
		return &Error{Status: http.StatusBadRequest, Code: "VALIDATION_ERROR", Message: "Choose a valid contact",
			Details: []FieldError{{"contact_id", "Choose a valid contact"}}}
	}
	if err != nil {
		return err
	}
	var dealID *int64
	if in.DealID > 0 {
		// The deal must belong to the same contact.
		var ok bool
		if err := s.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM crm.deals WHERE id = $1 AND contact_id = $2)`,
			in.DealID, contact.ID).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return &Error{Status: http.StatusBadRequest, Code: "VALIDATION_ERROR", Message: "That deal belongs to another contact",
				Details: []FieldError{{"deal_id", "That deal belongs to another contact"}}}
		}
		dealID = &in.DealID
	}

	var id int64
	err = s.db.QueryRow(ctx, `
		INSERT INTO crm.activities (kind, subject, notes, due_at, done_at, contact_id, deal_id, owner_id)
		VALUES ($1, $2, $3, $4, CASE WHEN $8 THEN now() END, $5, $6, $7) RETURNING id`,
		in.Kind, in.Subject, optional(in.Notes), due, contact.ID, dealID, cl.UserID, in.Done).Scan(&id)
	if err != nil {
		return err
	}
	rows, err := s.db.Query(ctx, activitySelect+` WHERE a.id = $1`, id)
	if err != nil {
		return err
	}
	a, err := pgx.CollectExactlyOneRow(rows, scanActivity)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, a)
	return nil
}

func (s *Server) setActivityDone(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var in struct {
		Done bool `json:"done"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	tag, err := s.db.Exec(r.Context(), `
		UPDATE crm.activities SET done_at = CASE WHEN $3 THEN COALESCE(done_at, now()) END
		WHERE id = $1 AND kind <> 'note' AND ($2::bigint = 0 OR owner_id = $2)`,
		id, claimsFrom(r.Context()).ownerScope(), in.Done)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errNotFound
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Server) deleteActivity(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	tag, err := s.db.Exec(r.Context(), `DELETE FROM crm.activities WHERE id = $1 AND ($2::bigint = 0 OR owner_id = $2)`,
		id, claimsFrom(r.Context()).ownerScope())
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errNotFound
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
