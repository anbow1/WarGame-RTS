import { execSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';
import { offlineFiles } from './tools/pwa/plugin.ts';

function buildStamp(): string {
  try {
    const out = execSync('git log -1 --format=%h·%cs', { encoding: 'utf8' }).trim();
    const dirty = execSync('git status --porcelain -- .', { encoding: 'utf8' }).trim() !== '';
    return out.replace('·', ' · ') + (dirty ? ' +' : '');
  } catch {
    return 'dev';
  }
}

export default defineConfig({
  base: './',
  plugins: [offlineFiles()],
  define: { __BUILD__: JSON.stringify(buildStamp()) },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // building a map takes 3-4 s, more on a busy machine: vitest's own 5 s limit fails sound tests
    testTimeout: 30_000,
  },
});
