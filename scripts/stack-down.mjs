#!/usr/bin/env node
// Stops the local stack and deletes its volumes (the local DB is per run).
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

execFileSync('docker', ['compose', '-f', join('env', 'docker-compose.yml'), 'down', '-v', '--remove-orphans'], { stdio: 'inherit' });
