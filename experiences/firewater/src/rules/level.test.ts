import { describe, expect, it } from 'vitest';

import {
  gemTotals,
  GRID_H,
  isBorderCell,
  LEVEL_ISSUE_CODES,
  GRID_W,
  levelSchema,
  levelTimeLimitMs,
  moverPathBox,
  openBorderCells,
  poolAt,
  tileAt,
  validateLevel,
  type Level,
  type LevelIssue,
} from './level.js';

/**
 * A small valid level: floor on row 16 with a lava pool at columns 10–11, a one-way platform on row 12, a lever and a
 * button, and a lift between rows 15 and 10 at columns 17–18.
 */
function baseLevel(): Level {
  const rows: string[][] = Array.from({ length: GRID_H }, (_, y) =>
    Array.from({ length: GRID_W }, (_, x) =>
      y === 0 || y >= 16 || x === 0 || x === GRID_W - 1 ? '#' : '.',
    ),
  );
  const put = (x: number, y: number, tile: string) => {
    const row = rows[y];
    if (row) row[x] = tile;
  };
  put(10, 16, 'L');
  put(11, 16, 'L');
  for (let x = 20; x <= 23; x += 1) put(x, 12, '-');
  return {
    id: 'test-level',
    tiles: rows.map((row) => row.join('')),
    spawns: { fire: [2, 15], water: [4, 15] },
    doors: { fire: [27, 15], water: [29, 15] },
    gems: [
      { element: 'fire', at: [6, 14] },
      { element: 'water', at: [8, 14] },
    ],
    devices: [
      { id: 'lever1', kind: 'lever', at: [12, 15] },
      { id: 'button1', kind: 'button', at: [14, 15] },
    ],
    movers: [
      {
        id: 'lift1',
        kind: 'platform',
        size: [2, 1],
        from: [17, 15],
        to: [17, 10],
        speed: 2,
        triggeredBy: ['lever1', 'button1'],
      },
    ],
    timeLimitSeconds: 120,
  };
}

function withTile(level: Level, x: number, y: number, tile: string): Level {
  const tiles = level.tiles.map((row, rowY) =>
    rowY === y ? `${row.slice(0, x)}${tile}${row.slice(x + 1)}` : row,
  );
  return { ...level, tiles };
}

const issueAt = (path: LevelIssue['path']): unknown => expect.objectContaining({ path });

