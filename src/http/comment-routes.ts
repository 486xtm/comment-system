import type { FastifyInstance } from 'fastify';
import { ValidationError } from '../domain/errors.js';
import type { CommentService } from '../services/comment-service.js';

interface RouteOptions {
  commentService: CommentService;
}

// In production, authentication middleware would derive this from a JWT/session.
function getWorkspaceId(headers: Record<string, unknown>): string {
  const value = headers['x-workspace-id'];
  if (typeof value !== 'string' || value.length === 0) {
    throw new ValidationError('x-workspace-id header is required for this demo');
  }
  return value;
}

export async function registerCommentRoutes(
  fastify: FastifyInstance,
  options: RouteOptions,
): Promise<void> {
  fastify.get('/v1/posts/:postId/comments', {
    schema: {
      params: {
        type: 'object',
        required: ['postId'],
        properties: { postId: { type: 'string', minLength: 1 } },
      },
      querystring: {
        type: 'object',
        properties: {
          cursor: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
        },
      },
    },
  }, async (request) => {
    const { postId } = request.params as { postId: string };
    const query = request.query as { cursor?: string; limit?: number };
    const result = await options.commentService.listComments({
      workspaceId: getWorkspaceId(request.headers),
      postId,
      cursor: query.cursor ?? null,
      limit: query.limit ?? 50,
    });
    return {
      data: result.comments,
      paging: { nextCursor: result.nextCursor },
    };
  });

  fastify.post('/v1/comments/:commentId/replies', {
    schema: {
      params: {
        type: 'object',
        required: ['commentId'],
        properties: { commentId: { type: 'string', minLength: 1 } },
      },
      headers: {
        type: 'object',
        required: ['idempotency-key'],
        properties: {
          'idempotency-key': { type: 'string', minLength: 1, maxLength: 255 },
        },
      },
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: { text: { type: 'string', minLength: 1, maxLength: 5000 } },
      },
    },
  }, async (request, reply) => {
    const { commentId } = request.params as { commentId: string };
    const { text } = request.body as { text: string };
    const idempotencyKey = request.headers['idempotency-key'];
    if (typeof idempotencyKey !== 'string') {
      throw new ValidationError('Idempotency-Key header is required');
    }

    const result = await options.commentService.reply({
      workspaceId: getWorkspaceId(request.headers),
      commentId,
      text,
      idempotencyKey,
    });
    reply.code(result.idempotentReplay ? 200 : 201);
    return {
      data: result.comment,
      meta: { idempotentReplay: result.idempotentReplay },
    };
  });
}
