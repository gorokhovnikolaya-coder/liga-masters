-- Up Migration
ALTER TABLE jobs ADD COLUMN delivery_outcome jsonb;
ALTER TABLE jobs ADD CHECK (delivery_outcome IS NULL OR kind = 'deliver_message');

-- Down Migration
ALTER TABLE jobs DROP COLUMN delivery_outcome;
