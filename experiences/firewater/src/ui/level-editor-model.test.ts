import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import { catalogs } from '../catalogs.js';
import {
  CUSTOM_LEVELS,
  GRID_H,
  GRID_W,
  MAX_DEVICES,
  MAX_GEMS_PER_ELEMENT,
  type CustomLevel,
} from '../contracts.js';
import { TILES, validateLevel, type LevelIssue } from '../rules/level.js';
import { BUILT_IN_LEVELS } from '../rules/levels/index.js';
import {
  applyTool,
  blankLevel,
  endPlacement,
  copyLevel,
  freeLevelId,
  issueBoxes,
  issueText,
  levelName,
  levelsBytes,
  NEW_MOVER_SIZE,
  parseImportedLevels,
  parseLevelsValue,
  pieceAt,
  placement,
  removeDevice,
  setLink,
  setMoverEnd,
  setTimeLimit,
  toLevelsValue,
  updateMover,
  type Edit,
  type Tool,
} from './level-editor-model.js';

const t = createTestTranslator('en-GB', catalogs);
const blank = () => blankLevel('custom-1', 'My level');

/** The level after a click, failing the test when the click changes nothing or is refused. */
function click(level: CustomLevel, tool: Tool, x: number, y: number): Edit {
  const edit = applyTool(level, tool, [x, y]);
  if (!edit) throw new Error(`${tool} at ${String(x)},${String(y)} changed nothing`);
  if (edit.blocked) throw new Error(`${tool} at ${String(x)},${String(y)} breaks a rule`);
  return edit;
}

describe('a new level', () => {
  it('is a valid floor with both starts and both doors', () => {
    const level = blank();
    expect(level.tiles).toHaveLength(GRID_H);
    expect(level.tiles.every((row) => row.length === GRID_W)).toBe(true);
    expect(validateLevel(level)).toEqual([]);
  });

  it('takes the first free id and a name of the allowed length', () => {
    expect(freeLevelId([])).toBe('custom-1');
    expect(freeLevelId([{ id: 'custom-1' }, { id: 'custom-3' }])).toBe('custom-2');
    expect(levelName(`  ${'x'.repeat(60)}  `)).toHaveLength(40);
  });

  it('copies a built-in level as the creator’s own, leaving the original untouched', () => {
    const original = BUILT_IN_LEVELS[0];
    if (!original) throw new Error('no built-in level');
    const copy = copyLevel(original, 'custom-2', 'Copy');
    expect(copy).toMatchObject({ id: 'custom-2', name: 'Copy', tiles: original.tiles });
    const edited = click(copy, 'lava', 5, 5).level;
    expect(edited.tiles[5]).not.toBe(original.tiles[5]);
    expect(validateLevel(copy)).toEqual([]);
  });
});

describe('the field value', () => {
  it('keeps only levels, at most the room’s number of them, and reads no levels as no value', () => {
    const level = blank();
    expect(parseLevelsValue(undefined)).toEqual([]);
    expect(parseLevelsValue([level, { id: 'broken' }, 'text'])).toEqual([level]);
    expect(parseLevelsValue(Array.from({ length: 8 }, () => level))).toHaveLength(
      CUSTOM_LEVELS.max,
    );
    expect(toLevelsValue([])).toBeUndefined();
    const value = toLevelsValue([level]);
    expect(value).toEqual([level]);
    expect(value?.[0]).not.toBe(level);
  });

  it('imports a level, a list or a levels file, naming the levels that have no name', () => {
    const unnamed: Partial<CustomLevel> = blank();
    delete unnamed.name;
    const name = (n: number) => `Imported ${String(n)}`;
    expect(parseImportedLevels(unnamed, name).map((level) => level.name)).toEqual(['Imported 1']);
    expect(parseImportedLevels([blank(), unnamed], name).map((level) => level.name)).toEqual([
      'My level',
      'Imported 2',
    ]);
    expect(parseImportedLevels({ levels: [blank(), 7, null] }, name)).toHaveLength(1);
    expect(parseImportedLevels('not a level', name)).toEqual([]);
  });

  it('counts the bytes of the levels as the request sends them', () => {
    const level = blank();
    expect(levelsBytes([level])).toBe(new TextEncoder().encode(JSON.stringify([level])).length);
  });
});

