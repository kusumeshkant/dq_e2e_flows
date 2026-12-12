import { finishRun } from './runLifecycle';

export default async function globalTeardown(): Promise<void> {
  await finishRun({ suite: 'flows' });
}
