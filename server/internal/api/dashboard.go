package api

import (
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
	"golang.org/x/sync/errgroup"
)

type stageTotal struct {
	Stage string  `json:"stage"`
	Count int     `json:"count"`
	Value float64 `json:"value"`
}

type monthTotal struct {
	Month string  `json:"month"` // YYYY-MM
	Won   float64 `json:"won"`
	Deals int     `json:"deals"`
}

type repTotal struct {
	ID       int64   `json:"id"`
	Name     string  `json:"name"`
	Won      float64 `json:"won"`
	WonDeals int     `json:"won_deals"`
	Open     float64 `json:"open"`
}

// dashboard runs its independent queries in parallel (errgroup) to keep the page fast.
func (s *Server) dashboard(w http.ResponseWriter, r *http.Request) error {
	cl := claimsFrom(r.Context())
	owner := cl.ownerScope()
	if owner == 0 {
		owner, _ = strconv.ParseInt(r.URL.Query().Get("owner"), 10, 64)
	}

	var totals struct {
		OpenValue    float64 `json:"open_value"`
		OpenDeals    int     `json:"open_deals"`
		WonMonth     float64 `json:"won_this_month"`
		WonMonthN    int     `json:"won_deals_this_month"`
		WinRate      float64 `json:"win_rate"`
		OverdueTasks int     `json:"overdue_tasks"`
		Contacts     int     `json:"contacts"`
	}
	var byStage []stageTotal
	var byMonth []monthTotal
	var reps []repTotal
	var tasks []Activity

	g, ctx := errgroup.WithContext(r.Context())
	g.Go(func() error {
		return s.db.QueryRow(ctx, `
			SELECT
			  COALESCE(sum(value) FILTER (WHERE stage NOT IN ('won','lost')), 0)::float8,
			  count(*) FILTER (WHERE stage NOT IN ('won','lost')),
			  COALESCE(sum(value) FILTER (WHERE stage = 'won'
			      AND date_trunc('month', closed_at AT TIME ZONE 'Asia/Kolkata') = date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')), 0)::float8,
			  count(*) FILTER (WHERE stage = 'won'
			      AND date_trunc('month', closed_at AT TIME ZONE 'Asia/Kolkata') = date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')),
			  COALESCE(round(100.0 * count(*) FILTER (WHERE stage = 'won' AND closed_at > now() - interval '90 days')
			      / NULLIF(count(*) FILTER (WHERE stage IN ('won','lost') AND closed_at > now() - interval '90 days'), 0), 1), 0)::float8,
			  (SELECT count(*) FROM crm.activities a WHERE ($1::bigint = 0 OR a.owner_id = $1)
			      AND a.done_at IS NULL AND a.kind <> 'note' AND a.due_at < now()),
			  (SELECT count(*) FROM crm.contacts c WHERE ($1::bigint = 0 OR c.owner_id = $1))
			FROM crm.deals WHERE ($1::bigint = 0 OR owner_id = $1)`, owner).
			Scan(&totals.OpenValue, &totals.OpenDeals, &totals.WonMonth, &totals.WonMonthN, &totals.WinRate,
				&totals.OverdueTasks, &totals.Contacts)
	})
	g.Go(func() error {
		rows, err := s.db.Query(ctx, `
			SELECT s.stage, count(d.id), COALESCE(sum(d.value), 0)::float8
			FROM unnest(ARRAY['new','contacted','proposal','negotiation']) WITH ORDINALITY AS s(stage, pos)
			LEFT JOIN crm.deals d ON d.stage = s.stage AND ($1::bigint = 0 OR d.owner_id = $1)
			GROUP BY s.stage, s.pos ORDER BY s.pos`, owner)
		if err != nil {
			return err
		}
		byStage, err = pgx.CollectRows(rows, pgx.RowToStructByPos[stageTotal])
		return err
	})
	g.Go(func() error {
		rows, err := s.db.Query(ctx, `
			SELECT to_char(m, 'YYYY-MM'), COALESCE(sum(d.value), 0)::float8, count(d.id)
			FROM generate_series(date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') - interval '5 months',
			                     date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata'), interval '1 month') AS m
			LEFT JOIN crm.deals d ON d.stage = 'won'
			     AND date_trunc('month', d.closed_at AT TIME ZONE 'Asia/Kolkata') = m
			     AND ($1::bigint = 0 OR d.owner_id = $1)
			GROUP BY m ORDER BY m`, owner)
		if err != nil {
			return err
		}
		byMonth, err = pgx.CollectRows(rows, pgx.RowToStructByPos[monthTotal])
		return err
	})
	if cl.IsAdmin() {
		g.Go(func() error {
			rows, err := s.db.Query(ctx, `
				SELECT u.id, u.name,
				  COALESCE(sum(d.value) FILTER (WHERE d.stage = 'won' AND d.closed_at > now() - interval '90 days'), 0)::float8,
				  count(d.id) FILTER (WHERE d.stage = 'won' AND d.closed_at > now() - interval '90 days'),
				  COALESCE(sum(d.value) FILTER (WHERE d.stage NOT IN ('won','lost')), 0)::float8
				FROM crm.users u LEFT JOIN crm.deals d ON d.owner_id = u.id
				WHERE u.role = 'sales'
				GROUP BY u.id ORDER BY 3 DESC, u.name`)
			if err != nil {
				return err
			}
			reps, err = pgx.CollectRows(rows, pgx.RowToStructByPos[repTotal])
			return err
		})
	}
	g.Go(func() error {
		// Next open tasks (a rep's own; the whole team's for admins): overdue first, then the soonest.
		rows, err := s.db.Query(ctx, activitySelect+`
			WHERE ($1::bigint = 0 OR a.owner_id = $1) AND a.done_at IS NULL AND a.kind <> 'note'
			ORDER BY a.due_at ASC NULLS LAST LIMIT 6`, owner)
		if err != nil {
			return err
		}
		tasks, err = pgx.CollectRows(rows, scanActivity)
		return err
	})
	if err := g.Wait(); err != nil {
		return err
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"totals": totals, "byStage": byStage, "wonByMonth": byMonth, "reps": reps, "myTasks": tasks,
	})
	return nil
}