describe('painting and placing', () => {
  it('paints a tile and does nothing on the same tile or outside the grid', () => {
    const painted = click(blank(), 'lava', 8, 16).level;
    expect(painted.tiles[16]?.charAt(8)).toBe('L');
    expect(applyTool(painted, 'lava', [8, 16])).toBeNull();
    expect(applyTool(painted, 'wall', [GRID_W, 3])).toBeNull();
    expect(applyTool(painted, 'wall', [3, -1])).toBeNull();
  });

  it('moves a start or a door to the clicked cell', () => {
    const level = click(blank(), 'waterSpawn', 10, 15).level;
    expect(level.spawns.water).toEqual([10, 15]);
    expect(click(level, 'fireDoor', 20, 15).level.doors.fire).toEqual([20, 15]);
    expect(applyTool(level, 'waterSpawn', [10, 15])).toBeNull();
  });

  it('adds a gem, turns it into the other element’s, and takes it away with a second click', () => {
    const one = click(blank(), 'fireGem', 6, 10).level;
    expect(one.gems).toEqual([{ element: 'fire', at: [6, 10] }]);
    const swapped = click(one, 'waterGem', 6, 10).level;
    expect(swapped.gems).toEqual([{ element: 'water', at: [6, 10] }]);
    expect(click(swapped, 'waterGem', 6, 10).level.gems).toEqual([]);
  });

  it('stops adding gems at the limit for an element', () => {
    let level = blank();
    for (let x = 1; x <= MAX_GEMS_PER_ELEMENT; x += 1) level = click(level, 'fireGem', x, 5).level;
    expect(applyTool(level, 'fireGem', [1, 6])).toBeNull();
    expect(applyTool(level, 'waterGem', [1, 6])).not.toBeNull();
  });

  it('adds a lever with a free id and selects it; the same kind selects it, the other kind switches it', () => {
    const added = click(blank(), 'lever', 6, 15);
    expect(added.level.devices).toEqual([{ id: 'lever-1', kind: 'lever', at: [6, 15] }]);
    expect(added.selection).toEqual({ kind: 'device', index: 0 });
    const again = click(added.level, 'lever', 6, 15);
    expect(again.level).toBe(added.level);
    const switched = click(added.level, 'button', 6, 15);
    expect(switched.level.devices[0]).toMatchObject({ id: 'lever-1', kind: 'button' });
  });

  it('stops adding levers and buttons at the limit', () => {
    let level = blank();
    for (let i = 0; i < MAX_DEVICES; i += 1) level = click(level, 'button', 6 + i, 15).level;
    expect(applyTool(level, 'lever', [20, 15])).toBeNull();
  });

  it('adds a still platform inside the grid and asks where it moves to', () => {
    const edit = click(blank(), 'platform', GRID_W - 1, 12);
    const [width] = NEW_MOVER_SIZE.platform;
    expect(edit.level.movers[0]).toMatchObject({
      id: 'platform-1',
      kind: 'platform',
      size: [3, 1],
      from: [GRID_W - width, 12],
      to: [GRID_W - width, 12],
      triggeredBy: [],
    });
    expect(edit.selection).toEqual({ kind: 'mover', index: 0 });
    expect(edit.pickEnd).toBe(0);
    const again = click(edit.level, 'gate', GRID_W - 2, 12);
    expect(again.selection).toEqual({ kind: 'mover', index: 0 });
    expect(again.pickEnd).toBeUndefined();
  });

  it('selects the piece on a cell, and nothing on an empty cell', () => {
    let level = click(blank(), 'platform', 10, 12).level;
    level = click(level, 'lever', 14, 15).level;
    expect(pieceAt(level, [14, 15])).toEqual({ kind: 'device', index: 0 });
    expect(pieceAt(level, [11, 12])).toEqual({ kind: 'mover', index: 0 });
    expect(click(level, 'select', 3, 3).selection).toBeNull();
  });

  it('removes a gem, a lever and its links, a platform, then the tile; starts and doors stay', () => {
    let level = click(blank(), 'platform', 10, 12).level;
    level = click(level, 'lever', 14, 15).level;
    level = setLink(level, 0, 'lever-1', true);
    level = click(level, 'fireGem', 16, 12).level;
    level = click(level, 'remove', 16, 12).level;
    expect(level.gems).toEqual([]);
    level = click(level, 'remove', 14, 15).level;
    expect(level.devices).toEqual([]);
    expect(level.movers[0]?.triggeredBy).toEqual([]);
    level = click(level, 'remove', 11, 12).level;
    expect(level.movers).toEqual([]);
    expect(applyTool(level, 'remove', level.spawns.fire)).toBeNull();
    // With nothing else on it, the cell's tile goes: a wall, a pool or a one-way platform.
    for (const tile of ['wall', 'acid', 'oneWay'] as const) {
      level = click(level, tile, 11, 12).level;
      level = click(level, 'remove', 11, 12).level;
      expect(level.tiles[12]?.charAt(11)).toBe(TILES.empty);
    }
    expect(applyTool(level, 'remove', [11, 12])).toBeNull();
  });
});

