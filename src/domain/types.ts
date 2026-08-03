export type Platform = string;

export interface PublishedPostContext {
  id: string;
  workspaceId: string;
  platform: Platform;
  externalPostId: string;
  socialAccountId: string;
  externalAccountId: string;
  credentialRef: string;
}

export interface CommentContext extends PublishedPostContext {
  commentId: string;
  externalCommentId: string;
}

export interface ProviderComment {
  externalId: string;
  externalParentId: string | null;
  authorExternalId: string | null;
  authorDisplayName: string | null;
  text: string;
  createdAt: Date;
  updatedAt: Date | null;
  raw: unknown;
}

export interface Comment {
  id: string;
  postId: string;
  platform: Platform;
  externalId: string;
  parentId: string | null;
  externalParentId: string | null;
  author: {
    externalId: string | null;
    displayName: string | null;
  };
  text: string;
  createdAt: string;
  updatedAt: string | null;
}

export interface ProviderCommentPage {
  comments: ProviderComment[];
  nextCursor: string | null;
}

export interface ReplyClaimNew {
  kind: 'new';
  requestId: string;
}

export interface ReplyClaimReplay {
  kind: 'replay';
  comment: Comment;
}

export interface ReplyClaimInProgress {
  kind: 'in_progress';
}

export type ReplyClaim = ReplyClaimNew | ReplyClaimReplay | ReplyClaimInProgress;
