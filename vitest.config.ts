import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'core', root: 'packages/core', environment: 'node' } },
      { test: { name: 'server', root: 'packages/server', environment: 'node', testTimeout: 20000 } },
      { test: { name: 'web', root: 'packages/web', environment: 'node' } },
    ],
  },
});
