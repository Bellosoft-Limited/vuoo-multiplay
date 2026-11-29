# Load testing

How to run and record capacity tests: participants per room, concurrent rooms, mass join and reconnection, and
per-game command mixes.

References: [testing.md](../testing.md) §7 (scenarios, metrics, results log). The tool is our own Node.js script
that opens N `ws` clients with `@vuoo/realtime-client` (ADR-0015); do not introduce another tool without an ADR.

## Preparation

1. Environment: a dedicated machine or staging, **never** production in use. Note CPU, memory, Node.js version
   and the commit under test.
2. Create rooms and credentials through the real API flow, never by inserting into the database.
3. Confirm `/metrics` and logs are being collected.

## Scenarios

| ID | Participants/room | Rooms | Focus |
|---|---|---|---|
| QA-C01 | 30 | 1 | Baseline (TypeShot) |
| QA-C02 | 50 | 1 | Intermediate |
| QA-C03 | 100 | 1 | Exploratory limit |
| QA-C04 | see testing.md | see testing.md | Concurrent rooms |
| QA-C05 | 30 | 1 | Simultaneous join |
| QA-C06 | 30 | 1 | Mass drop and reconnection |
| QA-C07 | 80 | 1 | Game mix: each listed game at its `players.max` and command rate |

Each simulated client authenticates, waits for the snapshot, sends the game's commands at the defined rate and
measures the time until the matching event reaches a Display client.

## Measure

- Command → Display latency: p50, p95, p99, measured on one process clock (never across machines).
- Messages received, rejected and distributed; errors by code.
- Server CPU and memory over time.
- Disconnections and successful reconnections.
- **Messages delivered to the wrong room: must be 0.** Each client checks the `roomSessionId` of everything it
  receives.

## Record

Add one row per run to the results table in [testing.md](../testing.md) §7.4 (date, scenario, version,
infrastructure, p95, CPU/memory, errors, result, notes) and compare with the thresholds in §7.3.

Never declare capacity without a recorded run. A failed run is recorded too, with the observed bottleneck.
