import { build } from 'esbuild';

// Single server bundle, including the internal packages consumed from source.
// The final image does not need node_modules.
await build({
  entryPoints: {
    main: 'src/main.ts',
    migrate: 'src/persistence/migrate.ts',
    'admin-create': 'src/cli/admin-create.ts',
  },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  external: ['pg-native'],
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
