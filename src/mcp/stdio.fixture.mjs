import { spawn } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { fixtureServer } from './server.fixture.ts';

if (process.env.TEST_PID_FILE) writeFileSync(process.env.TEST_PID_FILE, String(process.pid));
if (process.env.TEST_START_LOG) appendFileSync(process.env.TEST_START_LOG, `${process.pid}\n`);
if (process.env.TEST_MODE === 'ignore-term')
  process.on('SIGTERM', () => {
    if (process.env.TEST_TERM_FILE) writeFileSync(process.env.TEST_TERM_FILE, 'ignored');
  });
if (process.env.TEST_MODE === 'hang-connect') {
  setInterval(() => undefined, 1000);
} else if (process.env.TEST_MODE === 'overflow') {
  process.stdout.write('x'.repeat(2_000_000));
} else if (process.env.TEST_MODE === 'stderr-overflow') {
  process.stderr.write('x'.repeat(2_000_000));
} else {
  const environment = {
    TEST_SECRET: process.env.TEST_SECRET,
    AMBIENT_SENTINEL: process.env.AMBIENT_SENTINEL,
    HOME: process.env.HOME,
    TEST_SELECTED: process.env.TEST_SELECTED,
  };
  const server = fixtureServer({
    mode: process.env.TEST_MODE,
    environment,
    cancelled: () => {
      if (process.env.TEST_CANCEL_FILE) writeFileSync(process.env.TEST_CANCEL_FILE, 'cancelled');
    },
    spawnChild: () => {
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        stdio: 'ignore',
        env: {},
      });
      if (process.env.TEST_GRANDPID_FILE) writeFileSync(process.env.TEST_GRANDPID_FILE, String(child.pid));
    },
  });
  await server.connect(new StdioServerTransport());
}
