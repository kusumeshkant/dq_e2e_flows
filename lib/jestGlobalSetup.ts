import { startRun } from './runLifecycle';

export default async function globalSetup(): Promise<void> {
  await startRun({ suite: 'flows' });
}
