// Preliminary measurement of the Realtime Core. Starts the server in-process and simulates `ws` clients.
// Uso: node scripts/realtime-probe.ts
// Limitation: clients and server share the same process and the same machine (loopback); the numbers servem
// are for comparing versions and finding bottlenecks, not for declaring capacity on an event network (docs/testing.md §7 e §8).
import { performance } from 'node:perf_hooks';

import { rawToString } from '../src/realtime/gateway.js';
import {
  controller,
  display,
  roomSession,
  startTestServer,
  type TestServer,
} from '../src/realtime/test-support.js';

interface ScenarioResult {
  scenario: string;
  clients: number;
  authP50: number;
  authP95: number;
  fanoutP50: number;
  fanoutP95: number;
  snapshotRttP50: number;
  snapshotRttP95: number;
  errors: number;
  cpuMs: number;
  rssMb: number;
}

const SNAPSHOT_REQUESTS_PER_CLIENT = 10;

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round((sorted[index] ?? 0) * 10) / 10;
}

async function runRoom(server: TestServer, participants: number) {
  const room = roomSession();
  const viewer = await server.join(display(room));
  const auth: number[] = [];
  const fanout: number[] = [];
  const rtt: number[] = [];
  let errors = 0;

  const joinedAt = new Map<string, number>();
  viewer.socket.on('message', (data) => {
    const message = JSON.parse(rawToString(data)) as {
      type: string;
      payload: { participant?: { nickname: string } };
    };
    if (message.type === 'room.participant.joined' && message.payload.participant) {
      joinedAt.set(message.payload.participant.nickname, performance.now());
    }
  });

  const clients = await Promise.all(
    Array.from({ length: participants }, async (_, i) => {
      const nickname = `p${i}`;
      const credential = server.credentials.issue(controller(room, nickname));
      const client = await server.open();
      const start = performance.now();
      client.send('connection.authenticate', { credential });
      await client.next('connection.accepted');
      auth.push(performance.now() - start);
      await client.next('room.snapshot');
      return { client, nickname, start };
    }),
  );

  await viewer.next(
    'room.participant.joined',
    (m) => m.payload.participant.nickname === `p${participants - 1}`,
    10_000,
  );
  for (const { nickname, start } of clients) {
    const at = joinedAt.get(nickname);
    if (at !== undefined) fanout.push(at - start);
  }

  await Promise.all(
    clients.map(async ({ client }) => {
      for (let i = 0; i < SNAPSHOT_REQUESTS_PER_CLIENT; i += 1) {
        const start = performance.now();
        client.send('room.snapshot.request', {});
        await client.next('room.snapshot', () => true, 10_000);
        rtt.push(performance.now() - start);
      }
    }),
  );

  for (const { client } of clients)
    errors += client.received.filter((m) => m.type === 'protocol.error').length;
  return { auth, fanout, rtt, errors };
}

async function scenario(
  name: string,
  rooms: number,
  participantsPerRoom: number,
): Promise<ScenarioResult> {
  const server = await startTestServer({ rateLimitBurst: 50 });
  const cpuBefore = process.cpuUsage();
  try {
    const results = await Promise.all(
      Array.from({ length: rooms }, () => runRoom(server, participantsPerRoom)),
    );
    const cpu = process.cpuUsage(cpuBefore);
    const all = (key: 'auth' | 'fanout' | 'rtt') => results.flatMap((result) => result[key]);
    return {
      scenario: name,
      clients: rooms * (participantsPerRoom + 1),
      authP50: percentile(all('auth'), 50),
      authP95: percentile(all('auth'), 95),
      fanoutP50: percentile(all('fanout'), 50),
      fanoutP95: percentile(all('fanout'), 95),
      snapshotRttP50: percentile(all('rtt'), 50),
      snapshotRttP95: percentile(all('rtt'), 95),
      errors: results.reduce((sum, result) => sum + result.errors, 0),
      cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      rssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    };
  } finally {
    await server.stop();
  }
}

const results = [
  await scenario('1 room × 30', 1, 30),
  await scenario('1 room × 50', 1, 50),
  await scenario('1 room × 100', 1, 100),
  await scenario('5 rooms × 30', 5, 30),
];
console.table(results);
console.log(`Node ${process.version}, ${process.platform}/${process.arch}. Latencies in ms.`);
