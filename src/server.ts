import pg from 'pg';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { AdapterRegistry } from './platforms/adapter-registry.js';
import { FakePlatformAdapter } from './platforms/fake-platform-adapter.js';
import { PgCommentRepository } from './repositories/pg-comment-repository.js';
import { EnvironmentCredentialProvider } from './security/credential-provider.js';
import { CommentService } from './services/comment-service.js';

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.databaseUrl });

// These fake adapters make the take-home runnable without real platform tokens.
// A real deployment registers InstagramAdapter, LinkedInAdapter, etc. here.
const instagram = new FakePlatformAdapter('instagram');
const linkedin = new FakePlatformAdapter('linkedin');
instagram.seed('demo-post', [{
  externalId: 'demo-comment-1',
  externalParentId: null,
  authorExternalId: 'demo-user-1',
  authorDisplayName: 'Demo User',
  text: 'This is a seeded provider comment.',
  createdAt: new Date('2026-08-01T12:00:00Z'),
  updatedAt: null,
  raw: { demo: true },
}]);
const repository = new PgCommentRepository(pool);
const registry = new AdapterRegistry([instagram, linkedin]);
const credentialProvider = new EnvironmentCredentialProvider();
const service = new CommentService(repository, registry, credentialProvider);
const app = buildApp(service);

const shutdown = async (): Promise<void> => {
  await app.close();
  await pool.end();
};
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());

await app.listen({ host: config.host, port: config.port });
