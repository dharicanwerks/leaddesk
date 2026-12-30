package api

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

var stages = []string{"new", "contacted", "proposal", "negotiation", "won", "lost"}

func isClosed(stage string) bool { return stage == "won" || stage == "lost" }

type Deal struct {
	ID            int64      `json:"id"`
	Title         string     `json:"title"`
	ContactID     int64      `json:"contact_id"`
	ContactName   string     `json:"contact_name"`
	Company       *string    `json:"company"`
	OwnerID       int64      `json:"owner_id"`
	OwnerName     string     `json:"owner_name"`
	Stage         string     `json:"stage"`
	Value         float64    `json:"value"`
	ExpectedClose *string    `json:"expected_close"`
	LostReason    *string    `json:"lost_reason"`
	ClosedAt      *time.Time `json:"closed_at"`
	Version       int        `json:"version"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
}

const dealSelect = `
	SELECT d.id, d.title, d.contact_id, c.name, c.company, d.owner_id, u.name, d.stage, d.value::float8,
	       to_char(d.expected_close, 'YYYY-MM-DD'), d.lost_reason, d.closed_at, d.version, d.created_at, d.updated_at
	FROM crm.deals d
	JOIN crm.contacts c ON c.id = d.contact_id
	JOIN crm.users u ON u.id = d.owner_id`

func scanDeal(row pgx.CollectableRow) (Deal, error) {
	var d Deal
	err := row.Scan(&d.ID, &d.Title, &d.ContactID, &d.ContactName, &d.Company, &d.OwnerID, &d.OwnerName, &d.Stage,
		&d.Value, &d.ExpectedClose, &d.LostReason, &d.ClosedAt, &d.Version, &d.CreatedAt, &d.UpdatedAt)
	return d, err
}

// listDeals feeds the pipeline board: all open deals, plus deals closed in the last 30 days.
func (s *Server) listDeals(w http.ResponseWriter, r *http.Request) error {
	cl := claimsFrom(r.Context())
	owner := cl.ownerScope()
	if owner == 0 {
		owner, _ = strconv.ParseInt(r.URL.Query().Get("owner"), 10, 64)
	}
	q := escapeLike(strings.TrimSpace(r.URL.Query().Get("q")))
	rows, err := s.db.Query(r.Context(), dealSelect+`
		WHERE ($1::bigint = 0 OR d.owner_id = $1)
		  AND (d.stage NOT IN ('won','lost') OR d.closed_at > now() - interval '30 days')
		  AND ($2 = '' OR d.title ILIKE '%' || $2 || '%' OR c.name ILIKE '%' || $2 || '%' OR c.company ILIKE '%' || $2 || '%')
		ORDER BY d.updated_at DESC
		LIMIT 500`, owner, q)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, scanDeal)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, list)
	return nil
}

func (s *Server) findDeal(ctx context.Context, q pgx.Tx, cl *Claims, id int64, lock bool) (Deal, error) {
	sql := dealSelect + ` WHERE d.id = $1 AND ($2::bigint = 0 OR d.owner_id = $2)`
	if lock {
		sql += ` FOR UPDATE OF d`
	}
	var rows pgx.Rows
	var err error
	if q != nil {
		rows, err = q.Query(ctx, sql, id, cl.ownerScope())
	} else {
		rows, err = s.db.Query(ctx, sql, id, cl.ownerScope())
	}
	if err != nil {
		return Deal{}, err
	}
	return pgx.CollectExactlyOneRow(rows, scanDeal)
}

func (s *Server) getDeal(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	d, err := s.findDeal(r.Context(), nil, claimsFrom(r.Context()), id, false)
	if err != nil {
		return err
	}
	type event struct {
		From     *string   `json:"from_stage"`
		To       string    `json:"to_stage"`
		UserName *string   `json:"user_name"`
		At       time.Time `json:"at"`
	}
	rows, err := s.db.Query(r.Context(), `
		SELECT e.from_stage, e.to_stage, u.name, e.created_at
		FROM crm.deal_events e LEFT JOIN crm.users u ON u.id = e.user_id
		WHERE e.deal_id = $1 ORDER BY e.created_at DESC, e.id DESC`, id)
	if err != nil {
		return err
	}
	events, err := pgx.CollectRows(rows, pgx.RowToStructByPos[event])
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"deal": d, "events": events})
	return nil
}

type dealInput struct {
	Title         string  `json:"title"`
	ContactID     int64   `json:"contact_id"`
	Value         float64 `json:"value"`
	ExpectedClose string  `json:"expected_close"`
	Stage         string  `json:"stage"`
	OwnerID       int64   `json:"owner_id"`
	Version       int     `json:"version"`
}

func (in *dealInput) validate(creating bool) error {
	in.Title = strings.TrimSpace(in.Title)
	var v validator
	v.required(in.Title, "title", "Title", 150)
	v.check(in.Value >= 0 && in.Value <= 1e10, "value", "Value must be between 0 and 1,000 crore")
	if in.ExpectedClose != "" {
		_, ok := parseDate(in.ExpectedClose)
		v.check(ok, "expected_close", "Use a valid date")
	}
	if creating {
		v.check(in.ContactID > 0, "contact_id", "Choose a contact")
		if in.Stage == "" {
			in.Stage = "new"
		}
		v.check(slices.Contains(stages, in.Stage) && !isClosed(in.Stage), "stage", "New deals must start in an open stage")
	}
	return v.err()
}

func (s *Server) createDeal(w http.ResponseWriter, r *http.Request) error {
	var in dealInput
	if err := decode(r, &in); err != nil {
		return err
	}
	if err := in.validate(true); err != nil {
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
	// Default owner is the contact's owner; admins may pick someone else.
	owner := contact.OwnerID
	if cl.IsAdmin() && in.OwnerID > 0 {
		owner = in.OwnerID
	} else if !cl.IsAdmin() {
		owner = cl.UserID
	}

	var id int64
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `
			INSERT INTO crm.deals (title, contact_id, owner_id, stage, value, expected_close)
			VALUES ($1, $2, $3, $4, $5, NULLIF($6, '')::date) RETURNING id`,
			in.Title, in.ContactID, owner, in.Stage, in.Value, in.ExpectedClose).Scan(&id)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO crm.deal_events (deal_id, from_stage, to_stage, user_id) VALUES ($1, NULL, $2, $3)`,
			id, in.Stage, cl.UserID)
		return err
	})
	if err != nil {
		if isFKViolation(err) {
			return &Error{Status: http.StatusBadRequest, Code: "VALIDATION_ERROR", Message: "Choose a valid owner",
				Details: []FieldError{{"owner_id", "Choose a valid owner"}}}
		}
		return err
	}
	d, err := s.findDeal(ctx, nil, cl, id, false)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, d)
	return nil
}

