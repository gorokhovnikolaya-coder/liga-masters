-- Up Migration
CREATE TABLE service_requests (
  id uuid PRIMARY KEY,
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id),
  channel text NOT NULL,
  source text,
  route jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version integer NOT NULL DEFAULT 1,
  status text NOT NULL CHECK (status IN ('waiting_time', 'waiting_assignment', 'confirmed', 'completed', 'cancelled')),
  selection jsonb NOT NULL,
  description text,
  zone text NOT NULL,
  address text NOT NULL,
  phone text,
  access_notes text,
  price_version integer NOT NULL REFERENCES price_versions(version),
  estimate jsonb NOT NULL,
  starts_at timestamptz,
  master_id uuid REFERENCES master_profiles(id),
  booked_until timestamptz,
  proposed_at timestamptz,
  search_id uuid,
  CHECK (status <> 'waiting_assignment' OR (starts_at IS NOT NULL AND search_id IS NOT NULL)),
  CHECK (status <> 'confirmed' OR (
    starts_at IS NOT NULL AND master_id IS NOT NULL AND booked_until IS NOT NULL AND booked_until > starts_at
  ))
);

CREATE INDEX service_requests_client ON service_requests (user_id, number DESC);
CREATE INDEX service_requests_bookings ON service_requests (master_id, starts_at)
  WHERE status = 'confirmed';

-- Down Migration
DROP TABLE service_requests;