describe('validateLevel', () => {
  it('gives each issue a code and the numbers the level editor needs to say it in any language', () => {
    let level = withTile(baseLevel(), 2, 16, 'L');
    level = {
      ...level,
      movers: level.movers.map((mover) => ({ ...mover, speed: 9, triggeredBy: ['nothing'] })),
    };
    const issues = validateLevel(level);
    expect(issues).toContainEqual(
      expect.objectContaining({ path: ['spawns', 'fire'], code: 'STANDS_IN_POOL', params: {} }),
    );
    expect(issues).toContainEqual(
      expect.objectContaining({
        path: ['movers', 0, 'speed'],
        code: 'MOVER_SPEED',
        params: { min: 0.5, max: 8 },
      }),
    );
    expect(issues).toContainEqual(
      expect.objectContaining({
        path: ['movers', 0, 'triggeredBy', 0],
        code: 'MOVER_TRIGGER',
        params: { device: 'nothing' },
      }),
    );
    for (const issue of issues) expect(LEVEL_ISSUE_CODES).toContain(issue.code);
  });

  it('accepts a valid level', () => {
    expect(validateLevel(baseLevel())).toEqual([]);
    expect(levelSchema.parse(baseLevel())).toEqual(baseLevel());
  });

  describe('grid: exactly 18 rows of 32 characters, all from the legend', () => {
    it('refuses a missing row', () => {
      const level = { ...baseLevel(), tiles: baseLevel().tiles.slice(1) };
      expect(validateLevel(level)).toContainEqual(issueAt(['tiles']));
    });

    it('refuses an extra row', () => {
      const tiles = baseLevel().tiles;
      const level = { ...baseLevel(), tiles: [...tiles, tiles[0] ?? ''] };
      expect(validateLevel(level)).toContainEqual(issueAt(['tiles']));
    });

    it('refuses a short or long row', () => {
      const tiles = [...baseLevel().tiles];
      tiles[3] = tiles[3]?.slice(1) ?? '';
      tiles[4] = `${tiles[4] ?? ''}.`;
      const issues = validateLevel({ ...baseLevel(), tiles });
      expect(issues).toContainEqual(issueAt(['tiles', 3]));
      expect(issues).toContainEqual(issueAt(['tiles', 4]));
    });

    it('refuses a character outside the legend', () => {
      const issues = validateLevel(withTile(baseLevel(), 5, 5, 'X'));
      expect(issues).toEqual([
        {
          path: ['tiles', 5],
          code: 'UNKNOWN_TILE',
          params: { row: 5, column: 5, tile: 'X' },
          message: 'row 5, column 5: "X" is not a tile of the legend',
        },
      ]);
    });

    it('accepts every tile of the legend', () => {
      let level = baseLevel();
      for (const [x, tile] of [
        [3, 'W'],
        [5, 'A'],
        [7, '-'],
      ] as const) {
        level = withTile(level, x, 10, tile);
      }
      expect(validateLevel(level)).toEqual([]);
    });
  });

  describe('border: wall all round', () => {
    it('refuses a gap in any side of the border, a pool or a one-way platform as much as an empty tile', () => {
      for (const [x, y, tile] of [
        [5, 0, '.'],
        [0, 7, '-'],
        [GRID_W - 1, 9, 'A'],
        [12, GRID_H - 1, 'L'],
      ] as const) {
        expect(validateLevel(withTile(baseLevel(), x, y, tile))).toEqual([
          {
            path: ['tiles'],
            code: 'OPEN_BORDER',
            params: {},
            message: `the border must be wall all round; [${String(x)}, ${String(y)}] is not`,
          },
        ]);
      }
    });

    it('says it once for the whole border, naming the first gap', () => {
      const level = withTile(withTile(baseLevel(), GRID_W - 1, 3, '.'), 8, 0, '.');
      const issues = validateLevel(level).filter((issue) => issue.code === 'OPEN_BORDER');
      expect(issues).toHaveLength(1);
      expect(issues[0]?.message).toContain('[8, 0]');
    });
  });

  describe('spawns and doors: one per element, on an empty cell, room above, ground below', () => {
    it('refuses a level without a spawn or a door of an element (schema)', () => {
      const missing = levelSchema.safeParse({ ...baseLevel(), spawns: { fire: [2, 15] } });
      expect(missing.success).toBe(false);
      expect(missing.error?.issues).toContainEqual(issueAt(['spawns', 'water']));
      expect(levelSchema.safeParse({ ...baseLevel(), doors: { water: [29, 15] } }).success).toBe(
        false,
      );
    });

    it('refuses a second spawn or door of an element (schema)', () => {
      const spawns = { ...baseLevel().spawns, fire2: [6, 15] };
      expect(levelSchema.safeParse({ ...baseLevel(), spawns }).success).toBe(false);
      const doors = { fire: [[27, 15]], water: [29, 15] };
      expect(levelSchema.safeParse({ ...baseLevel(), doors }).success).toBe(false);
    });

    it('refuses a spawn inside a solid tile', () => {
      const level = {
        ...baseLevel(),
        spawns: { fire: [2, 16], water: [4, 15] } satisfies Level['spawns'],
      };
      expect(validateLevel(level)).toContainEqual(
        expect.objectContaining({
          path: ['spawns', 'fire'],
          message: 'fire spawn at [2, 16] is not on an empty cell',
        }),
      );
    });

    it('refuses a door in a pool', () => {
      const level = {
        ...baseLevel(),
        doors: { fire: [10, 16], water: [29, 15] } satisfies Level['doors'],
      };
      expect(validateLevel(level)).toContainEqual(
        expect.objectContaining({
          path: ['doors', 'fire'],
          message: 'fire door at [10, 16] is in a pool',
        }),
      );
    });

    it('refuses a spawn standing in a pool', () => {
      const level = {
        ...baseLevel(),
        spawns: { fire: [10, 15], water: [4, 15] } satisfies Level['spawns'],
      };
      expect(validateLevel(level)).toContainEqual(
        expect.objectContaining({
          path: ['spawns', 'fire'],
          message: 'fire spawn at [10, 15] stands in a pool',
        }),
      );
    });

    it('refuses a door without an empty cell above', () => {
      const level = withTile(baseLevel(), 29, 14, '#');
      expect(validateLevel(level)).toContainEqual(
        expect.objectContaining({
          path: ['doors', 'water'],
          message: 'water door at [29, 15] needs an empty cell above',
        }),
      );
    });

    it('refuses a spawn on the top row: the grid edge above is not an empty cell', () => {
      const level = withTile(
        withTile({ ...baseLevel(), spawns: { fire: [2, 0], water: [4, 15] } }, 2, 0, '.'),
        2,
        1,
        '#',
      );
      expect(validateLevel(level)).toContainEqual(
        expect.objectContaining({
          path: ['spawns', 'fire'],
          message: 'fire spawn at [2, 0] needs an empty cell above',
        }),
      );
    });

    it('refuses a spawn or door with nothing to stand on', () => {
      const level = {
        ...baseLevel(),
        spawns: { fire: [2, 8], water: [4, 15] } satisfies Level['spawns'],
        doors: { fire: [27, 15], water: [29, 9] } satisfies Level['doors'],
      };
      const issues = validateLevel(level);
      expect(issues).toContainEqual(
        expect.objectContaining({
          path: ['spawns', 'fire'],
          message: 'fire spawn at [2, 8] needs solid or one-way ground below',
        }),
      );
      expect(issues).toContainEqual(issueAt(['doors', 'water']));
    });

    it('accepts one-way ground, and the bottom grid edge as ground', () => {
      const onPlatform = {
        ...baseLevel(),
        doors: { fire: [21, 11], water: [29, 15] } satisfies Level['doors'],
      };
      expect(validateLevel(onPlatform)).toEqual([]);
      // Only the border is broken: the spawn in the bottom row has the edge of the grid below it.
      let bottom = withTile(withTile(baseLevel(), 2, 17, '.'), 2, 16, '.');
      bottom = { ...bottom, spawns: { fire: [2, 17], water: [4, 15] } };
      expect(validateLevel(bottom).map((issue) => issue.code)).toEqual(['OPEN_BORDER']);
    });

    it('refuses a spawn or door outside the grid', () => {
      const level = {
        ...baseLevel(),
        spawns: { fire: [40, 15], water: [4, 15] } satisfies Level['spawns'],
      };
      expect(validateLevel(level)).toContainEqual(
        expect.objectContaining({
          path: ['spawns', 'fire'],
          message: 'fire spawn at [40, 15] is outside the grid',
        }),
      );
    });

    it("refuses a spawn or door on a mover's path", () => {
      const level = {
        ...baseLevel(),
        spawns: { fire: [2, 15], water: [18, 15] } satisfies Level['spawns'],
        doors: { fire: [17, 15], water: [29, 15] } satisfies Level['doors'],
      };
      const issues = validateLevel(level);
      expect(issues).toContainEqual(
        expect.objectContaining({
          path: ['spawns', 'water'],
          message: 'water spawn at [18, 15] is on the path of mover "lift1"',
        }),
      );
      expect(issues).toContainEqual(
        expect.objectContaining({
          path: ['doors', 'fire'],
          message: 'fire door at [17, 15] is on the path of mover "lift1"',
        }),
      );
      // That is the issue for a start or a door on a platform; they do not overlap it as well.
      expect(issues.map((issue) => issue.code)).not.toContain('OVERLAP');
    });
  });

  describe('pieces: one per tile', () => {
    it('names the earlier piece when two share a tile', () => {
      const base = baseLevel();
      const level: Level = {
        ...base,
        doors: { fire: [2, 15], water: [29, 15] },
        gems: [
          { element: 'fire', at: [6, 14] },
          { element: 'water', at: [12, 15] },
        ],
        devices: [
          { id: 'lever1', kind: 'lever', at: [12, 15] },
          { id: 'button1', kind: 'button', at: [18, 15] },
        ],
      };
      expect(validateLevel(level).filter((issue) => issue.code === 'OVERLAP')).toEqual([
        {
          path: ['doors', 'fire'],
          code: 'OVERLAP',
          params: { field: 'spawns', key: 'fire' },
          message: 'fire door overlaps fire spawn',
        },
        {
          path: ['devices', 0, 'at'],
          code: 'OVERLAP',
          params: { field: 'gems', key: 1 },
          message: 'device "lever1" overlaps gem 1',
        },
        {
          path: ['movers', 0],
          code: 'OVERLAP',
          params: { field: 'devices', key: 1 },
          message: 'mover "lift1" overlaps device "button1"',
        },
      ]);
    });

    it('counts the tile above a door, and a platform only where it starts', () => {
      const base = baseLevel();
      const overDoor: Level = { ...base, gems: [{ element: 'fire', at: [27, 14] }] };
      expect(validateLevel(overDoor)).toContainEqual(
        expect.objectContaining({ path: ['gems', 0, 'at'], code: 'OVERLAP' }),
      );
      const onTheWay: Level = { ...base, gems: [{ element: 'fire', at: [17, 12] }] };
      expect(validateLevel(onTheWay)).toEqual([]);
    });
  });

  describe('gems: 0–20 per element, each on an empty cell', () => {
    /** Fire's gems from row 2, Water's from row 5: no two on the same cell. */
    const gemsAt = (count: number, element: 'fire' | 'water') =>
      Array.from({ length: count }, (_, i) => ({
        element,
        at: [1 + (i % 28), (element === 'fire' ? 2 : 5) + Math.floor(i / 28)] as [number, number],
      }));

    it('accepts no gems and 20 per element', () => {
      expect(validateLevel({ ...baseLevel(), gems: [] })).toEqual([]);
      const gems = [...gemsAt(20, 'fire'), ...gemsAt(20, 'water')];
      expect(validateLevel({ ...baseLevel(), gems })).toEqual([]);
    });

    it('refuses more than 20 gems of an element', () => {
      const issues = validateLevel({ ...baseLevel(), gems: gemsAt(21, 'water') });
      expect(issues).toEqual([
        {
          path: ['gems'],
          code: 'TOO_MANY_GEMS',
          params: { element: 'water', count: 21, max: 20 },
          message: '21 water gems; at most 20 per element',
        },
      ]);
    });

    it('refuses a gem off an empty cell', () => {
      const level = {
        ...baseLevel(),
        gems: [{ element: 'fire' as const, at: [6, 16] as [number, number] }],
      };
      expect(validateLevel(level)).toContainEqual(
        expect.objectContaining({
          path: ['gems', 0, 'at'],
          message: 'gem 0 at [6, 16] is not on an empty cell',
        }),
      );
    });
  });

  describe('devices and movers: counts, ids and triggers', () => {
    it('refuses more than 10 devices or 10 movers', () => {
      const devices = Array.from({ length: 11 }, (_, i) => ({
        id: `d${String(i)}`,
        kind: 'button' as const,
        at: [5 + i, 15] as [number, number],
      }));
      const movers = Array.from({ length: 11 }, (_, i) => ({
        id: `m${String(i)}`,
        kind: 'gate' as const,
        size: [1, 1] as [number, number],
        from: [1 + i, 3] as [number, number],
        to: [1 + i, 4] as [number, number],
        speed: 1,
        triggeredBy: ['d0'],
      }));
      const issues = validateLevel({ ...baseLevel(), devices, movers });
      expect(issues).toContainEqual(
        expect.objectContaining({ path: ['devices'], message: '11 devices; at most 10' }),
      );
      expect(issues).toContainEqual(
        expect.objectContaining({ path: ['movers'], message: '11 movers; at most 10' }),
      );
    });

    it('refuses an id used twice, across devices and movers', () => {
      const base = baseLevel();
      const devices = [
        ...base.devices,
        { id: 'lever1', kind: 'lever' as const, at: [6, 15] as [number, number] },
      ];
      const movers = base.movers.map((mover) => ({ ...mover, id: 'button1' }));
      const issues = validateLevel({ ...base, devices, movers });
      expect(issues).toContainEqual(
        expect.objectContaining({
          path: ['devices', 2, 'id'],
          message: 'id "lever1" is used more than once',
        }),
      );
      expect(issues).toContainEqual(issueAt(['movers', 0, 'id']));
    });

    it('refuses a trigger that names no device', () => {
      const base = baseLevel();
      const movers = base.movers.map((mover) => ({ ...mover, triggeredBy: ['lever1', 'lift1'] }));
      expect(validateLevel({ ...base, movers })).toEqual([
        {
          path: ['movers', 0, 'triggeredBy', 1],
          code: 'MOVER_TRIGGER',
          params: { device: 'lift1' },
          message: 'mover "lift1" is triggered by "lift1", which is not a device',
        },
      ]);
    });

    it('refuses a device off an empty cell or without ground below', () => {
      const base = baseLevel();
      const devices = [
        { id: 'lever1', kind: 'lever' as const, at: [12, 16] as [number, number] },
        { id: 'button1', kind: 'button' as const, at: [14, 9] as [number, number] },
      ];
      const issues = validateLevel({ ...base, devices });
      expect(issues).toContainEqual(
        expect.objectContaining({
          path: ['devices', 0, 'at'],
          message: 'device "lever1" at [12, 16] is not on an empty cell',
        }),
      );
      expect(issues).toContainEqual(
        expect.objectContaining({
          path: ['devices', 1, 'at'],
          message: 'device "button1" at [14, 9] needs solid or one-way ground below',
        }),
      );
    });

    it('accepts a device on one-way ground', () => {
      const devices: Level['devices'] = [
        { id: 'lever1', kind: 'lever', at: [12, 15] },
        { id: 'button1', kind: 'button', at: [22, 11] },
      ];
      expect(validateLevel({ ...baseLevel(), devices })).toEqual([]);
    });
  });

  describe('movers: size, a straight path inside the grid, speed', () => {
    const withMover = (change: Partial<Level['movers'][number]>): Level => {
      const base = baseLevel();
      return { ...base, movers: base.movers.map((mover) => ({ ...mover, ...change })) };
    };

    it('refuses a side under 1 or over 8 tiles', () => {
      expect(validateLevel(withMover({ size: [0, 1] }))).toContainEqual(
        issueAt(['movers', 0, 'size']),
      );
      expect(validateLevel(withMover({ size: [2, 9] }))).toContainEqual(
        issueAt(['movers', 0, 'size']),
      );
      expect(validateLevel(withMover({ size: [8, 1], from: [3, 5], to: [3, 3] }))).toEqual([]);
    });

    it('refuses a path that is neither one row nor one column', () => {
      expect(validateLevel(withMover({ to: [20, 10] }))).toContainEqual(
        expect.objectContaining({
          path: ['movers', 0, 'to'],
          message:
            'mover "lift1" must move along one row or one column (from [17, 15] to [20, 10])',
        }),
      );
      expect(validateLevel(withMover({ from: [17, 10], to: [17, 10] }))).toEqual([]);
    });

    it('refuses a box that leaves the grid along its path', () => {
      expect(validateLevel(withMover({ from: [31, 10], to: [25, 10] }))).toContainEqual(
        issueAt(['movers', 0, 'from']),
      );
      expect(validateLevel(withMover({ size: [2, 3], to: [17, 16] }))).toContainEqual(
        issueAt(['movers', 0, 'to']),
      );
    });

    it('refuses a speed outside 0.5–8 tiles/s', () => {
      expect(validateLevel(withMover({ speed: 0.4 }))).toContainEqual(
        issueAt(['movers', 0, 'speed']),
      );
      expect(validateLevel(withMover({ speed: 8.5 }))).toContainEqual(
        issueAt(['movers', 0, 'speed']),
      );
      expect(validateLevel(withMover({ speed: 0.5 }))).toEqual([]);
      expect(validateLevel(withMover({ speed: 8 }))).toEqual([]);
    });
  });

  describe('time limit: 60–600 s when present', () => {
    it('accepts no limit and both ends of the range', () => {
      const noLimit = baseLevel();
      delete noLimit.timeLimitSeconds;
      expect(validateLevel(noLimit)).toEqual([]);
      expect(validateLevel({ ...baseLevel(), timeLimitSeconds: 60 })).toEqual([]);
      expect(validateLevel({ ...baseLevel(), timeLimitSeconds: 600 })).toEqual([]);
    });

    it('refuses a limit outside the range', () => {
      for (const timeLimitSeconds of [59, 601]) {
        expect(validateLevel({ ...baseLevel(), timeLimitSeconds })).toEqual([
          expect.objectContaining({
            path: ['timeLimitSeconds'],
            message: 'time limit must be 60 to 600 seconds',
          }),
        ]);
      }
    });
  });
});

