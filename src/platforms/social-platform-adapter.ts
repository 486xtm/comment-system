import type { ProviderComment, ProviderCommentPage } from '../domain/types.js';

export interface PlatformCredentials {
  accessToken: string;
}

export interface ListCommentsInput {
  externalPostId: string;
  credentials: PlatformCredentials;
  cursor: string | null;
  limit: number;
}

export interface ReplyToCommentInput {
  externalPostId: string;
  externalCommentId: string;
  text: string;
  credentials: PlatformCredentials;
  idempotencyKey: string;
}

export interface SocialPlatformAdapter {
  readonly platform: string;
  listComments(input: ListCommentsInput): Promise<ProviderCommentPage>;
  replyToComment(input: ReplyToCommentInput): Promise<ProviderComment>;
}
