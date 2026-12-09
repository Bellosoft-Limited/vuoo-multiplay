import { describe, expect, it } from 'vitest';

import {
  BUILT_IN_LEVEL_COUNT,
  CUSTOM_LEVELS,
  DEFAULT_TIME_LIMIT_SECONDS,
  ELEMENTS,
  GRID_H,
  GRID_W,
  MAX_LEVELS,
  START_LEVELS,
  type DeviceKind,
  type Element,
  type MoverKind,
} from '../../contracts.js';
import {
  gemTotals,
  levelSchema,
  moverPathBox,
  tileAt,
  TILES,
  validateLevel,
  type Cell,
  type Level,
  type Mover,
} from '../level.js';
import { builtInLevel } from '../test-support.js';
import {
  BUILT_IN_LEVEL_IDS,
  BUILT_IN_LEVELS,
  levelSetOf,
  levelSetOfRoom,
  type BuiltInLevelId,
} from './index.js';
import airlock from './airlock.json' with { type: 'json' };
import counterweight from './counterweight.json' with { type: 'json' };
import crossing from './crossing.json' with { type: 'json' };
import ferries from './ferries.json' with { type: 'json' };
import firstSteps from './first-steps.json' with { type: 'json' };
import grandFinale from './grand-finale.json' with { type: 'json' };
import holdOn from './hold-on.json' with { type: 'json' };
import relay from './relay.json' with { type: 'json' };
import together from './together.json' with { type: 'json' };
import upAndOver from './up-and-over.json' with { type: 'json' };

const RAW = {
  'first-steps': firstSteps,
  'hold-on': holdOn,
  crossing,
  'up-and-over': upAndOver,
  together,
  airlock,
  counterweight,
  ferries,
  relay,
  'grand-finale': grandFinale,
} as const;

/** Gems per element in a built-in level: a few along the route, never none. */
const GEMS_PER_ELEMENT = { min: 3, max: 6 };

/** Built-in levels with their own time limit; every other one keeps the default. The finale is the longest. */
const OWN_TIME_LIMIT_SECONDS: Partial<Record<BuiltInLevelId, number>> = {
  together: 240,
  ferries: 240,
  'grand-finale': 300,
};

/** The pool tile that kills each element besides acid. */
const DEADLY_POOL: Record<Element, string> = { fire: TILES.water, water: TILES.lava };

/**
 * Cells an element can get to from its spawn by a path of open cells, ignoring physics (no gravity, no jump height,
 * movers ignored): everything but walls, acid and the other element's pool. A cheap check that nothing is walled off.
 */
