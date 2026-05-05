import type { FastifyInstance } from 'fastify';
import { automationQueue } from '../queue';

export async function webhookRoutes(app: FastifyInstance) {
  app.post('/webhooks/:automationName', async (request, reply) => {
    const { automationName } = request.params as { automationName: string };

    const job = await automationQueue.add(
      automationName,
      {
        automationName,
        input: {
          source: 'webhook',
          payload: request.body,
        },
      },
      {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
      },
    );

    return reply.send({
      success: true,
      jobId: job.id,
      automationName,
    });
  });
}
