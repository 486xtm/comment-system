# Blotato Comment System Take-Home

A partial implementation of a multi-platform comment service for published social posts.

## What is included

- REST endpoints to retrieve comments and reply to a comment
- A normalized domain model independent of any social platform
- A platform adapter/registry pattern for adding new providers
- PostgreSQL schema and repository implementation
- Idempotent reply handling to prevent duplicate external comments on retries
- Runnable fake Instagram and LinkedIn adapters
- Unit and route tests

## Architecture

```text
HTTP route
   -> CommentService (use-case orchestration)
      -> AdapterRegistry -> SocialPlatformAdapter (Instagram, LinkedIn, ...)
      -> CredentialProvider (secret reference -> token)
      -> CommentRepository (PostgreSQL or in-memory test implementation)
```

The service owns cross-platform behavior. An adapter owns provider-specific URLs, payloads, pagination, rate-limit interpretation, and response mapping.

## Database schema

The migration is in [`db/migrations/001_init.sql`](db/migrations/001_init.sql).

Main tables:

| Table | Purpose |
|---|---|
| `social_accounts` | Connects a workspace to an external platform account. Stores only a secret reference, not a plaintext token. |
| `published_posts` | Maps an internal post ID to its platform post ID and account. |
| `comments` | Local normalized cache of provider comments and replies. Raw provider JSON is retained for debugging and future fields. |
| `comment_sync_state` | Stores provider pagination/sync state for incremental or background synchronization. |
| `comment_reply_requests` | Durable idempotency record for reply side effects. |

`platform` is a string rather than a PostgreSQL enum. Adding a platform should be an application/configuration change, not a database migration.

Comments are unique by `(social_account_id, external_comment_id)`. Provider IDs are not assumed to be globally unique.

## API design

### Retrieve comments

```http
GET /v1/posts/{postId}/comments?limit=50&cursor=<opaque-provider-cursor>
X-Workspace-Id: 11111111-1111-4111-8111-111111111111
```

Response:

```json
{
  "data": [
    {
      "id": "internal-comment-id",
      "postId": "internal-post-id",
      "platform": "instagram",
      "externalId": "provider-comment-id",
      "parentId": null,
      "externalParentId": null,
      "author": {
        "externalId": "provider-user-id",
        "displayName": "Ada"
      },
      "text": "Great post",
      "createdAt": "2026-08-01T12:00:00.000Z",
      "updatedAt": null
    }
  ],
  "paging": {
    "nextCursor": "provider-cursor-or-null"
  }
}
```

The current implementation performs a provider read and upserts the returned page into the local cache. At larger scale I would optionally support a cache-first mode backed by a background sync worker.

### Reply to a comment

```http
POST /v1/comments/{commentId}/replies
X-Workspace-Id: 11111111-1111-4111-8111-111111111111
Idempotency-Key: 54c6dc07-daa0-4ee5-b42f-a94425e613c9
Content-Type: application/json

{
  "text": "Thanks for the feedback!"
}
```

A new provider reply returns `201`. Replaying the same request and idempotency key returns the original result with `200` and `meta.idempotentReplay=true`. Reusing a key with a different request body returns `409`.

Errors have one shape:

```json
{
  "error": {
    "code": "PLATFORM_ERROR",
    "message": "Provider request failed",
    "details": {
      "platform": "instagram",
      "retryable": true
    }
  }
}
```

## Major design decisions

### 1. Ports and adapters for platform extensibility

`SocialPlatformAdapter` is the extension point. The application does not switch on platform names in the service layer. Adding a provider means implementing two methods and registering the adapter:

```ts
interface SocialPlatformAdapter {
  readonly platform: string;
  listComments(input: ListCommentsInput): Promise<ProviderCommentPage>;
  replyToComment(input: ReplyToCommentInput): Promise<ProviderComment>;
}
```

This isolates provider-specific authentication, field names, pagination, API versions, rate limits, and reply semantics.

### 2. Internal IDs plus external IDs

REST clients use stable internal UUIDs. Provider IDs are stored separately. This avoids leaking provider identity rules into every caller and supports migrations or imported posts.

### 3. Workspace isolation in every lookup

Every post/comment query includes `workspace_id`. Composite foreign keys prevent a record from accidentally referencing an account or post from a different tenant. In a real system the workspace would come from authenticated request context, not the demo header.

### 4. Durable idempotency for writes

External reply creation is a side effect. Network timeouts and client retries can duplicate comments. A request row is created before calling the provider, keyed by `(workspace_id, idempotency_key)` and hashed against the target and body.

There is still an unavoidable edge case when a provider accepts a reply but the application fails before persisting success and the provider offers no idempotency support. Production mitigation would be:

1. Pass the stable key to providers that support it.
2. Reconcile stale `pending` requests by querying the provider.
3. Use a short lease/state machine instead of immediately retrying uncertain requests.

The take-home implementation marks definite failures retryable and returns `409` while a request is pending.

### 5. Preserve raw provider payloads

Normalized fields serve the product, while `raw_payload JSONB` makes debugging and future backfills possible without immediately expanding the schema for every provider-only attribute. Raw payload access should be restricted because it may contain personal data.

### 6. Provider cursor remains opaque

The API forwards an opaque cursor and does not interpret it in the domain layer. A production public API could wrap/sign the cursor to prevent clients from depending on provider formatting.

### 7. Secrets are referenced, not stored in the comments database

`credential_ref` points to a secret manager entry. The demo resolves environment variables only to keep local setup simple.

## Assumptions

- A published post and connected social account already exist before comments are requested.
- Authentication, OAuth connection flows, and publishing posts are outside this task.
- The authenticated user is authorized for exactly one workspace; the demo uses `X-Workspace-Id` to represent that context.
- Providers expose a stable external comment ID and some form of cursor pagination.
- The initial feature needs text replies only. Attachments, reactions, editing, deletion, moderation, and webhooks are out of scope.
- Reply nesting is represented by a parent comment. Provider-specific limits on nesting are enforced in adapters.
- The local database is a cache/system record, while the social platform remains authoritative for provider comment state.
- Comment bodies are stored as plain text. HTML/mentions would be normalized or separately represented if required.

## Production extensions

- OAuth token refresh and encrypted secret management
- Provider-specific rate-limit handling and circuit breakers
- Webhook ingestion plus periodic reconciliation
- Queue-backed sync/reply workers for higher latency providers
- Cursor signing and cache-first reads
- Audit events, metrics, distributed tracing, and dead-letter handling
- Soft deletion/tombstones when provider comments disappear
- Per-platform capability metadata, such as maximum reply length or nested-reply support

## Run locally

Requirements: Node.js 22+, Docker, and `psql`.

```bash
cp .env.example .env
export $(grep -v '^#' .env | xargs)
docker compose up -d
npm install
npm run db:migrate
npm run seed
npm test
npm run dev
```

The seed command prints the demo workspace and post IDs. The fake adapters intentionally have no real provider network calls; tests seed their data directly.

## Example curl

```bash
curl -s \
  -H 'X-Workspace-Id: 11111111-1111-4111-8111-111111111111' \
  'http://localhost:3000/v1/posts/33333333-3333-4333-8333-333333333333/comments?limit=50'
```

## AI tool usage

I used an AI assistant to pressure-test the design, identify failure modes around external side effects and idempotency, generate an initial code scaffold, and review the README. I manually selected the architecture, refined the schema and API contracts, and validated the implementation with tests and TypeScript type checking.
