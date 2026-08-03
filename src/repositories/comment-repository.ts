import type {
  Comment,
  CommentContext,
  ProviderComment,
  PublishedPostContext,
  ReplyClaim,
} from '../domain/types.js';

export interface CommentRepository {
  getPublishedPostContext(workspaceId: string, postId: string): Promise<PublishedPostContext | null>;
  getCommentContext(workspaceId: string, commentId: string): Promise<CommentContext | null>;

  upsertProviderComments(
    context: PublishedPostContext,
    comments: ProviderComment[],
  ): Promise<Comment[]>;

  claimReply(input: {
    workspaceId: string;
    targetCommentId: string;
    idempotencyKey: string;
    requestHash: string;
    text: string;
  }): Promise<ReplyClaim>;

  completeReply(input: {
    requestId: string;
    context: CommentContext;
    providerComment: ProviderComment;
  }): Promise<Comment>;

  failReply(requestId: string, errorMessage: string): Promise<void>;
}
