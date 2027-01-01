import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/test/setup.ts'],
    passWithNoTests: false,
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      'e2e/**',
      // Workspace packages run their own suite via `pnpm --filter <pkg> test`
      // (own env/deps); running them here too would double-execute them.
      'packages/**',
      '**/*.bench.test.ts',
    ],
    // Restore spy implementations and global stubs between tests by default.
    restoreMocks: true,
    unstubGlobals: true,
    pool: 'threads',
    maxWorkers: '50%',
    // Preload a filter for undici's ExperimentalWarning (DecompressInterceptor)
    // before jsdom environment setup triggers it in each worker. The warning
    // fires when `new JSDOM()` calls undici's interceptors.decompress(), which
    // happens during environment setup — before setupFiles run. NODE_OPTIONS
    // is the only mechanism that preloads early enough. See
    // scripts/filter-experimental-warnings.cjs for details.
    env: {
      NODE_OPTIONS: `--require=${path.resolve(import.meta.dirname, './scripts/filter-experimental-warnings.cjs')}`,
    },
    // Test-source types are checked separately by `pnpm run typecheck:test`;
    // Vitest's experimental typecheck feature duplicates that gate and emits a warning.
    coverage: {
      provider: 'v8',
      // `json-summary` writes coverage/coverage-summary.json, which the
      // "Generate coverage badge" step in .github/workflows/ci-and-labels.yml
      // reads on every push to main.
      reporter: ['text', 'json', 'json-summary', 'html'],
      include: ['src/**/*.{ts,tsx}', '!src/**/*.d.ts'],
      exclude: [
        '**/node_modules/**',
        '**/dist/**',
        '**/*.config.*',
        '**/__tests__/**',
        // Workspace packages are measured by their own suites
        // (`pnpm --filter <pkg> test`); only root-run imports via the
        // `dks-core` alias can leak them into this window.
        'packages/**',
        // Test files colocated with source must not inflate coverage —
        // only production modules count toward thresholds (Plan 131 G7).
        'src/**/*.test.ts',
        'src/**/*.test.tsx',
        'src/**/*.spec.ts',
        'src/test/**',
      ],
      // Honest baselines measured after excluding test files from coverage
      // (Plan 131 G7). Plan 130 A18 owns raising these targets.
      thresholds: {
        branches: 75,
        functions: 78,
        lines: 84,
        statements: 85,
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      // Tests consume dks-core from source so the unit suite never depends on
      // the package's build output; dev/build still compile it via its script.
      'dks-core': path.resolve(import.meta.dirname, './packages/dks-core/src'),
      // Same for the single Node FsPort implementation the MCP adapter imports
      // from the CLI package since plan 269 (tests/bundle-loader-contract.test.ts
      // drives both consumers through it).
      'dks-cli/fs-port': path.resolve(import.meta.dirname, './packages/dks-cli/src/fs-port.ts'),
    },
  },
});