describe('one piece per tile', () => {
  const withPlatform = () => click(blank(), 'platform', 10, 12).level;

  it('refuses a lever, a button or a gem on a platform, leaving the level as it was', () => {
    const level = withPlatform();
    for (const tool of ['lever', 'button', 'fireGem', 'waterGem'] as const) {
      expect(applyTool(level, tool, [11, 12])).toEqual({ level, blocked: true });
    }
  });

  it('refuses a gem on a lever and a platform over a gem', () => {
    const lever = click(blank(), 'lever', 8, 15).level;
    expect(applyTool(lever, 'fireGem', [8, 15])).toEqual({ level: lever, blocked: true });
    const gem = click(blank(), 'waterGem', 12, 12).level;
    expect(applyTool(gem, 'platform', [10, 12])).toEqual({ level: gem, blocked: true });
    expect(applyTool(gem, 'gate', [12, 11])).toEqual({ level: gem, blocked: true });
  });

  it('refuses a start or a door on another piece', () => {
    const level = click(blank(), 'fireGem', 10, 14).level;
    // A door is two tiles high: the gem sits on the tile above the clicked one.
    expect(applyTool(level, 'fireDoor', [10, 15])).toEqual({ level, blocked: true });
    expect(applyTool(level, 'waterSpawn', level.doors.fire)).toEqual({ level, blocked: true });
    expect(click(level, 'fireDoor', 25, 15).level.doors.fire).toEqual([25, 15]);
  });

  it('gives the tiles a click would take under the pointer, and whether it can', () => {
    const level = click(withPlatform(), 'lever', 14, 15).level;
    const cell = (x: number, y: number) => ({ x, y, w: 1, h: 1 });
    expect(placement(level, 'button', [11, 12])).toEqual({ box: cell(11, 12), free: false });
    // On the lever, a button turns it into one; on the platform, a gate selects it.
    expect(placement(level, 'button', [14, 15])).toEqual({ box: cell(14, 15), free: true });
    expect(placement(level, 'gate', [11, 12])).toEqual({
      box: { x: 10, y: 12, w: 3, h: 1 },
      free: true,
    });
    expect(placement(level, 'platform', [GRID_W - 1, 5])).toEqual({
      box: { x: GRID_W - 3, y: 5, w: 3, h: 1 },
      free: true,
    });
    expect(placement(level, 'gate', [14, 14])).toMatchObject({ free: false });
    expect(placement(level, 'fireDoor', [5, 15])).toEqual({
      box: { x: 5, y: 14, w: 1, h: 2 },
      free: true,
    });
    expect(placement(level, 'fireDoor', level.doors.fire)).toMatchObject({ free: true });
    expect(placement(level, 'waterSpawn', level.spawns.fire)).toMatchObject({ free: false });
    expect(placement(level, 'fireGem', [14, 15])).toMatchObject({ free: false });
    // Remove takes a platform away whole; with nothing to take away, it shows nothing.
    expect(placement(level, 'remove', [11, 12])).toEqual({
      box: { x: 10, y: 12, w: 3, h: 1 },
      free: true,
    });
    expect(placement(level, 'remove', [5, 5])).toBeNull();
    expect(placement(level, 'wall', [5, 5])).toEqual({ box: cell(5, 5), free: true });
    expect(placement(level, 'wall', [0, 0])).toEqual({ box: cell(0, 0), free: true });
    expect(placement(level, 'select', [5, 5])).toBeNull();
    expect(placement(level, 'lever', [GRID_W, 5])).toBeNull();
  });

  it('shows a gem, lever or button in red once its limit is reached', () => {
    let level = blank();
    for (let x = 1; x <= MAX_GEMS_PER_ELEMENT; x += 1) level = click(level, 'fireGem', x, 5).level;
    for (let i = 0; i < MAX_DEVICES; i += 1) level = click(level, 'lever', 6 + i, 15).level;
    expect(placement(level, 'fireGem', [1, 6])).toMatchObject({ free: false });
    expect(placement(level, 'fireGem', [1, 5])).toMatchObject({ free: true });
    expect(placement(level, 'waterGem', [1, 6])).toMatchObject({ free: true });
    expect(placement(level, 'button', [20, 15])).toMatchObject({ free: false });
  });

  it('refuses what breaks a rule of the level, and shows it in red', () => {
    const level = click(blank(), 'lever', 14, 15).level;
    const refused = (tool: Tool, x: number, y: number) => {
      expect(applyTool(level, tool, [x, y]), `${tool} at ${String(x)},${String(y)}`).toEqual({
        level,
        blocked: true,
      });
      expect(placement(level, tool, [x, y])).toMatchObject({ free: false });
    };
    // A lever or button needs an empty tile with ground below; a gem an empty tile.
    refused('button', 8, 10);
    refused('lever', 8, 16);
    refused('fireGem', 8, 16);
    // A start or door needs an empty tile, room above and ground below, out of pools.
    refused('waterSpawn', 9, 7);
    refused('fireDoor', 8, 16);
    // No tile goes on a piece, above a start or below one when it needs it.
    refused('wall', 14, 15);
    refused('wall', 2, 14);
    refused('lava', 2, 16);
    refused('remove', 14, 16);
    expect(click(level, 'remove', 8, 16).level.tiles[16]?.charAt(8)).toBe(TILES.empty);
  });

  it('refuses an end whose way goes over a start or a door', () => {
    const level = click(blank(), 'platform', 10, 14).level;
    expect(setMoverEnd(level, 0, [GRID_W - 3, 14])).toBe(level);
    expect(endPlacement(level, 0, [GRID_W - 3, 14])).toEqual({
      box: { x: GRID_W - 3, y: 14, w: 3, h: 1 },
      free: false,
    });
    expect(endPlacement(level, 0, [20, 14])).toMatchObject({ free: true });
    expect(setMoverEnd(level, 0, [20, 14]).movers[0]?.to).toEqual([20, 14]);
    expect(endPlacement(level, 3, [20, 14])).toBeNull();
  });

  it('still edits a level that came with broken rules, adding none', () => {
    const broken: CustomLevel = { ...blank(), spawns: { fire: [2, 15], water: [9, 7] } };
    const painted = click(broken, 'wall', 20, 5).level;
    expect(validateLevel(painted).map((issue) => issue.code)).toEqual(['NO_GROUND']);
    const fixed = click(painted, 'waterSpawn', 6, 15).level;
    expect(validateLevel(fixed)).toEqual([]);
  });

  it('keeps a platform’s size when the new size would cover another piece', () => {
    const level = click(withPlatform(), 'fireGem', 13, 12).level;
    expect(updateMover(level, 0, { width: 4 })).toBe(level);
    expect(updateMover(level, 0, { width: 2 }).movers[0]?.size).toEqual([2, 1]);
    expect(updateMover(level, 0, { speed: 3 }).movers[0]?.speed).toBe(3);
  });
});

