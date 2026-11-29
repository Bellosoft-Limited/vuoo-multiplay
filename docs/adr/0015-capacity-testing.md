# 0015 — Capacity testing with our own script

Status: Accepted
Date: 2026-11-29

## Context

Supported capacity is declared only from measurements, never in advance. The targets are 30, 50 and 100
simultaneous participants per room, with several rooms at once, measuring latency, update rate, CPU, memory,
connection stability, mass join and leave, reconnection and isolation between rooms.

## Decision

- Capacity tests use a Node script in `apps/server/scripts/`, built on `realtime-probe.ts`, which already speaks
  the protocol with `ws`. It opens N simulated participants per room across M rooms, joins through the real HTTP
  endpoint, authenticates, sends each game's command mix (its conformance examples) at a configured rate, and
  reports p50/p95/p99 command latency, errors, and server CPU and memory.
- The script reuses the `@vuoo/contracts` schemas, so simulated clients cannot drift from the protocol.
- The conformance suite already checks 30 simultaneous participants per game through the Runtime, without network
  ([0007](0007-experience-runtime-in-process.md)).
- Results and thresholds are recorded in `docs/testing.md`. Loopback measurements do not replace real-network tests
  with phones before an event.

## Alternatives considered

- **k6 or Artillery** — their own script language and runtime, and a protocol client to maintain twice.

## Consequences

- No new dependency.
- Revisit an external tool only if one Node process cannot generate the load (above a few thousand connections).
