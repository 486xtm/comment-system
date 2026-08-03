import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { ConflictError } from '../domain/errors.js';
import type {
  Comment,
  CommentContext,
  ProviderComment,
  PublishedPostContext,
  ReplyClaim,
} from '../domain/types.js';
import type { CommentRepository } from './comment-repository.js';

interface PostRow extends QueryResultRow {
  id: string;
  workspace_id: string;
  platform: string;
  external_post_id: string;
  social_account_id: string;
  external_account_id: string;
  credential_ref: string;
}

interface CommentRow extends QueryResultRow {
  id: string;
  published_post_id: string;
  platform: string;
  external_comment_id: string;
  parent_comment_id: string | null;
  external_parent_comment_id: string | null;
  author_external_id: string | null;
  author_display_name: string | null;
  body: string;
  provider_created_at: Date;
  provider_updated_at: Date | null;
}

function mapPost(row: PostRow): PublishedPostContext {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    platform: row.platform,
    externalPostId: row.external_post_id,
    socialAccountId: row.social_account_id,
    externalAccountId: row.external_account_id,
    credentialRef: row.credential_ref,
  };
}

function mapComment(row: CommentRow): Comment {
  return {
    id: row.id,
    postId: row.published_post_id,
    platform: row.platform,
    externalId: row.external_comment_id,
    parentId: row.parent_comment_id,
    externalParentId: row.external_parent_comment_id,
    author: {
      externalId: row.author_external_id,
      displayName: row.author_display_name,
    },
    text: row.body,
    createdAt: row.provider_created_at.toISOString(),
    updatedAt: row.provider_updated_at?.toISOString() ?? null,
  };
}

