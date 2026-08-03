import Fastify, { type FastifyInstance } from 'fastify';
import { AppError } from './domain/errors.js';
import { registerCommentRoutes } from './http/comment-routes.js';
import type { CommentService } from './services/comment-service.js';

export function buildApp(commentService: CommentService): FastifyInstance {
  const app = Fastify({ logger: false });

  app.get('/health', async () => ({ status: 'ok' }));
  app.register(registerCommentRoutes, { commentService });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
        },
      });
    }

    const fastifyError = error as { validation?: unknown; message: string };
    if (fastifyError.validation) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: fastifyError.message },
      });
    }

    app.log.error(error);
    return reply.code(500).send({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
  });

  return app;
}
