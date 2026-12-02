-- Up Migration
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE channel_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  channel text NOT NULL,
  external_user_id text NOT NULL,
  linked_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel, external_user_id)
);

CREATE INDEX channel_accounts_user ON channel_accounts (user_id);

CREATE TABLE dialogs (
  account_id uuid NOT NULL REFERENCES channel_accounts(id),
  bot_id text NOT NULL,
  destination_id text NOT NULL,
  state jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, bot_id),
  CHECK (jsonb_typeof(state) = 'object')
);

CREATE TABLE incoming_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL,
  bot_id text NOT NULL,
  external_event_id text NOT NULL,
  event jsonb,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (channel, bot_id, external_event_id),
  CHECK ((event IS NULL) = (processed_at IS NOT NULL))
);

CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('process_event', 'deliver_message', 'search', 'expire_offer')),
  payload jsonb NOT NULL,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
  CHECK ((status = 'pending') = (finished_at IS NULL))
);

CREATE INDEX jobs_ready ON jobs (available_at, id) WHERE status = 'pending';

-- Down Migration
DROP TABLE jobs;
DROP TABLE incoming_events;
DROP TABLE dialogs;
DROP TABLE channel_accounts;
DROP TABLE users;
