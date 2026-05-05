type AutomationInput = {
  source?: string;
  payload?: unknown;
};

export async function run(input: AutomationInput) {
  console.log('Running test automation...');
  console.log('Input:', input);

  return {
    success: true,
    message: 'Test automation completed',
    receivedAt: new Date().toISOString(),
  };
}
