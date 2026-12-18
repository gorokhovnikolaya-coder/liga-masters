-- Up Migration
CREATE TABLE max_menu_versions (
  version integer PRIMARY KEY,
  content jsonb NOT NULL,
  staff_id uuid REFERENCES staff(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO max_menu_versions (version, content) VALUES (1,
  '{"welcome":"Лига мастеров — услуги электриков в Смоленске.","newRequest":"Новая заявка","continueDraft":"Продолжить черновик","deleteDraft":"Удалить черновик","myRequests":"Мои заявки"}');

CREATE TABLE max_menu_draft (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL DEFAULT 1,
  content jsonb NOT NULL
);
INSERT INTO max_menu_draft (content) SELECT content FROM max_menu_versions;

-- Down Migration
DROP TABLE max_menu_draft, max_menu_versions;