describe('levelSchema', () => {
  it('refuses unknown keys and wrong types before the rules', () => {
    const refused = (raw: unknown) => !levelSchema.safeParse(raw).success;
    expect(refused({ ...baseLevel(), name: 'Level one' })).toBe(true);
    expect(refused({ ...baseLevel(), gems: [{ element: 'earth', at: [6, 14] }] })).toBe(true);
    expect(refused({ ...baseLevel(), id: 'Has Spaces' })).toBe(true);
    expect(refused(null)).toBe(true);
  });

  it('leaves the ranges to validateLevel, which reports them in words', () => {
    const level = levelSchema.parse({ ...baseLevel(), timeLimitSeconds: 30 });
    expect(validateLevel(level)).toEqual([
      {
        path: ['timeLimitSeconds'],
        code: 'TIME_LIMIT',
        params: { min: 60, max: 600 },
        message: 'time limit must be 60 to 600 seconds',
      },
    ]);
  });
});

describe('level helpers', () => {
  it('read tiles and pools by cell, with nothing outside the grid', () => {
    const level = baseLevel();
    expect(tileAt(level, 0, 0)).toBe('#');
    expect(tileAt(level, 2, 15)).toBe('.');
    expect(tileAt(level, 21, 12)).toBe('-');
    expect(tileAt(level, -1, 5)).toBeUndefined();
    expect(tileAt(level, GRID_W, 5)).toBeUndefined();
    expect(poolAt(level, 10, 16)).toBe('lava');
    expect(poolAt(level, 9, 16)).toBeNull();
  });

  it('find the border and its gaps', () => {
    expect([isBorderCell(0, 5), isBorderCell(GRID_W - 1, 5), isBorderCell(7, 0)]).toEqual([
      true,
      true,
      true,
    ]);
    expect([isBorderCell(7, GRID_H - 1), isBorderCell(1, 1), isBorderCell(7, GRID_H - 2)]).toEqual([
      true,
      false,
      false,
    ]);
    expect(openBorderCells(baseLevel())).toEqual([]);
    const level = withTile(withTile(baseLevel(), 0, 9, '.'), 4, 0, 'W');
    expect(openBorderCells(level)).toEqual([
      [4, 0],
      [0, 9],
    ]);
  });

  it('count gems per element', () => {
    expect(gemTotals(baseLevel())).toEqual({ fire: 1, water: 1 });
    expect(gemTotals({ gems: [] })).toEqual({ fire: 0, water: 0 });
  });

  it("cover a mover's whole path", () => {
    expect(moverPathBox({ from: [17, 15], to: [17, 10], size: [2, 1] })).toEqual({
      x: 17,
      y: 10,
      w: 2,
      h: 6,
    });
    expect(moverPathBox({ from: [4, 3], to: [9, 3], size: [3, 2] })).toEqual({
      x: 4,
      y: 3,
      w: 8,
      h: 2,
    });
  });

  it('take the time limit from the configuration, then the level, then 180 s', () => {
    expect(levelTimeLimitMs({ timeLimitSeconds: 120 }, 90)).toBe(90_000);
    expect(levelTimeLimitMs({ timeLimitSeconds: 120 })).toBe(120_000);
    expect(levelTimeLimitMs({})).toBe(180_000);
  });
});
