import pg from 'pg';
import { loadConfig } from './config.js';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
const POST_ID = '33333333-3333-4333-8333-333333333333';

const pool = new pg.Pool({ connectionString: loadConfig().databaseUrl });
try {
  await pool.query(
    `INSERT INTO social_accounts
       (id, workspace_id, platform, external_account_id, credential_ref)
     VALUES ($1,$2,'instagram','demo-account','DEMO_INSTAGRAM_TOKEN')
     ON CONFLICT DO NOTHING`,
    [ACCOUNT_ID, WORKSPACE_ID],
  );
  await pool.query(
    `INSERT INTO published_posts
       (id, workspace_id, social_account_id, external_post_id, published_at)
     VALUES ($1,$2,$3,'demo-post',now())
     ON CONFLICT DO NOTHING`,
    [POST_ID, WORKSPACE_ID, ACCOUNT_ID],
  );
  console.log(JSON.stringify({ workspaceId: WORKSPACE_ID, postId: POST_ID }, null, 2));
} finally {
  await pool.end();
}
