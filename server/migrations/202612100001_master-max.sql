-- Up Migration
ALTER TABLE master_profiles
  ADD COLUMN max_user_id uuid UNIQUE REFERENCES users(id),
  ADD COLUMN offer_channel text;

ALTER TABLE master_invitations
  ADD COLUMN telegram_bot_id text,
  ADD COLUMN max_candidate_id uuid REFERENCES users(id),
  ADD COLUMN confirmation_hash text UNIQUE;

CREATE VIEW master_channel_routes AS
SELECT m.id AS master_id, a.channel, d.bot_id, d.destination_id, d.updated_at,
       (m.offer_channel IS NULL OR a.channel = m.offer_channel) AS preferred
FROM master_profiles m
JOIN channel_accounts a ON a.user_id = m.user_id OR (a.channel = 'max' AND a.user_id = m.max_user_id)
JOIN dialogs d ON d.account_id = a.id
WHERE d.destination_id <> '';

-- Down Migration
DROP VIEW master_channel_routes;
ALTER TABLE master_invitations DROP COLUMN confirmation_hash, DROP COLUMN max_candidate_id, DROP COLUMN telegram_bot_id;
ALTER TABLE master_profiles DROP COLUMN offer_channel, DROP COLUMN max_user_id;
