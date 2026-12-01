// Bundles the API and the migration runner into dist/ for production (one file each, run by
// plain Node; no TypeScript tools needed at runtime). Migrations are read from ../migrations.
import { build } from 'esbuild';

const shared = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  // pg can use an optional native driver; GoalFlow does not.
  external: ['pg-native'],
  // Some bundled packages are CommonJS and call require(); ESM output needs this shim.
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
};

await build({ ...shared, entryPoints: ['src/index.ts'], outfile: 'dist/index.mjs' });
await build({ ...shared, entryPoints: ['src/migrate.ts'], outfile: 'dist/migrate.mjs' });
console.log('built API into dist/');
