// Smoke test of a running deployment: `pnpm smoke <baseUrl>` (e.g. http://localhost:8080).
// Checks the health endpoint, the WebSocket handshake on /realtime and that the apps answer HTML.
// Needs Node 22+ (global fetch and WebSocket). No credentials are used or printed.

const baseUrl = process.argv[2] ?? process.env.SMOKE_BASE_URL;
if (!baseUrl) {
  console.error('usage: node scripts/smoke.mjs <baseUrl>');
  process.exit(2);
}
const base = new URL(baseUrl);
const failures = [];

async function check(name, run) {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function get(pathname) {
  const response = await fetch(new URL(pathname, base), { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
  return response;
}

async function expectHtml(pathname) {
  const response = await get(pathname);
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('text/html')) throw new Error(`content-type ${type}`);
  if (!(await response.text()).toLowerCase().includes('<!doctype html')) {
    throw new Error('body is not an HTML document');
  }
}

await check('GET /api/health', async () => {
  const body = await (await get('/api/health')).json();
  if (body.status !== 'ok') throw new Error('status is not ok');
});

await check('WebSocket handshake on /realtime', async () => {
  const url = new URL('/realtime', base);
  url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  // Node sends no Origin header, like any client that is not a browser: the server accepts the upgrade
  // and leaves the real barrier to authentication.
  await new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('timeout'));
    }, 10_000);
    socket.addEventListener('open', () => {
      clearTimeout(timer);
      socket.close();
      resolve(undefined);
    });
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('handshake refused'));
    });
  });
});

await check('GET / returns HTML', () => expectHtml('/'));
await check('GET /display returns HTML', () => expectHtml('/display'));

if (failures.length > 0) {
  console.error(`smoke failed: ${String(failures.length)} check(s)`);
  process.exit(1);
}
console.log('smoke passed');
