-- Up Migration
CREATE TABLE request_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES service_requests(id),
  attempt_id uuid NOT NULL,
  master_id uuid NOT NULL REFERENCES master_profiles(id),
  route jsonb NOT NULL,
  source text NOT NULL DEFAULT 'automatic' CHECK (source IN ('automatic', 'manual')),
  status text NOT NULL DEFAULT 'sending' CHECK (status IN
    ('sending', 'active', 'accepted', 'declined', 'expired', 'revoked', 'delivery_failed')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at timestamptz,
  expires_at timestamptz,
  closed_at timestamptz,
  closed_by uuid REFERENCES users(id),
  close_reason text,
  delivery_error text,
  visit_ended_at timestamptz,
  visit_ended_by uuid REFERENCES users(id),
  visit_outcome text CHECK (visit_outcome IN ('completed', 'cancelled', 'declined', 'rescheduled', 'no_work')),
  visit_reason text,
  CHECK ((status IN ('sending', 'active')) = (closed_at IS NULL)),
  CHECK (status NOT IN ('active', 'accepted') OR sent_at IS NOT NULL),
  UNIQUE (request_id, attempt_id, master_id)
);

CREATE UNIQUE INDEX request_offers_open ON request_offers (request_id)
  WHERE status IN ('sending', 'active');
CREATE INDEX request_offers_ranking ON request_offers (master_id, sent_at DESC) WHERE sent_at IS NOT NULL;

ALTER TABLE service_requests
  ADD COLUMN search_paused boolean NOT NULL DEFAULT false,
  ADD COLUMN assignment_id uuid REFERENCES request_offers(id),
  ADD COLUMN visit_result jsonb;

-- Down Migration
ALTER TABLE service_requests DROP COLUMN visit_result, DROP COLUMN assignment_id, DROP COLUMN search_paused;
DROP TABLE request_offers;