describe('the border', () => {
  const sides: [number, number][] = [
    [0, 5],
    [GRID_W - 1, 9],
    [10, 0],
    [10, GRID_H - 1],
  ];

  it('keeps the wall around the level: no tile and no Remove opens it, red under the pointer', () => {
    const level = blank();
    for (const cell of sides) {
      for (const tool of ['oneWay', 'lava', 'water', 'acid', 'remove'] as const) {
        expect(applyTool(level, tool, cell)).toEqual({ level, blocked: true });
        expect(placement(level, tool, cell)).toEqual({
          box: { x: cell[0], y: cell[1], w: 1, h: 1 },
          free: false,
        });
      }
      // Wall is what is there: nothing to do, and nothing wrong.
      expect(applyTool(level, 'wall', cell)).toBeNull();
      expect(placement(level, 'wall', cell)?.free).toBe(true);
    }
  });

  it('refuses a new gap in a level that came with one, and lets the gap be walled up', () => {
    const tiles = [...blank().tiles];
    tiles[0] = `#####.${'#'.repeat(GRID_W - 6)}`;
    const level: CustomLevel = { ...blank(), tiles };
    expect(applyTool(level, 'remove', [6, 0])).toEqual({ level, blocked: true });
    const walled = click(level, 'wall', 5, 0).level;
    expect(validateLevel(walled)).toEqual([]);
  });
});

