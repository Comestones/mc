ALTER TABLE mc_document_meta
 ADD COLUMN attributes jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE mc_attachments (
 id uuid PRIMARY KEY, workspace_id text NOT NULL REFERENCES mc_workspaces(id) ON DELETE CASCADE,
 created_by uuid NOT NULL REFERENCES mc_users(id), name text NOT NULL, content_type text NOT NULL,
 size_bytes integer NOT NULL CHECK(size_bytes BETWEEN 0 AND 20971520),
 created_at timestamptz NOT NULL DEFAULT now()
);
