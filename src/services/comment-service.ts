import { createHash } from 'node:crypto';
import { ConflictError, NotFoundError, PlatformError, ValidationError } from '../domain/errors.js';
import type { Comment } from '../domain/types.js';
import type { AdapterRegistry } from '../platforms/adapter-registry.js';
import type { CommentRepository } from '../repositories/comment-repository.js';
import type { CredentialProvider } from '../security/credential-provider.js';

export interface CommentPage {
  comments: Comment[];
  nextCursor: string | null;
}

export class CommentService {
  constructor(
    private readonly repository: CommentRepository,
    private readonly adapters: AdapterRegistry,
    private readonly credentials: CredentialProvider,
  ) {}

  async listComments(input: {
    workspaceId: string;
    postId: string;
    cursor: string | null;
    limit: number;
  }): Promise<CommentPage> {
    const context = await this.repository.getPublishedPostContext(input.workspaceId, input.postId);
    if (!context) throw new NotFoundError('Published post');

    const adapter = this.adapters.get(context.platform);
    const credentials = await this.credentials.resolve(context.credentialRef);

    try {
      const page = await adapter.listComments({
        externalPostId: context.externalPostId,
        credentials,
        cursor: input.cursor,
        limit: input.limit,
      });
      const comments = await this.repository.upsertProviderComments(context, page.comments);
      return { comments, nextCursor: page.nextCursor };
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      throw new PlatformError(
        context.platform,
        error instanceof Error ? error.message : 'Unable to retrieve provider comments',
        true,
      );
    }
  }

  async reply(input: {
    workspaceId: string;
    commentId: string;
    text: string;
    idempotencyKey: string;
  }): Promise<{ comment: Comment; idempotentReplay: boolean }> {
    const text = input.text.trim();
    if (text.length === 0) throw new ValidationError('Reply text cannot be empty');
    if (text.length > 5000) {
      throw new ValidationError('Reply text is too long', { maxCharacters: 5000 });
    }
    if (!input.idempotencyKey || input.idempotencyKey.length > 255) {
      throw new ValidationError('A valid Idempotency-Key header is required');
    }

    const context = await this.repository.getCommentContext(input.workspaceId, input.commentId);
    if (!context) throw new NotFoundError('Comment');

    const requestHash = createHash('sha256')
      .update(JSON.stringify({ commentId: input.commentId, text }))
      .digest('hex');

    const claim = await this.repository.claimReply({
      workspaceId: input.workspaceId,
      targetCommentId: input.commentId,
      idempotencyKey: input.idempotencyKey,
      requestHash,
      text,
    });

    if (claim.kind === 'replay') {
      return { comment: claim.comment, idempotentReplay: true };
    }
    if (claim.kind === 'in_progress') {
      throw new ConflictError(
        'REPLY_IN_PROGRESS',
        'A reply with this Idempotency-Key is already being processed',
      );
    }

    try {
      const adapter = this.adapters.get(context.platform);
      const credentials = await this.credentials.resolve(context.credentialRef);
      const providerReply = await adapter.replyToComment({
        externalPostId: context.externalPostId,
        externalCommentId: context.externalCommentId,
        text,
        credentials,
        idempotencyKey: input.idempotencyKey,
      });
      const comment = await this.repository.completeReply({
        requestId: claim.requestId,
        context,
        providerComment: providerReply,
      });
      return { comment, idempotentReplay: false };
    } catch (error) {
      await this.repository.failReply(
        claim.requestId,
        error instanceof Error ? error.message : 'Unknown platform error',
      );
      if (error instanceof ValidationError || error instanceof ConflictError) throw error;
      throw new PlatformError(
        context.platform,
        error instanceof Error ? error.message : 'Unable to publish reply',
        true,
      );
    }
  }
}
