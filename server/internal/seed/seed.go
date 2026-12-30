// Package seed fills the database with realistic demo data. All dates are relative
// to "now", so the dashboard always looks current right after seeding.
package seed

import (
	"context"
	"fmt"
	"math/rand/v2"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

var ist = time.FixedZone("IST", 5*3600+1800)

type user struct {
	id                    int64
	name, email, password string
	role                  string
	weight                int // share of contacts owned
}

var users = []user{
	{1, "Priya Raman", "admin@leaddesk.demo", "Admin@123", "admin", 0},
	{2, "Arun Kumar", "sales@leaddesk.demo", "Sales@123", "sales", 5},
	{3, "Divya Shankar", "divya@leaddesk.demo", "", "sales", 3},
	{4, "Karthik Raja", "karthik@leaddesk.demo", "", "sales", 3},
}

var companies = []string{
	"Kovai Textiles", "Madurai Agro Foods", "Chennai Auto Parts", "Nilgiri Tea Traders", "Trichy Steel Works",
	"Salem Sago Mills", "Bay Logistics", "Thanjavur Handlooms", "Hosur Precision Tools", "Marina Hospitals",
	"Cauvery Pharma", "Palani Organics", "Tirunelveli Cements", "Erode Turmeric Co", "Velachery Realty",
	"Karur Home Linen", "Vellore Edu Trust", "Kanchi Silks", "Namakkal Poultry", "Pollachi Coir Exports",
	"Tuticorin Salt Works", "Ooty Hill Resorts", "Sivakasi Print House", "Dindigul Locks Ltd", "Krishna Dairy",
	"Bangalore Fintech Labs", "Whitefield Software", "Mysore Silk House", "Hubli Agro Machines", "Coastal Seafoods",
	"Rameswaram Shell Crafts", "Kumbakonam Brass Works", "Nagercoil Spices", "Theni Cardamom Estates", "Karaikudi Heritage Hotels",
	"Rajapalayam Mills", "Kodai Hill Foods", "Ambur Leather Exports",
}

var firstNames = []string{"Arjun", "Meena", "Suresh", "Lakshmi", "Vignesh", "Anitha", "Rahul", "Kavya", "Senthil", "Deepa",
	"Manoj", "Revathi", "Prakash", "Nithya", "Ganesh", "Swathi", "Rajesh", "Pooja", "Bala", "Harini", "Ashok", "Gayathri"}
var lastNames = []string{"Subramanian", "Krishnan", "Natarajan", "Iyer", "Murugan", "Pillai", "Rajan", "Venkatesh", "Sundaram", "Reddy", "Nair", "Prabhu"}

var cities = []string{"Chennai", "Coimbatore", "Madurai", "Bangalore", "Trichy", "Salem", "Tirunelveli", "Erode", "Hosur", "Mysore"}
var sources = []string{"website", "website", "referral", "referral", "call", "event", "social", "other"}

var dealNames = []string{"CRM rollout", "Annual support contract", "Website redesign", "ERP integration", "Mobile app build",
	"Cloud migration", "Payroll module", "Analytics dashboard", "Inventory system", "Online ordering portal", "HR portal setup"}
var lostReasons = []string{"Went with a cheaper vendor", "Budget frozen this quarter", "No response after proposal",
	"Decided to build in-house", "Project postponed to next year"}

// Run replaces all data in the crm schema with fresh demo data.
func Run(ctx context.Context, db *pgxpool.Pool) error {
	r := rand.New(rand.NewPCG(42, 2026)) // fixed seed: same data every time
	now := time.Now()
	g := generate(r, now)

	hashes := make([]string, len(users))
	for i, u := range users {
		pw := u.password
		if pw == "" { // other reps cannot log in; only the two demo accounts can
			pw = fmt.Sprintf("disabled-%d-%d", r.Uint64(), now.UnixNano())
		}
		h, err := bcrypt.GenerateFromPassword([]byte(pw), bcrypt.DefaultCost)
		if err != nil {
			return err
		}
		hashes[i] = string(h)
	}

	return pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `TRUNCATE crm.activities, crm.deal_events, crm.deals, crm.contacts, crm.users RESTART IDENTITY CASCADE`); err != nil {
			return err
		}
		userRows := make([][]any, len(users))
		for i, u := range users {
			userRows[i] = []any{u.id, u.name, u.email, hashes[i], u.role, now.AddDate(0, -8, 0)}
		}
		copies := []struct {
			table string
			cols  []string
			rows  [][]any
		}{
			{"users", []string{"id", "name", "email", "password_hash", "role", "created_at"}, userRows},
			{"contacts", []string{"id", "name", "company", "email", "phone", "city", "source", "owner_id", "created_at", "updated_at"}, g.contacts},
			{"deals", []string{"id", "title", "contact_id", "owner_id", "stage", "value", "expected_close", "lost_reason", "closed_at", "created_at", "updated_at"}, g.deals},
			{"deal_events", []string{"deal_id", "from_stage", "to_stage", "user_id", "created_at"}, g.events},
			{"activities", []string{"kind", "subject", "notes", "due_at", "done_at", "contact_id", "deal_id", "owner_id", "created_at"}, g.activities},
		}
		for _, c := range copies {
			if _, err := tx.CopyFrom(ctx, pgx.Identifier{"crm", c.table}, c.cols, pgx.CopyFromRows(c.rows)); err != nil {
				return fmt.Errorf("copy %s: %w", c.table, err)
			}
		}
		// Explicit ids were inserted, so move the sequences past them.
		for _, t := range []string{"users", "contacts", "deals"} {
			if _, err := tx.Exec(ctx, fmt.Sprintf(`SELECT setval(pg_get_serial_sequence('crm.%s', 'id'), (SELECT max(id) FROM crm.%s))`, t, t)); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, `INSERT INTO crm.meta (key, value) VALUES ('seeded_at', $1)
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, now.UTC().Format(time.RFC3339))
		if err == nil {
			fmt.Printf("seeded: %d users, %d contacts, %d deals, %d activities\n",
				len(users), len(g.contacts), len(g.deals), len(g.activities))
		}
		return err
	})
}

// LastSeeded returns when demo data was last generated (zero time if never).
func LastSeeded(ctx context.Context, db *pgxpool.Pool) time.Time {
	var v string
	if err := db.QueryRow(ctx, `SELECT value FROM crm.meta WHERE key = 'seeded_at'`).Scan(&v); err != nil {
		return time.Time{}
	}
	t, _ := time.Parse(time.RFC3339, v)
	return t
}

type generated struct {
	contacts, deals, events, activities [][]any
}

func generate(r *rand.Rand, now time.Time) generated {
	var g generated
	pick := func(list []string) string { return list[r.IntN(len(list))] }
	daysAgo := func(min, max int) time.Time {
		return now.Add(-time.Duration(min*24*60+r.IntN((max-min)*24*60+1)) * time.Minute)
	}
	monthStart := time.Date(now.In(ist).Year(), now.In(ist).Month(), 1, 0, 0, 0, 0, ist)

	var owners []int64
	for _, u := range users {
		for range u.weight {
			owners = append(owners, u.id)
		}
	}

	dealID := int64(0)
	wonThisMonth, wonCount, lostCount := 0, 0, 0
	taskSlot := map[int64]int{}
	usedNames := map[string]bool{}

	for i, company := range companies {
		contactID := int64(i + 1)
		owner := owners[r.IntN(len(owners))]
		var name string
		for name == "" || usedNames[name] {
			name = pick(firstNames) + " " + pick(lastNames)
		}
		usedNames[name] = true
		first := strings.ToLower(strings.Fields(name)[0])
		domain := strings.ToLower(strings.ReplaceAll(company, " ", "")) + ".example"
		created := daysAgo(20, 230)
		phone := fmt.Sprintf("+91 90000 %05d", r.IntN(100000))
		g.contacts = append(g.contacts, []any{contactID, name, company, first + "@" + domain, phone, pick(cities),
			pick(sources), owner, created, created})

		// Past interactions.
		for range 1 + r.IntN(3) {
			at := created.Add(time.Duration(r.Int64N(int64(now.Sub(created)))))
			kind := []string{"call", "email", "meeting"}[r.IntN(3)]
			subject := map[string]string{
				"call":    "Intro call with " + strings.Fields(name)[0],
				"email":   "Sent company profile and pricing",
				"meeting": "Requirement meeting at " + company,
			}[kind]
			g.activities = append(g.activities, []any{kind, subject, nil, at, at, contactID, nil, owner, at})
		}
		if r.IntN(3) == 0 {
			at := daysAgo(1, 20)
			g.activities = append(g.activities, []any{"note", "Prefers WhatsApp updates; decision maker is the MD",
				nil, nil, at, contactID, nil, owner, at})
		}

		dealCount := []int{0, 1, 1, 1, 2, 2}[r.IntN(6)]
		for range dealCount {
			dealID++
			title := pick(dealNames) + " – " + strings.Fields(company)[0]
			value := float64((40 + r.IntN(r.IntN(1150)+1)) * 1000)
			dCreated := created.Add(time.Duration(r.Int64N(int64(now.Sub(created) / 2))))

			roll := r.IntN(100)
			var stage string
			var path []string
			switch {
			case roll < 24:
				stage, path = "won", []string{"new", "contacted", "proposal", "negotiation", "won"}
			case roll < 34:
				stage, path = "lost", []string{"new", "contacted", "proposal", "lost"}
			default:
				open := []string{"new", "contacted", "contacted", "proposal", "proposal", "negotiation"}
				stage = open[r.IntN(len(open))]
				for _, s := range []string{"new", "contacted", "proposal", "negotiation"} {
					path = append(path, s)
					if s == stage {
						break
					}
				}
			}

			var closed *time.Time
			var lost *string
			end := now.Add(-time.Duration(r.IntN(72)+1) * time.Hour)
			if stage == "won" || stage == "lost" {
				// Closed deals are spread over the last ~6 months; a few are forced into
				// the current month so "won this month" is never empty.
				c := daysAgo(1, 175)
				if stage == "won" { // rotate won deals through the last 6 months
					k := wonCount % 6
					wonCount++
					c = daysAgo(1+30*k, 29+30*k)
				}
				if stage == "won" && wonThisMonth < 3 {
					wonThisMonth++
					c = monthStart.Add(time.Duration(r.Int64N(int64(max(now.Sub(monthStart), time.Hour)))))
					if c.After(now) {
						c = end
					}
				}
				if stage == "lost" && lostCount < 2 { // a couple of recent losses for the board
					lostCount++
					c = daysAgo(2, 20)
				}
				dCreated = c.Add(-time.Duration(10+r.IntN(50)) * 24 * time.Hour)
				closed, end = &c, c
				if stage == "lost" {
					reason := pick(lostReasons)
					lost = &reason
				}
			}

			var expected time.Time
			if closed != nil {
				expected = closed.In(ist)
			} else {
				expected = now.AddDate(0, 0, 5+r.IntN(70)).In(ist)
			}
			expectedDate := time.Date(expected.Year(), expected.Month(), expected.Day(), 0, 0, 0, 0, time.UTC)
			g.deals = append(g.deals, []any{dealID, title, contactID, owner, stage, value, expectedDate, lost, closed, dCreated, end})

			// Stage history, spread evenly between creation and the last change.
			step := end.Sub(dCreated) / time.Duration(len(path))
			var prev *string
			for k, s := range path {
				at := dCreated.Add(step * time.Duration(k))
				if k == len(path)-1 {
					at = end
				}
				if k == 0 {
					at = dCreated
				}
				g.events = append(g.events, []any{dealID, prev, s, owner, at})
				ss := s
				prev = &ss
			}

			if closed == nil {
				g.activities = append(g.activities, openTask(r, now, owner, contactID, dealID, title, taskSlot))
			}
		}
	}
	return g
}

// openTask spreads open follow-ups over overdue / today / upcoming for each rep.
func openTask(r *rand.Rand, now time.Time, owner, contactID, dealID int64, deal string, slot map[int64]int) []any {
	pattern := []string{"overdue", "today", "upcoming", "today", "upcoming", "overdue", "upcoming"}
	which := pattern[slot[owner]%len(pattern)]
	slot[owner]++

	var due time.Time
	nowIST := now.In(ist)
	switch which {
	case "overdue":
		due = now.Add(-time.Duration(r.IntN(5*24)+2) * time.Hour)
	case "today":
		endOfDay := time.Date(nowIST.Year(), nowIST.Month(), nowIST.Day(), 23, 0, 0, 0, ist)
		if left := endOfDay.Sub(now); left > time.Hour {
			due = now.Add(30*time.Minute + time.Duration(r.Int64N(int64(left-time.Hour))))
		} else {
			due = now.Add(30 * time.Minute)
		}
	default:
		d := nowIST.AddDate(0, 0, 1+r.IntN(14))
		due = time.Date(d.Year(), d.Month(), d.Day(), 10+r.IntN(8), []int{0, 30}[r.IntN(2)], 0, 0, ist)
	}
	kinds := []struct{ kind, subject string }{
		{"call", "Follow-up call on proposal"}, {"meeting", "Demo for the decision makers"},
		{"email", "Send revised quotation"}, {"task", "Prepare contract draft"}, {"call", "Check budget approval status"},
	}
	k := kinds[r.IntN(len(kinds))]
	return []any{k.kind, k.subject, "For: " + deal, due, nil, contactID, dealID, owner, now.Add(-72 * time.Hour)}
}
