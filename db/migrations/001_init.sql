BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE social_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL,
  platform VARCHAR(50) NOT NULL,
  external_account_id VARCHAR(255) NOT NULL,
  credential_ref VARCHAR(500) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT social_accounts_platform_not_blank CHECK (length(trim(platform)) > 0),
  CONSTRAINT social_accounts_unique_external UNIQUE (workspace_id, platform, external_account_id),
  CONSTRAINT social_accounts_id_workspace_unique UNIQUE (id, workspace_id)
);

CREATE TABLE published_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL,
  social_account_id UUID NOT NULL,
  external_post_id VARCHAR(500) NOT NULL,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT published_posts_account_workspace_fk
    FOREIGN KEY (social_account_id, workspace_id)
    REFERENCES social_accounts (id, workspace_id)
    ON DELETE CASCADE,
  CONSTRAINT published_posts_unique_external UNIQUE (social_account_id, external_post_id),
  CONSTRAINT published_posts_id_workspace_unique UNIQUE (id, workspace_id),
  CONSTRAINT published_posts_id_workspace_account_unique
    UNIQUE (id, workspace_id, social_account_id)
);

CREATE TABLE comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL,
  published_post_id UUID NOT NULL,
  social_account_id UUID NOT NULL,
  platform VARCHAR(50) NOT NULL,
  external_comment_id VARCHAR(500) NOT NULL,
  parent_comment_id UUID,
  external_parent_comment_id VARCHAR(500),
  author_external_id VARCHAR(500),
  author_display_name VARCHAR(500),
  body TEXT NOT NULL,
  provider_created_at TIMESTAMPTZ NOT NULL,
  provider_updated_at TIMESTAMPTZ,
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT comments_post_account_workspace_fk
    FOREIGN KEY (published_post_id, workspace_id, social_account_id)
    REFERENCES published_posts (id, workspace_id, social_account_id)
    ON DELETE CASCADE,
  CONSTRAINT comments_account_workspace_fk
    FOREIGN KEY (social_account_id, workspace_id)
    REFERENCES social_accounts (id, workspace_id)
    ON DELETE CASCADE,
  CONSTRAINT comments_unique_external UNIQUE (social_account_id, external_comment_id),
  CONSTRAINT comments_id_workspace_unique UNIQUE (id, workspace_id),
  CONSTRAINT comments_id_workspace_account_unique
    UNIQUE (id, workspace_id, social_account_id),
  CONSTRAINT comments_parent_account_workspace_fk
    FOREIGN KEY (parent_comment_id, workspace_id, social_account_id)
    REFERENCES comments (id, workspace_id, social_account_id)
    ON DELETE SET NULL (parent_comment_id)
);

CREATE INDEX comments_post_created_idx
  ON comments (published_post_id, provider_created_at DESC, id DESC);
CREATE INDEX comments_parent_idx ON comments (parent_comment_id);
CREATE INDEX comments_external_parent_idx
  ON comments (social_account_id, external_parent_comment_id)
  WHERE external_parent_comment_id IS NOT NULL;

CREATE TABLE comment_sync_state (
  published_post_id UUID PRIMARY KEY REFERENCES published_posts(id) ON DELETE CASCADE,
  provider_cursor TEXT,
  last_successful_sync_at TIMESTAMPTZ,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE comment_reply_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL,
  target_comment_id UUID NOT NULL,
  idempotency_key VARCHAR(255) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  requested_body TEXT NOT NULL,
  status VARCHAR(20) NOT NULL,
  provider_reply_external_id VARCHAR(500),
  reply_comment_id UUID,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT reply_requests_status_check
    CHECK (status IN ('pending', 'succeeded', 'failed')),
  CONSTRAINT reply_requests_target_workspace_fk
    FOREIGN KEY (target_comment_id, workspace_id)
    REFERENCES comments (id, workspace_id)
    ON DELETE CASCADE,
  CONSTRAINT reply_requests_reply_workspace_fk
    FOREIGN KEY (reply_comment_id, workspace_id)
    REFERENCES comments (id, workspace_id)
    ON DELETE SET NULL (reply_comment_id),
  CONSTRAINT reply_requests_unique_idempotency UNIQUE (workspace_id, idempotency_key)
);

CREATE INDEX reply_requests_target_idx ON comment_reply_requests(target_comment_id);
CREATE INDEX reply_requests_pending_idx ON comment_reply_requests(updated_at)
  WHERE status = 'pending';

COMMIT;
