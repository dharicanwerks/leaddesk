-- LeadDesk schema. Everything lives in its own "crm" schema so it can share
-- a database with other apps without any table-name clashes.
CREATE SCHEMA IF NOT EXISTS crm;

CREATE TABLE IF NOT EXISTS crm.users (
  id            BIGSERIAL PRIMARY KEY,
  name          TEXT        NOT NULL,
  email         TEXT        NOT NULL,
  password_hash TEXT        NOT NULL,
  role          TEXT        NOT NULL CHECK (role IN ('admin', 'sales')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON crm.users (lower(email));

CREATE TABLE IF NOT EXISTS crm.contacts (
  id         BIGSERIAL PRIMARY KEY,
  name       TEXT        NOT NULL,
  company    TEXT,
  email      TEXT,
  phone      TEXT,
  city       TEXT,
  source     TEXT        NOT NULL DEFAULT 'website'
             CHECK (source IN ('website', 'referral', 'call', 'event', 'social', 'other')),
  owner_id   BIGINT      NOT NULL REFERENCES crm.users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS contacts_email_uq ON crm.contacts (lower(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS contacts_owner_idx ON crm.contacts (owner_id);

CREATE TABLE IF NOT EXISTS crm.deals (
  id             BIGSERIAL PRIMARY KEY,
  title          TEXT          NOT NULL,
  contact_id     BIGINT        NOT NULL REFERENCES crm.contacts (id) ON DELETE RESTRICT,
  owner_id       BIGINT        NOT NULL REFERENCES crm.users (id),
  stage          TEXT          NOT NULL DEFAULT 'new'
                 CHECK (stage IN ('new', 'contacted', 'proposal', 'negotiation', 'won', 'lost')),
  value          NUMERIC(12,2) NOT NULL CHECK (value >= 0),
  expected_close DATE,
  lost_reason    TEXT,
  closed_at      TIMESTAMPTZ,
  -- Bumped on every change; lets the API reject edits made on stale data.
  version        INT           NOT NULL DEFAULT 1,
  created_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deals_owner_idx   ON crm.deals (owner_id);
CREATE INDEX IF NOT EXISTS deals_contact_idx ON crm.deals (contact_id);
CREATE INDEX IF NOT EXISTS deals_stage_idx   ON crm.deals (stage);

-- Every stage change, kept for the timeline and reports.
CREATE TABLE IF NOT EXISTS crm.deal_events (
  id         BIGSERIAL PRIMARY KEY,
  deal_id    BIGINT      NOT NULL REFERENCES crm.deals (id) ON DELETE CASCADE,
  from_stage TEXT,
  to_stage   TEXT        NOT NULL,
  user_id    BIGINT      REFERENCES crm.users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deal_events_deal_idx ON crm.deal_events (deal_id);

CREATE TABLE IF NOT EXISTS crm.activities (
  id         BIGSERIAL PRIMARY KEY,
  kind       TEXT        NOT NULL CHECK (kind IN ('call', 'meeting', 'email', 'task', 'note')),
  subject    TEXT        NOT NULL,
  notes      TEXT,
  due_at     TIMESTAMPTZ,
  done_at    TIMESTAMPTZ,
  contact_id BIGINT      NOT NULL REFERENCES crm.contacts (id) ON DELETE CASCADE,
  deal_id    BIGINT      REFERENCES crm.deals (id) ON DELETE SET NULL,
  owner_id   BIGINT      NOT NULL REFERENCES crm.users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Small key/value table (e.g. when demo data was last seeded).
CREATE TABLE IF NOT EXISTS crm.meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS activities_owner_due_idx ON crm.activities (owner_id, due_at) WHERE done_at IS NULL;
CREATE INDEX IF NOT EXISTS activities_contact_idx   ON crm.activities (contact_id);
