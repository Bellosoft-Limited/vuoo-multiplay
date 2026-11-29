import type { FastifyInstance } from 'fastify';

export interface HealthDependencies {
  checkDatabase: () => Promise<void>;
}

/** Checks the process and the database connection (docs/stack.md §14). */
export function registerHealthRoute(app: FastifyInstance, deps: HealthDependencies): void {
  app.get('/api/health', async (request, reply) => {
    try {
      await deps.checkDatabase();
      return await reply.send({ status: 'ok' });
    } catch (error) {
      request.log.error({ err: error }, 'health check: database unavailable');
      return await reply
        .code(503)
        .send({ code: 'DATABASE_UNAVAILABLE', message: 'Database unavailable' });
    }
  });
}
