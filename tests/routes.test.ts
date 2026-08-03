import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { AdapterRegistry } from '../src/platforms/adapter-registry.js';
import { FakePlatformAdapter } from '../src/platforms/fake-platform-adapter.js';
import { InMemoryCommentRepository } from '../src/repositories/in-memory-comment-repository.js';
import type { CredentialProvider } from '../src/security/credential-provider.js';
import { CommentService } from '../src/services/comment-service.js';

let app: FastifyInstance | undefined;
afterEach(async () => {
  if (app) await app.close();
  app = undefined;
});

function fixture(): FastifyInstance {
  const repository = new InMemoryCommentRepository();
  repository.seedPost({
    id: 'post-1',
    workspaceId: 'workspace-1',
    platform: 'linkedin',
    externalPostId: 'linkedin-post-1',
    socialAccountId: 'account-1',
    externalAccountId: 'external-account-1',
    credentialRef: 'secret/demo',
  });
  const adapter = new FakePlatformAdapter('linkedin');
  adapter.seed('linkedin-post-1', [{
    externalId: 'comment-1',
    externalParentId: null,
    authorExternalId: 'person-1',
    authorDisplayName: 'Grace',
    text: 'Interesting!',
    createdAt: new Date('2026-08-01T00:00:00Z'),
    updatedAt: null,
    raw: {},
  }]);
  const credentialProvider: CredentialProvider = {
    resolve: async () => ({ accessToken: 'token' }),
  };
  return buildApp(new CommentService(
    repository,
    new AdapterRegistry([adapter]),
    credentialProvider,
  ));
}

describe('comment routes', () => {
  it('returns comments through the REST API', async () => {
    app = fixture();
    const response = await app.inject({
      method: 'GET',
      url: '/v1/posts/post-1/comments?limit=10',
      headers: { 'x-workspace-id': 'workspace-1' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      data: [{ platform: 'linkedin', text: 'Interesting!' }],
      paging: { nextCursor: null },
    });
  });
});
