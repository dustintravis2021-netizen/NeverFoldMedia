import { build } from 'esbuild';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = new URL('../public/', import.meta.url);
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN || '';
if (dsn) {
  // Validate without logging a configured DSN. Never substitute SENTRY_AUTH_TOKEN.
  let valid = false;
  try {
    const parsed = new URL(dsn);
    valid = parsed.protocol === 'https:' && !!parsed.username && !parsed.password && /^\/\d+$/.test(parsed.pathname);
  } catch {
    // Do not expose malformed configuration in the build log.
  }
  if (!valid) throw new Error('NEXT_PUBLIC_SENTRY_DSN must be a public HTTPS browser DSN');
}

await rm(output, { recursive: true, force: true });
await mkdir(new URL('assets/', output), { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: ['src/monitoring.js'],
  outfile: fileURLToPath(new URL('assets/monitoring.js', output)),
  bundle: true,
  minify: true,
  sourcemap: false,
  target: ['es2020'],
  define: {
    __SENTRY_PUBLIC_DSN__: JSON.stringify(dsn),
    __DEPLOYMENT_ENV__: JSON.stringify(process.env.VERCEL_ENV || 'development'),
    __DEPLOYMENT_RELEASE__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA || 'local'),
  },
});
await build({
  absWorkingDir: root,
  entryPoints: ['src/bug-report.js'],
  outfile: fileURLToPath(new URL('assets/bug-report.js', output)),
  bundle: true,
  minify: true,
  target: ['es2020'],
});
await writeFile(new URL('report-bug.html', output), await readFile(new URL('../report-bug.html', import.meta.url)));
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
await writeFile(new URL('index.html', output), html.replace('</head>', '  <script src="/assets/monitoring.js"></script>\n</head>'));
console.log(`Static site built; Sentry ${dsn ? 'configured' : 'disabled (no public DSN)'}.`);