describe('platforms and gates', () => {
  const withPlatform = () => click(blank(), 'platform', 10, 12).level;

  it('moves along the row or the column, whichever the click is further along, inside the grid', () => {
    expect(setMoverEnd(withPlatform(), 0, [11, 4]).movers[0]?.to).toEqual([10, 4]);
    expect(setMoverEnd(withPlatform(), 0, [20, 13]).movers[0]?.to).toEqual([20, 12]);
    expect(setMoverEnd(withPlatform(), 0, [GRID_W - 1, 12]).movers[0]?.to).toEqual([
      GRID_W - 3,
      12,
    ]);
    expect(setMoverEnd(withPlatform(), 3, [0, 0])).toEqual(withPlatform());
  });

  it('keeps the size and speed within the rules and the box inside the grid', () => {
    const level = setMoverEnd(withPlatform(), 0, [GRID_W - 3, 12]);
    const changed = updateMover(level, 0, { width: 20, height: 0, speed: 2.3 });
    expect(changed.movers[0]).toMatchObject({
      kind: 'platform',
      size: [8, 1],
      speed: 2.5,
      from: [10, 12],
      to: [GRID_W - 8, 12],
    });
    expect(updateMover(level, 0, { speed: Number.NaN }).movers[0]?.speed).toBe(2);
    expect(updateMover(level, 0, { speed: 99 }).movers[0]?.speed).toBe(8);
  });

  it('keeps a still platform still when it grows', () => {
    const grown = updateMover(withPlatform(), 0, { width: 5 }).movers[0];
    expect(grown?.to).toEqual(grown?.from);
  });

  it('links and unlinks a lever without repeating it', () => {
    let level = click(withPlatform(), 'lever', 6, 15).level;
    level = setLink(level, 0, 'lever-1', true);
    expect(setLink(level, 0, 'lever-1', true)).toBe(level);
    expect(level.movers[0]?.triggeredBy).toEqual(['lever-1']);
    expect(setLink(level, 0, 'lever-1', false).movers[0]?.triggeredBy).toEqual([]);
  });

  it('removes a device by index and every link to it', () => {
    let level = click(withPlatform(), 'lever', 6, 15).level;
    level = click(level, 'button', 7, 15).level;
    level = setLink(setLink(level, 0, 'lever-1', true), 0, 'button-1', true);
    const left = removeDevice(level, 0);
    expect(left.devices.map((device) => device.id)).toEqual(['button-1']);
    expect(left.movers[0]?.triggeredBy).toEqual(['button-1']);
    expect(removeDevice(level, 9)).toBe(level);
  });
});

