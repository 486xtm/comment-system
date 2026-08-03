# API summary

## `GET /v1/posts/:postId/comments`

Query parameters:

- `limit`: integer, 1-100, default 50
- `cursor`: opaque provider pagination cursor

Status codes: `200`, `400`, `404`, `422`, `503`.

## `POST /v1/comments/:commentId/replies`

Headers:

- `Idempotency-Key`: required, max 255 characters

Body:

```json
{ "text": "Reply body" }
```

Status codes:

- `201`: reply created
- `200`: idempotent replay
- `400`: invalid request
- `404`: comment not found
- `409`: key reuse or request already in progress
- `422`: unsupported platform or non-retryable provider rejection
- `503`: retryable provider failure