function openCellsFrom(level: Level, element: Element): Set<string> {
  const open = (x: number, y: number) => {
    const tile = tileAt(level, x, y);
    return (
      tile !== undefined &&
      tile !== TILES.solid &&
      tile !== TILES.acid &&
      tile !== DEADLY_POOL[element]
    );
  };
  const seen = new Set<string>();
  const queue: Cell[] = [level.spawns[element]];
  while (queue.length > 0) {
    const cell = queue.pop();
    if (!cell) break;
    const [x, y] = cell;
    const key = `${String(x)},${String(y)}`;
    if (seen.has(key) || !open(x, y)) continue;
    seen.add(key);
    queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return seen;
}

const key = ([x, y]: Cell) => `${String(x)},${String(y)}`;

/** The kinds of the devices that drive a mover, sorted. */
const driverKinds = (level: Level, mover: Mover) =>
  mover.triggeredBy.map((id) => level.devices.find((device) => device.id === id)?.kind).sort();

/** Where a mover goes when its devices are on: -1 up, 1 down, 0 sideways. */
const heading = (mover: Mover) => Math.sign(mover.to[1] - mover.from[1]);

/** Whether one device of a kind drives two movers of a kind the opposite ways, one up and the other down. */
function drivesBothWays(level: Level, deviceKind: DeviceKind, moverKind: MoverKind): boolean {
  return level.devices.some((device) => {
    if (device.kind !== deviceKind) return false;
    const headings = level.movers
      .filter((mover) => mover.kind === moverKind && mover.triggeredBy.includes(device.id))
      .map(heading)
      .sort();
    return headings.length === 2 && headings[0] === -1 && headings[1] === 1;
  });
}

const EVERY_TILE = new Set(Object.values(TILES));

/** Every cell a piece of the level uses: spawns and doors (with the cell above), gems, devices and mover paths. */
function pieceCells(level: Level): { what: string; cell: Cell }[] {
  const cells: { what: string; cell: Cell }[] = [];
  for (const element of ELEMENTS) {
    for (const [what, [x, y]] of [
      [`${element} spawn`, level.spawns[element]],
      [`${element} door`, level.doors[element]],
    ] as const) {
      cells.push({ what, cell: [x, y] }, { what, cell: [x, y - 1] });
    }
  }
  level.gems.forEach((gem, index) => cells.push({ what: `gem ${String(index)}`, cell: gem.at }));
  for (const device of level.devices) cells.push({ what: device.id, cell: device.at });
  for (const mover of level.movers) {
    const box = moverPathBox(mover);
    for (let y = box.y; y < box.y + box.h; y += 1) {
      for (let x = box.x; x < box.x + box.w; x += 1) cells.push({ what: mover.id, cell: [x, y] });
    }
  }
  return cells;
}

/** The big screen's HUD covers row 0; the join QR Code covers the bottom-right corner during play. */
const HUD_ROW = 0;
const QR_CORNER = { x0: GRID_W - 2, x1: GRID_W - 1, y0: GRID_H - 2, y1: GRID_H - 1 };
const inQrCorner = ([x, y]: Cell) =>
  x >= QR_CORNER.x0 && x <= QR_CORNER.x1 && y >= QR_CORNER.y0 && y <= QR_CORNER.y1;

describe.each(BUILT_IN_LEVELS.map((level) => [level.id, level] as const))(
  'built-in level %s',
  (id, level) => {
    it('passes validateLevel', () => {
      expect(validateLevel(level)).toEqual([]);
    });

    it('passes the schema and every rule straight from its JSON', () => {
      const parsed = levelSchema.safeParse(RAW[id as keyof typeof RAW]);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
      if (parsed.success) expect(validateLevel(parsed.data)).toEqual([]);
    });

    it('has a few gems of each element and the default time limit, or its own', () => {
      const totals = gemTotals(level);
      for (const element of ELEMENTS) {
        expect(totals[element], element).toBeGreaterThanOrEqual(GEMS_PER_ELEMENT.min);
        expect(totals[element], element).toBeLessThanOrEqual(GEMS_PER_ELEMENT.max);
      }
      expect(level.timeLimitSeconds).toBe(
        OWN_TIME_LIMIT_SECONDS[id as BuiltInLevelId] ?? DEFAULT_TIME_LIMIT_SECONDS,
      );
    });

    it("walls off none of an element's gems or its door from its spawn", () => {
      for (const element of ELEMENTS) {
        const reachable = openCellsFrom(level, element);
        for (const gem of level.gems.filter((candidate) => candidate.element === element)) {
          expect(reachable.has(key(gem.at)), `${element} gem at ${key(gem.at)}`).toBe(true);
        }
        expect(reachable.has(key(level.doors[element])), `${element} door`).toBe(true);
      }
    });

    it('puts every device where at least one of the players can get to it', () => {
      const reachable = ELEMENTS.map((element) => openCellsFrom(level, element));
      for (const device of level.devices) {
        expect(
          reachable.some((cells) => cells.has(key(device.at))),
          device.id,
        ).toBe(true);
      }
    });

    it("keeps the big screen's HUD row and QR Code corner clear", () => {
      expect(level.tiles[HUD_ROW]).toBe(TILES.solid.repeat(GRID_W));
      for (let y = QR_CORNER.y0; y <= QR_CORNER.y1; y += 1) {
        for (let x = QR_CORNER.x0; x <= QR_CORNER.x1; x += 1) {
          expect([TILES.solid, TILES.empty], `tile at ${key([x, y])}`).toContain(
            tileAt(level, x, y),
          );
        }
      }
      for (const { what, cell } of pieceCells(level)) {
        expect(cell[1] === HUD_ROW || inQrCorner(cell), `${what} at ${key(cell)}`).toBe(false);
      }
    });
  },
);

describe('built-in levels', () => {
  it('are in play order', () => {
    expect(BUILT_IN_LEVELS.map((level) => level.id)).toEqual([...BUILT_IN_LEVEL_IDS]);
  });

  it('teach what GDD §6 says: no devices first, then levers, buttons and movers', () => {
    const [first, ...rest] = BUILT_IN_LEVELS;
    expect(first?.devices).toEqual([]);
    expect(first?.movers).toEqual([]);
    for (const level of rest) {
      const kinds = new Set(level.devices.map((device) => device.kind));
      expect(kinds, level.id).toEqual(new Set(['lever', 'button']));
      expect(level.movers.length, level.id).toBeGreaterThan(0);
    }
  });

  it('bring in lava and water first and acid only in the third level', () => {
    const pools = (index: number) => new Set(builtInLevel(index).tiles.join('').match(/[LWA]/g));
    expect(pools(0)).toEqual(new Set(['L', 'W']));
    expect(pools(1).has('A')).toBe(false);
    expect(pools(2)).toEqual(new Set(['L', 'W', 'A']));
  });

  it('first-steps: every pool is narrow enough for the other element to jump', () => {
    for (const row of builtInLevel(0).tiles) {
      for (const run of row.match(/[LW]+/g) ?? []) expect(run.length).toBeLessThanOrEqual(2);
    }
  });

  it('hold-on: a hold button drives a gate and a lever drives a platform', () => {
    const level = builtInLevel(1);
    const kindOf = (id: string) => level.devices.find((device) => device.id === id)?.kind;
    const driven = (moverKind: string, deviceKind: string) =>
      level.movers.some(
        (mover) =>
          mover.kind === moverKind && mover.triggeredBy.some((id) => kindOf(id) === deviceKind),
      );
    expect(driven('gate', 'button')).toBe(true);
    expect(driven('platform', 'lever')).toBe(true);
  });

  it('crossing: two hold buttons share one platform, a lever drives a gate, and every piece appears', () => {
    const level = builtInLevel(2);
    const kindOf = (id: string) => level.devices.find((device) => device.id === id)?.kind;
    const ferry = level.movers.find(
      (mover) =>
        mover.kind === 'platform' &&
        mover.triggeredBy.filter((id) => kindOf(id) === 'button').length === 2,
    );
    expect(ferry).toBeDefined();
    expect(
      level.movers.some(
        (mover) => mover.kind === 'gate' && mover.triggeredBy.some((id) => kindOf(id) === 'lever'),
      ),
    ).toBe(true);
    expect(new Set(level.tiles.join(''))).toEqual(EVERY_TILE);
  });

  it('up-and-over: each lever opens the gate to the partner’s half, and a hold button the top gate', () => {
    const level = builtInLevel(3);
    const deviceOf = (id: string) => level.devices.find((device) => device.id === id);
    const gates = level.movers.filter((mover) => mover.kind === 'gate');
    expect(gates).toHaveLength(3);
    const drivers = gates.map((gate) => gate.triggeredBy.map((id) => deviceOf(id)?.kind));
    expect(drivers).toEqual(expect.arrayContaining([['lever'], ['lever'], ['button']]));
  });

  it('together: every tile, a ferry and a lift each driven from both ends, and a lever on the gate to both doors', () => {
    const level = builtInLevel(4);
    const kindOf = (id: string) => level.devices.find((device) => device.id === id)?.kind;
    const platforms = level.movers.filter((mover) => mover.kind === 'platform');
    const drivers = platforms.map((mover) => mover.triggeredBy.map(kindOf).sort());
    expect(drivers).toEqual(
      expect.arrayContaining([
        ['button', 'lever'],
        ['lever', 'lever'],
      ]),
    );
    expect(
      level.movers.some(
        (mover) => mover.kind === 'gate' && mover.triggeredBy.every((id) => kindOf(id) === 'lever'),
      ),
    ).toBe(true);
    expect(new Set(level.tiles.join(''))).toEqual(EVERY_TILE);
    expect(level.doors.fire[1]).toBe(level.doors.water[1]);
  });

  it('airlock: one hold button opens one gate and closes the other, a lever drives a lift and a button a bridge', () => {
    const level = builtInLevel(5);
    expect(drivesBothWays(level, 'button', 'gate')).toBe(true);
    const platforms = level.movers.filter((mover) => mover.kind === 'platform');
    expect(platforms.map((mover) => driverKinds(level, mover))).toEqual(
      expect.arrayContaining([['lever'], ['button']]),
    );
  });

  it('counterweight: one lever sends two lifts the opposite ways, and a hold button keeps them there', () => {
    const level = builtInLevel(6);
    expect(drivesBothWays(level, 'lever', 'platform')).toBe(true);
    const lifts = level.movers.filter((mover) => mover.kind === 'platform');
    expect(lifts).toHaveLength(2);
    for (const lift of lifts) expect(driverKinds(level, lift)).toEqual(['button', 'lever']);
  });

  it('ferries: two ferries each called from both ends, and a lid a button holds and a lever keeps down', () => {
    const level = builtInLevel(7);
    const ferriesOf = level.movers.filter(
      (mover) => mover.kind === 'platform' && heading(mover) === 0,
    );
    expect(ferriesOf).toHaveLength(2);
    for (const ferry of ferriesOf) expect(ferry.triggeredBy, ferry.id).toHaveLength(2);
    const lid = level.movers.find((mover) => mover.kind === 'platform' && heading(mover) === 1);
    expect(lid && driverKinds(level, lid)).toEqual(['button', 'lever']);
  });

  it("relay: the players start apart, each held lid is the partner's, and a button and a lever share the last gate", () => {
    const level = builtInLevel(8);
    expect(level.spawns.fire[1]).not.toBe(level.spawns.water[1]);
    const lids = level.movers.filter((mover) => mover.kind === 'platform');
    expect(lids).toHaveLength(2);
    for (const lid of lids) expect(driverKinds(level, lid), lid.id).toEqual(['button']);
    expect(
      level.movers.some(
        (mover) =>
          mover.kind === 'gate' && driverKinds(level, mover).join() === ['button', 'lever'].join(),
      ),
    ).toBe(true);
  });

  it('grand-finale: every tile, and a ferry, an airlock, a counterweight and a vault in one level', () => {
    const level = builtInLevel(9);
    expect(new Set(level.tiles.join(''))).toEqual(EVERY_TILE);
    expect(level.movers.some((mover) => mover.kind === 'platform' && heading(mover) === 0)).toBe(
      true,
    );
    expect(drivesBothWays(level, 'button', 'gate')).toBe(true);
    expect(drivesBothWays(level, 'lever', 'platform')).toBe(true);
    expect(
      level.movers.some(
        (mover) =>
          mover.kind === 'gate' && driverKinds(level, mover).join() === ['button', 'lever'].join(),
      ),
    ).toBe(true);
    expect(level.timeLimitSeconds).toBeGreaterThan(
      Math.max(...BUILT_IN_LEVELS.slice(0, 9).map((other) => other.timeLimitSeconds ?? 0)),
    );
  });

  it('are shared read-only by every room', () => {
    const level = builtInLevel(0);
    expect(Object.isFrozen(BUILT_IN_LEVELS)).toBe(true);
    expect(Object.isFrozen(level.tiles)).toBe(true);
    expect(Object.isFrozen(level.spawns.fire)).toBe(true);
    expect(() => {
      level.tiles.push('#');
    }).toThrow(TypeError);
  });
});

describe("a room's levels", () => {
  const mine = [{ ...structuredClone(builtInLevel(2)), name: 'Mine' }];

  it('are as many built-in levels as the configuration counts on', () => {
    expect(BUILT_IN_LEVELS).toHaveLength(BUILT_IN_LEVEL_COUNT);
    expect(START_LEVELS).toHaveLength(BUILT_IN_LEVEL_COUNT + CUSTOM_LEVELS.max);
    expect(START_LEVELS).toHaveLength(MAX_LEVELS);
  });

  it('are the built-in levels, then the custom ones', () => {
    expect(levelSetOf({})).toBe(BUILT_IN_LEVELS);
    expect(levelSetOf({ customLevels: [] })).toBe(BUILT_IN_LEVELS);
    expect(levelSetOf({ customLevels: mine })).toEqual([...BUILT_IN_LEVELS, ...mine]);
  });

  it("are what a screen reads from the room's configuration, or the built-in levels when that does not parse", () => {
    expect(levelSetOfRoom({ customLevels: mine })).toEqual([...BUILT_IN_LEVELS, ...mine]);
    expect(levelSetOfRoom({})).toBe(BUILT_IN_LEVELS);
    expect(levelSetOfRoom(undefined)).toBe(BUILT_IN_LEVELS);
    expect(levelSetOfRoom({ levelSet: 'custom' })).toBe(BUILT_IN_LEVELS);
  });
});
