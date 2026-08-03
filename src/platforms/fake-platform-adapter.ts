import { randomUUID } from 'node:crypto';
import type {
  ListCommentsInput,
  ReplyToCommentInput,
  SocialPlatformAdapter,
} from './social-platform-adapter.js';
import type { ProviderComment, ProviderCommentPage } from '../domain/types.js';

/**
 * Deterministic fake used for the runnable take-home and tests.
 * Real Instagram/LinkedIn/etc. adapters implement the same interface.
 */
export class FakePlatformAdapter implements SocialPlatformAdapter {
  private readonly commentsByPost = new Map<string, ProviderComment[]>();

  constructor(public readonly platform: string) {}

  seed(externalPostId: string, comments: ProviderComment[]): void {
    this.commentsByPost.set(externalPostId, [...comments]);
  }

  async listComments(input: ListCommentsInput): Promise<ProviderCommentPage> {
    const all = this.commentsByPost.get(input.externalPostId) ?? [];
    const offset = input.cursor ? Number.parseInt(input.cursor, 10) : 0;
    const safeOffset = Number.isFinite(offset) && offset >= 0 ? offset : 0;
    const comments = all.slice(safeOffset, safeOffset + input.limit);
    const nextOffset = safeOffset + comments.length;

    return {
      comments,
      nextCursor: nextOffset < all.length ? String(nextOffset) : null,
    };
  }

  async replyToComment(input: ReplyToCommentInput): Promise<ProviderComment> {
    const comments = this.commentsByPost.get(input.externalPostId) ?? [];
    const target = comments.find((item) => item.externalId === input.externalCommentId);
    if (!target) {
      throw new Error(`Provider comment ${input.externalCommentId} not found`);
    }

    const now = new Date();
    const reply: ProviderComment = {
      externalId: `${this.platform}-${randomUUID()}`,
      externalParentId: target.externalId,
      authorExternalId: 'current-account',
      authorDisplayName: 'Current account',
      text: input.text,
      createdAt: now,
      updatedAt: null,
      raw: { fake: true, idempotencyKey: input.idempotencyKey },
    };
    comments.push(reply);
    this.commentsByPost.set(input.externalPostId, comments);
    return reply;
  }
}