describe('the time limit', () => {
  it('sets a whole number of seconds or removes the level’s own limit', () => {
    const level = setTimeLimit(blank(), 119.6);
    expect(level.timeLimitSeconds).toBe(120);
    expect('timeLimitSeconds' in setTimeLimit(level, undefined)).toBe(false);
    expect('timeLimitSeconds' in setTimeLimit(level, Number.NaN)).toBe(false);
  });
});

describe('issues in words and on the board', () => {
  const issueOf = (level: CustomLevel, code: LevelIssue['code']): LevelIssue => {
    const issue = validateLevel(level).find((found) => found.code === code);
    if (!issue) throw new Error(`no ${code} issue`);
    return issue;
  };

  it('names a start in the air and marks its two cells', () => {
    const level: CustomLevel = { ...blank(), spawns: { fire: [2, 15], water: [9, 7] } };
    const issue = issueOf(level, 'NO_GROUND');
    expect(issueText(t, 'en-GB', level, issue)).toBe(
      "Water's start needs a wall or a one-way platform below it.",
    );
    expect(issueBoxes(level, issue)).toEqual([{ x: 9, y: 6, w: 1, h: 2 }]);
  });

  it('names the platform a start is in the way of, and marks both ends of a platform', () => {
    let level = click(blank(), 'platform', 10, 14).level;
    level = setMoverEnd(level, 0, [20, 14]);
    // The editor refuses a start there; a level from elsewhere may have one.
    level = { ...level, spawns: { ...level.spawns, water: [15, 15] } };
    const issue = issueOf(level, 'ON_MOVER_PATH');
    expect(issueText(t, 'en-GB', level, issue)).toBe("Water's start is in the way of Platform 1.");
    expect(issueBoxes(level, issue)).toEqual([{ x: 15, y: 14, w: 1, h: 2 }]);
    const [platform] = level.movers;
    if (!platform) throw new Error('no platform');
    const diagonal: CustomLevel = { ...level, movers: [{ ...platform, to: [12, 10] }] };
    expect(issueBoxes(diagonal, issueOf(diagonal, 'MOVER_DIAGONAL'))).toEqual([
      { x: 10, y: 14, w: 3, h: 1 },
      { x: 12, y: 10, w: 3, h: 1 },
    ]);
  });

  it('says a gap in the border once and marks every gap', () => {
    const tiles = [...blank().tiles];
    tiles[0] = `#####.${'#'.repeat(GRID_W - 6)}`;
    tiles[9] = `#${'.'.repeat(GRID_W - 1)}`;
    const level: CustomLevel = { ...blank(), tiles };
    const issue = issueOf(level, 'OPEN_BORDER');
    expect(issueText(t, 'en-GB', level, issue)).toBe(
      'The wall around the level must have no gaps.',
    );
    expect(issueBoxes(level, issue)).toEqual([
      { x: 5, y: 0, w: 1, h: 1 },
      { x: GRID_W - 1, y: 9, w: 1, h: 1 },
    ]);
  });

  it('formats numbers in the form’s language', () => {
    const level = { ...blank(), timeLimitSeconds: 5000 };
    const issue = issueOf(level, 'TIME_LIMIT');
    expect(issueText(t, 'en-GB', level, issue)).toBe('The time limit must be 60 to 600 seconds.');
    const pt = createTestTranslator('pt-BR', catalogs);
    expect(issueText(pt, 'pt-BR', level, issue)).toContain('600');
    expect(issueBoxes(level, issue)).toEqual([]);
  });
});
