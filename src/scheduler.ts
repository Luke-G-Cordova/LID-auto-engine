import cron from 'node-cron';
import { automationQueue } from './queue';

cron.schedule('*/15 * * * *', async () => {
  // await automationQueue.add('rocklin-brewfest-eventbrite', {
  //   automationName: 'rocklin-brewfest-eventbrite',
  //   input: {
  //     source: 'schedule',
  //     payload: {
  //       scheduledAt: new Date().toISOString(),
  //     },
  //   },
  // });
});

console.log('Scheduler is running...');
