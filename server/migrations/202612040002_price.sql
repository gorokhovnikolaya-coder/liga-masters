-- Up Migration
CREATE TABLE price_draft (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL DEFAULT 1,
  positions jsonb NOT NULL DEFAULT '[]'::jsonb
);
INSERT INTO price_draft DEFAULT VALUES;

CREATE TABLE price_versions (
  version integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  staff_id uuid NOT NULL REFERENCES staff(id),
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  positions jsonb NOT NULL,
  catalogs jsonb NOT NULL,
  diagnostic jsonb
);

-- Down Migration
DROP TABLE price_versions;
DROP TABLE price_draft;
