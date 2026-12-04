-- Up Migration
CREATE TABLE staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  enabled boolean NOT NULL DEFAULT true
);

CREATE TABLE staff_sessions (
  token_hash text PRIMARY KEY,
  staff_id uuid NOT NULL REFERENCES staff(id),
  expires_at timestamptz NOT NULL
);

CREATE INDEX staff_sessions_staff ON staff_sessions (staff_id);

CREATE TABLE master_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE REFERENCES users(id),
  name text NOT NULL,
  contact text NOT NULL,
  contact_method text NOT NULL CHECK (contact_method IN ('telegram', 'phone')),
  categories text[] NOT NULL,
  specializations text[] NOT NULL,
  zones text[] NOT NULL,
  diagnostic boolean NOT NULL,
  verified boolean NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'active', 'paused')),
  weekly jsonb NOT NULL DEFAULT '{}',
  exceptions jsonb NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1,
  CHECK (status <> 'active' OR (verified AND user_id IS NOT NULL))
);

CREATE TABLE master_invitations (
  token_hash text PRIMARY KEY,
  master_id uuid NOT NULL REFERENCES master_profiles(id),
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz,
  revoked_at timestamptz
);

CREATE UNIQUE INDEX master_invitations_open ON master_invitations (master_id)
  WHERE redeemed_at IS NULL AND revoked_at IS NULL;

CREATE TABLE pilot_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  data jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1
);

INSERT INTO pilot_settings (data) VALUES ('{
  "categories": [], "specializations": [], "zones": [], "sources": [],
  "workingHours": {}, "bookingDays": 7, "slotMinutes": 60,
  "diagnosticMinutes": 60, "diagnosticTerms": ""
}');

CREATE TABLE audit_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  staff_id uuid REFERENCES staff(id),
  user_id uuid REFERENCES users(id),
  action text NOT NULL,
  target_id uuid,
  changes jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (num_nonnulls(staff_id, user_id) = 1)
);

-- Down Migration
DROP TABLE audit_entries;
DROP TABLE pilot_settings;
DROP TABLE master_invitations;
DROP TABLE master_profiles;
DROP TABLE staff_sessions;
DROP TABLE staff;
