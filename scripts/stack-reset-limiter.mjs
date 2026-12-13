#!/usr/bin/env node
/**
 * Local stack only: restarts the backend container, which empties
 * express-rate-limit's in-memory store (200 GraphQL requests / 15 min / IP,
 * hard-coded in de_backend). CI runs L1 flows and the security suite as two
 * groups with a reset between them, so each group stays inside one client's
 * honest budget; the suite never fakes client IPs to get around the limit.
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const compose = ['compose', '-f', join('env', 'docker-compose.yml')];
execFileSync('docker', [...compose, 'restart', 'backend'], { stdio: 'inherit' });
execFileSync('docker', [...compose, 'up', '-d', '--wait', '--wait-timeout', '180', 'backend'], { stdio: 'inherit' });
console.log('[stack] backend restarted (rate-limit window reset)');
