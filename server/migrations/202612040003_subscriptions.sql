-- Up Migration
CREATE TABLE master_trials (
  assignment_id uuid PRIMARY KEY,
  master_id uuid NOT NULL REFERENCES master_profiles(id),
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  settled_at timestamptz,
  outcome text CHECK (outcome IN ('released', 'completed')),
  CHECK ((settled_at IS NULL) = (outcome IS NULL))
);
CREATE UNIQUE INDEX master_trials_open_or_completed ON master_trials (master_id)
  WHERE outcome IS DISTINCT FROM 'released';
CREATE INDEX master_trials_history ON master_trials (master_id, reserved_at DESC);

CREATE TABLE subscription_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  master_id uuid NOT NULL REFERENCES master_profiles(id),
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL CHECK (end_at > start_at),
  paid_at timestamptz NOT NULL,
  amount integer NOT NULL CHECK (amount > 0),
  basis text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  voided_at timestamptz
);
CREATE INDEX subscription_payments_master ON subscription_payments (master_id, start_at);

CREATE TABLE subscription_refunds (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES subscription_payments(id),
  at timestamptz NOT NULL,
  amount integer NOT NULL CHECK (amount > 0)
);
CREATE INDEX subscription_refunds_payment ON subscription_refunds (payment_id, at, id);

-- Down Migration
DROP TABLE subscription_refunds;
DROP TABLE subscription_payments;
DROP TABLE master_trials;
