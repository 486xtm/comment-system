import { randomUUID } from 'node:crypto';
import { ConflictError } from '../domain/errors.js';
import type {
  Comment,
  CommentContext,
  ProviderComment,
  PublishedPostContext,
  ReplyClaim,
} from '../domain/types.js';
import type { CommentRepository } from './comment-repository.js';

interface ReplyRequest {
  id: string;
  workspaceId: string;
  targetCommentId: string;
  idempotencyKey: string;
  requestHash: string;
  status: 'pending' | 'succeeded' | 'failed';
  replyCommentId: string | null;
}

export class InMemoryCommentRepository implements CommentRepository {
  private readonly posts = new Map<string, PublishedPostContext>();
  private readonly comments = new Map<string, Comment>();
  private readonly externalCommentIds = new Map<string, string>();
  private readonly replyRequests = new Map<string, ReplyRequest>();

  seedPost(post: PublishedPostContext): void {
    this.posts.set(post.id, post);
  }

  async getPublishedPostContext(workspaceId: string, postId: string): Promise<PublishedPostContext | null> {
    const post = this.posts.get(postId);
    return post?.workspaceId === workspaceId ? post : null;
  }

  async getCommentContext(workspaceId: string, commentId: string): Promise<CommentContext | null> {
    const comment = this.comments.get(commentId);
    if (!comment) return null;
    const post = this.posts.get(comment.postId);
    if (!post || post.workspaceId !== workspaceId) return null;
    return { ...post, commentId: comment.id, externalCommentId: comment.externalId };
  }

  async upsertProviderComments(
    context: PublishedPostContext,
    providerComments: ProviderComment[],
  ): Promise<Comment[]> {
    const result: Comment[] = [];

    for (const provider of providerComments) {
      const externalKey = `${context.socialAccountId}:${provider.externalId}`;
      const existingId = this.externalCommentIds.get(externalKey);
      const id = existingId ?? randomUUID();
      const parentId = provider.externalParentId
        ? this.externalCommentIds.get(`${context.socialAccountId}:${provider.externalParentId}`) ?? null
        : null;

      const comment: Comment = {
        id,
        postId: context.id,
        platform: context.platform,
        externalId: provider.externalId,
        parentId,
        externalParentId: provider.externalParentId,
        author: {
          externalId: provider.authorExternalId,
          displayName: provider.authorDisplayName,
        },
        text: provider.text,
        createdAt: provider.createdAt.toISOString(),
        updatedAt: provider.updatedAt?.toISOString() ?? null,
      };
      this.externalCommentIds.set(externalKey, id);
      this.comments.set(id, comment);
      result.push(comment);
    }

    // Resolve parents that appeared later in the same page.
    for (const comment of result) {
      if (!comment.parentId && comment.externalParentId) {
        comment.parentId =
          this.externalCommentIds.get(`${context.socialAccountId}:${comment.externalParentId}`) ?? null;
      }
    }
    return result;
  }

  async claimReply(input: {
    workspaceId: string;
    targetCommentId: string;
    idempotencyKey: string;
    requestHash: string;
    text: string;
  }): Promise<ReplyClaim> {
    const key = `${input.workspaceId}:${input.idempotencyKey}`;
    const existing = this.replyRequests.get(key);
    if (existing) {
      if (existing.requestHash !== input.requestHash) {
        throw new ConflictError(
          'IDEMPOTENCY_KEY_REUSED',
          'The same Idempotency-Key was used with a different request body',
        );
      }
      if (existing.status === 'succeeded' && existing.replyCommentId) {
        const comment = this.comments.get(existing.replyCommentId);
        if (comment) return { kind: 'replay', comment };
      }
      if (existing.status === 'pending') return { kind: 'in_progress' };
      existing.status = 'pending';
      return { kind: 'new', requestId: existing.id };
    }

    const request: ReplyRequest = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      targetCommentId: input.targetCommentId,
      idempotencyKey: input.idempotencyKey,
      requestHash: input.requestHash,
      status: 'pending',
      replyCommentId: null,
    };
    this.replyRequests.set(key, request);
    return { kind: 'new', requestId: request.id };
  }

  async completeReply(input: {
    requestId: string;
    context: CommentContext;
    providerComment: ProviderComment;
  }): Promise<Comment> {
    const [comment] = await this.upsertProviderComments(input.context, [input.providerComment]);
    if (!comment) throw new Error('Reply upsert did not return a comment');

    for (const request of this.replyRequests.values()) {
      if (request.id === input.requestId) {
        request.status = 'succeeded';
        request.replyCommentId = comment.id;
        break;
      }
    }
    return comment;
  }

  async failReply(requestId: string): Promise<void> {
    for (const request of this.replyRequests.values()) {
      if (request.id === requestId) {
        request.status = 'failed';
        break;
      }
    }
  }
}