async function withTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export class PgCommentRepository implements CommentRepository {
  constructor(private readonly pool: Pool) {}

  async getPublishedPostContext(workspaceId: string, postId: string): Promise<PublishedPostContext | null> {
    const result = await this.pool.query<PostRow>(
      `SELECT p.id, p.workspace_id, a.platform, p.external_post_id,
              a.id AS social_account_id, a.external_account_id, a.credential_ref
         FROM published_posts p
         JOIN social_accounts a ON a.id = p.social_account_id
        WHERE p.id = $1 AND p.workspace_id = $2`,
      [postId, workspaceId],
    );
    return result.rows[0] ? mapPost(result.rows[0]) : null;
  }

  async getCommentContext(workspaceId: string, commentId: string): Promise<CommentContext | null> {
    const result = await this.pool.query<PostRow & { comment_id: string; external_comment_id: string }>(
      `SELECT p.id, p.workspace_id, a.platform, p.external_post_id,
              a.id AS social_account_id, a.external_account_id, a.credential_ref,
              c.id AS comment_id, c.external_comment_id
         FROM comments c
         JOIN published_posts p ON p.id = c.published_post_id
         JOIN social_accounts a ON a.id = c.social_account_id
        WHERE c.id = $1 AND c.workspace_id = $2`,
      [commentId, workspaceId],
    );
    const row = result.rows[0];
    return row
      ? { ...mapPost(row), commentId: row.comment_id, externalCommentId: row.external_comment_id }
      : null;
  }

  async upsertProviderComments(
    context: PublishedPostContext,
    providerComments: ProviderComment[],
  ): Promise<Comment[]> {
    if (providerComments.length === 0) return [];

    return withTransaction(this.pool, async (client) => {
      const externalIds: string[] = [];
      for (const comment of providerComments) {
        externalIds.push(comment.externalId);
        await client.query(
          `INSERT INTO comments (
             workspace_id, published_post_id, social_account_id, platform,
             external_comment_id, external_parent_comment_id,
             author_external_id, author_display_name, body,
             provider_created_at, provider_updated_at, raw_payload, last_synced_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,now())
           ON CONFLICT (social_account_id, external_comment_id)
           DO UPDATE SET
             external_parent_comment_id = EXCLUDED.external_parent_comment_id,
             author_external_id = EXCLUDED.author_external_id,
             author_display_name = EXCLUDED.author_display_name,
             body = EXCLUDED.body,
             provider_updated_at = EXCLUDED.provider_updated_at,
             raw_payload = EXCLUDED.raw_payload,
             last_synced_at = now(),
             updated_at = now()`,
          [
            context.workspaceId,
            context.id,
            context.socialAccountId,
            context.platform,
            comment.externalId,
            comment.externalParentId,
            comment.authorExternalId,
            comment.authorDisplayName,
            comment.text,
            comment.createdAt,
            comment.updatedAt,
            JSON.stringify(comment.raw ?? {}),
          ],
        );
      }

      await client.query(
        `UPDATE comments child
            SET parent_comment_id = parent.id, updated_at = now()
           FROM comments parent
          WHERE child.social_account_id = $1
            AND parent.social_account_id = child.social_account_id
            AND child.external_parent_comment_id = parent.external_comment_id
            AND child.external_parent_comment_id IS NOT NULL
            AND child.external_comment_id = ANY($2::text[])`,
        [context.socialAccountId, externalIds],
      );

      const result = await client.query<CommentRow>(
        `SELECT id, published_post_id, platform, external_comment_id,
                parent_comment_id, external_parent_comment_id,
                author_external_id, author_display_name, body,
                provider_created_at, provider_updated_at
           FROM comments
          WHERE social_account_id = $1
            AND external_comment_id = ANY($2::text[])
          ORDER BY provider_created_at ASC, id ASC`,
        [context.socialAccountId, externalIds],
      );
      return result.rows.map(mapComment);
    });
  }

  async claimReply(input: {
    workspaceId: string;
    targetCommentId: string;
    idempotencyKey: string;
    requestHash: string;
    text: string;
  }): Promise<ReplyClaim> {
    return withTransaction(this.pool, async (client) => {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO comment_reply_requests (
           workspace_id, target_comment_id, idempotency_key,
           request_hash, requested_body, status
         ) VALUES ($1,$2,$3,$4,$5,'pending')
         ON CONFLICT (workspace_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [
          input.workspaceId,
          input.targetCommentId,
          input.idempotencyKey,
          input.requestHash,
          input.text,
        ],
      );
      if (inserted.rows[0]) return { kind: 'new', requestId: inserted.rows[0].id };

      const existing = await client.query<{
        id: string;
        request_hash: string;
        status: 'pending' | 'succeeded' | 'failed';
        reply_comment_id: string | null;
      }>(
        `SELECT id, request_hash, status, reply_comment_id
           FROM comment_reply_requests
          WHERE workspace_id = $1 AND idempotency_key = $2
          FOR UPDATE`,
        [input.workspaceId, input.idempotencyKey],
      );
      const request = existing.rows[0];
      if (!request) throw new Error('Idempotency record disappeared');
      if (request.request_hash !== input.requestHash) {
        throw new ConflictError(
          'IDEMPOTENCY_KEY_REUSED',
          'The same Idempotency-Key was used with a different request body',
        );
      }
      if (request.status === 'pending') return { kind: 'in_progress' };
      if (request.status === 'succeeded' && request.reply_comment_id) {
        const reply = await client.query<CommentRow>(
          `SELECT id, published_post_id, platform, external_comment_id,
                  parent_comment_id, external_parent_comment_id,
                  author_external_id, author_display_name, body,
                  provider_created_at, provider_updated_at
             FROM comments WHERE id = $1`,
          [request.reply_comment_id],
        );
        if (reply.rows[0]) return { kind: 'replay', comment: mapComment(reply.rows[0]) };
      }

      await client.query(
        `UPDATE comment_reply_requests
            SET status = 'pending', last_error = NULL, updated_at = now()
          WHERE id = $1`,
        [request.id],
      );
      return { kind: 'new', requestId: request.id };
    });
  }

  async completeReply(input: {
    requestId: string;
    context: CommentContext;
    providerComment: ProviderComment;
  }): Promise<Comment> {
    return withTransaction(this.pool, async (client) => {
      const provider = input.providerComment;
      const result = await client.query<CommentRow>(
        `INSERT INTO comments (
           workspace_id, published_post_id, social_account_id, platform,
           external_comment_id, external_parent_comment_id, parent_comment_id,
           author_external_id, author_display_name, body,
           provider_created_at, provider_updated_at, raw_payload, last_synced_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,now())
         ON CONFLICT (social_account_id, external_comment_id)
         DO UPDATE SET
           body = EXCLUDED.body,
           provider_updated_at = EXCLUDED.provider_updated_at,
           raw_payload = EXCLUDED.raw_payload,
           last_synced_at = now(),
           updated_at = now()
         RETURNING id, published_post_id, platform, external_comment_id,
                   parent_comment_id, external_parent_comment_id,
                   author_external_id, author_display_name, body,
                   provider_created_at, provider_updated_at`,
        [
          input.context.workspaceId,
          input.context.id,
          input.context.socialAccountId,
          input.context.platform,
          provider.externalId,
          provider.externalParentId,
          input.context.commentId,
          provider.authorExternalId,
          provider.authorDisplayName,
          provider.text,
          provider.createdAt,
          provider.updatedAt,
          JSON.stringify(provider.raw ?? {}),
        ],
      );
      const row = result.rows[0];
      if (!row) throw new Error('Reply insert returned no row');

      await client.query(
        `UPDATE comment_reply_requests
            SET status = 'succeeded', provider_reply_external_id = $2,
                reply_comment_id = $3, updated_at = now()
          WHERE id = $1`,
        [input.requestId, provider.externalId, row.id],
      );
      return mapComment(row);
    });
  }

  async failReply(requestId: string, errorMessage: string): Promise<void> {
    await this.pool.query(
      `UPDATE comment_reply_requests
          SET status = 'failed', last_error = $2, updated_at = now()
        WHERE id = $1`,
      [requestId, errorMessage.slice(0, 4000)],
    );
  }
}
