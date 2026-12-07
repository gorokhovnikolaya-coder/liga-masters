-- Up Migration
CREATE TABLE acquisition_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day date NOT NULL,
  source text CHECK (source ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  amount integer NOT NULL CHECK (amount >= 0),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT acquisition_expenses_day_source UNIQUE NULLS NOT DISTINCT (day, source)
);

-- Down Migration
DROP TABLE acquisition_expenses;
