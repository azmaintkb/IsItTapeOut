import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    include: [
      'packages/**/test/**/*.test.ts',
      'apps/**/test/**/*.test.ts',
      'registry/test/**/*.test.ts',
      'scripts/**/*.test.ts',
    ],
    environment: 'node',
  },
  resolve: {
    alias: {
      '@tapeverify/engine': path.join(root, 'packages/engine/src/index.ts'),
      '@tapeverify/registry': path.join(root, 'registry/src/index.ts'),
      '@tapeverify/telegram': path.join(root, 'apps/telegram/src/index.ts'),
      '@tapeverify/x': path.join(root, 'apps/x/src/index.ts'),
    },
  },
});
