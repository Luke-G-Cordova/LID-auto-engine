import Fastify from 'fastify';
import 'dotenv/config';
import { webhookRoutes } from './routes/webhooks';
import { runRoutes } from './routes/run';

const app = Fastify({
  logger: true,
});

app.register(webhookRoutes);
app.register(runRoutes);

app.get('/health', async () => {
  return {
    success: true,
    status: 'healthy',
  };
});

const start = async () => {
  try {
    const port = Number(process.env.PORT || 3000);

    await app.listen({
      port,
      host: '0.0.0.0',
    });

    app.log.info(`Server listening on port ${port}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

start();
