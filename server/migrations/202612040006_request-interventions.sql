-- Up Migration
ALTER TABLE request_offers DROP CONSTRAINT request_offers_check2;
ALTER TABLE request_offers ADD COLUMN consent jsonb;
ALTER TABLE request_offers ADD CONSTRAINT request_offers_delivery_check
  CHECK (status NOT IN ('active', 'accepted') OR sent_at IS NOT NULL OR (status = 'accepted' AND consent IS NOT NULL));
ALTER TABLE service_requests ADD COLUMN proposed_change jsonb;
CREATE TABLE request_estimate_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES service_requests(id),
  estimate jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX request_estimate_history_request ON request_estimate_history (request_id, id);
CREATE INDEX request_notifications ON jobs ((payload ->> 'requestId'))
  WHERE kind = 'deliver_message' AND status IN ('completed', 'failed') AND payload ? 'requestId';

-- Down Migration
DROP INDEX request_notifications;
DROP TABLE request_estimate_history;
ALTER TABLE service_requests DROP COLUMN proposed_change;
ALTER TABLE request_offers DROP CONSTRAINT request_offers_delivery_check;
UPDATE request_offers SET sent_at = closed_at WHERE status = 'accepted' AND sent_at IS NULL;
ALTER TABLE request_offers DROP COLUMN consent;
ALTER TABLE request_offers ADD CONSTRAINT request_offers_check2
  CHECK (status NOT IN ('active', 'accepted') OR sent_at IS NOT NULL);
