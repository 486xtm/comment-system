import { describe, expect, it } from 'vitest';
import { AdapterRegistry } from '../src/platforms/adapter-registry.js';
import { FakePlatformAdapter } from '../src/platforms/fake-platform-adapter.js';
import { InMemoryCommentRepository } from '../src/repositories/in-memory-comment-repository.js';
import type { CredentialProvider } from '../src/security/credential-provider.js';
import { CommentService } from '../src/services/comment-service.js';

const WORKSPACE_ID = 'workspace-1';
const POST_ID = 'post-1';

function createFixture() {
  const repository = new InMemoryCommentRepository();
  repository.seedPost({
    id: POST_ID,
    workspaceId: WORKSPACE_ID,
    platform: 'instagram',
    externalPostId: 'external-post-1',
    socialAccountId: 'account-1',
    externalAccountId: 'external-account-1',
    credentialRef: 'secret/demo',
  });

  const adapter = new FakePlatformAdapter('instagram');
  adapter.seed('external-post-1', [
    {
      externalId: 'provider-comment-1',
      externalParentId: null,
      authorExternalId: 'author-1',
      authorDisplayName: 'Ada',
      text: 'Great post',
      createdAt: new Date('2026-08-01T12:00:00Z'),
      updatedAt: null,
      raw: { id: 'provider-comment-1' },
    },
  ]);

  const credentials: CredentialProvider = {
    resolve: async () => ({ accessToken: 'test-token' }),
  };
  const service = new CommentService(
    repository,
    new AdapterRegistry([adapter]),
    credentials,
  );
  return { service };
}

describe('CommentService', () => {
  it('retrieves and normalizes provider comments', async () => {
    const { service } = createFixture();
    const page = await service.listComments({
      workspaceId: WORKSPACE_ID,
      postId: POST_ID,
      cursor: null,
      limit: 20,
    });

    expect(page.comments).toHaveLength(1);
    expect(page.comments[0]).toMatchObject({
      platform: 'instagram',
      externalId: 'provider-comment-1',
      text: 'Great post',
    });
  });

  it('replays a reply safely for the same idempotency key', async () => {
    const { service } = createFixture();
    const page = await service.listComments({
      workspaceId: WORKSPACE_ID,
      postId: POST_ID,
      cursor: null,
      limit: 20,
    });
    const target = page.comments[0];
    if (!target) throw new Error('Missing seeded comment');

    const first = await service.reply({
      workspaceId: WORKSPACE_ID,
      commentId: target.id,
      text: 'Thank you!',
      idempotencyKey: 'request-123',
    });
    const second = await service.reply({
      workspaceId: WORKSPACE_ID,
      commentId: target.id,
      text: 'Thank you!',
      idempotencyKey: 'request-123',
    });

    expect(first.idempotentReplay).toBe(false);
    expect(second.idempotentReplay).toBe(true);
    expect(second.comment.id).toBe(first.comment.id);
  });

  it('rejects reuse of an idempotency key for different content', async () => {
    const { service } = createFixture();
    const page = await service.listComments({
      workspaceId: WORKSPACE_ID,
      postId: POST_ID,
      cursor: null,
      limit: 20,
    });
    const target = page.comments[0];
    if (!target) throw new Error('Missing seeded comment');

    await service.reply({
      workspaceId: WORKSPACE_ID,
      commentId: target.id,
      text: 'First reply',
      idempotencyKey: 'same-key',
    });

    await expect(
      service.reply({
        workspaceId: WORKSPACE_ID,
        commentId: target.id,
        text: 'Different reply',
        idempotencyKey: 'same-key',
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', statusCode: 409 });
  });
});