var errStale = newError(http.StatusConflict, "STALE",
	"This deal was changed by someone else. The board has been refreshed with the latest data.")

// updateDeal edits title/value/close date/owner. The client sends the version it
// loaded; if someone saved in between, the update is rejected instead of overwriting.
func (s *Server) updateDeal(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var in dealInput
	if err := decode(r, &in); err != nil {
		return err
	}
	if err := in.validate(false); err != nil {
		return err
	}
	ctx, cl := r.Context(), claimsFrom(r.Context())
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		d, err := s.findDeal(ctx, tx, cl, id, true)
		if err != nil {
			return err
		}
		if d.Version != in.Version {
			return errStale
		}
		owner := d.OwnerID
		if cl.IsAdmin() && in.OwnerID > 0 {
			owner = in.OwnerID
		}
		_, err = tx.Exec(ctx, `
			UPDATE crm.deals SET title=$2, value=$3, expected_close=NULLIF($4, '')::date, owner_id=$5,
			       version = version + 1, updated_at = now()
			WHERE id = $1`, id, in.Title, in.Value, in.ExpectedClose, owner)
		return err
	})
	if err != nil {
		if isFKViolation(err) {
			return &Error{Status: http.StatusBadRequest, Code: "VALIDATION_ERROR", Message: "Choose a valid owner",
				Details: []FieldError{{"owner_id", "Choose a valid owner"}}}
		}
		return err
	}
	d, err := s.findDeal(ctx, nil, cl, id, false)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, d)
	return nil
}

// moveDeal changes the pipeline stage. It locks the row, checks the version,
// records the change in deal_events and sets/clears closed_at — all in one transaction.
func (s *Server) moveDeal(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var in struct {
		Stage      string `json:"stage"`
		Version    int    `json:"version"`
		LostReason string `json:"lost_reason"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	in.LostReason = strings.TrimSpace(in.LostReason)
	var v validator
	v.check(slices.Contains(stages, in.Stage), "stage", "Unknown stage")
	v.check(in.Stage != "lost" || in.LostReason != "", "lost_reason", "Tell us why the deal was lost")
	v.maxLen(in.LostReason, "lost_reason", "Reason", 300)
	if err := v.err(); err != nil {
		return err
	}

	ctx, cl := r.Context(), claimsFrom(r.Context())
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		d, err := s.findDeal(ctx, tx, cl, id, true)
		if err != nil {
			return err
		}
		if d.Version != in.Version {
			return errStale
		}
		if d.Stage == in.Stage {
			return nil
		}
		_, err = tx.Exec(ctx, `
			UPDATE crm.deals SET
			  stage = $2,
			  lost_reason = CASE WHEN $2 = 'lost' THEN $3 ELSE NULL END,
			  closed_at = CASE WHEN $2 IN ('won','lost') THEN now() ELSE NULL END,
			  version = version + 1, updated_at = now()
			WHERE id = $1`, id, in.Stage, in.LostReason)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO crm.deal_events (deal_id, from_stage, to_stage, user_id) VALUES ($1, $2, $3, $4)`,
			id, d.Stage, in.Stage, cl.UserID)
		return err
	})
	if err != nil {
		return err
	}
	d, err := s.findDeal(ctx, nil, cl, id, false)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, d)
	return nil
}

func (s *Server) deleteDeal(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	tag, err := s.db.Exec(r.Context(), `DELETE FROM crm.deals WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errNotFound
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
