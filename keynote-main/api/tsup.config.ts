import { defineConfig } from 'tsup';

// One bundle per entry. The shared rules are TypeScript source, so they are bundled in, not imported at runtime.
export default defineConfig({
  entry: ['src/server.ts', 'src/cli.ts'],
  format: 'esm',
  target: 'node22',
  platform: 'node',
  clean: true,
  noExternal: ['@keynote/shared'],
});
