import { Worker } from 'bullmq';
import { connection } from './queue';

const automations: Record<string, (input: any) => Promise<any>> = {
  'test-automation': async (input) => {
    const automation = await import('./automations/test-automation');
    return automation.run(input);
  },
  'rocklin-brewfest-eventbrite': async (input) => {
    const automation =
      await import('./automations/rocklin-brewfest-eventbrite');
    return automation.run(input);
  },
  'ghl-contact-enrichment': async (input) => {
    const automation = await import('./automations/ghl-contact-enrichment');
    return automation.run(input);
  },
};

new Worker(
  'automations',
  async (job) => {
    const { automationName, input } = job.data;

    const automation = automations[automationName];

    if (!automation) {
      throw new Error(`Automation not found: ${automationName}`);
    }

    console.log(`Running automation: ${automationName}`);

    const result = await automation(input);

    console.log('Automation result:', result);

    return result;
  },
  {
    connection,
  },
);

console.log('Worker is running...');
