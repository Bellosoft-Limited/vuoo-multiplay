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
import { validateLevel, type LevelIssue } from '../rules/level.js';
import { BUILT_IN_LEVELS } from '../rules/levels/index.js';
import {
  applyTool,
  blankLevel,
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

/** The level after a click, failing the test when the click changes nothing. */
function click(level: CustomLevel, tool: Tool, x: number, y: number): Edit {
  const edit = applyTool(level, tool, [x, y]);
  if (!edit) throw new Error(`${tool} at ${String(x)},${String(y)} changed nothing`);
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
    for (let x = 1; x <= MAX_DEVICES; x += 1) level = click(level, 'button', x, 15).level;
    expect(applyTool(level, 'lever', [20, 15])).toBeNull();
  });

  it('adds a still platform inside the grid and asks where it moves to', () => {
    const edit = click(blank(), 'platform', GRID_W - 1, 15);
    const [width] = NEW_MOVER_SIZE.platform;
    expect(edit.level.movers[0]).toMatchObject({
      id: 'platform-1',
      kind: 'platform',
      size: [3, 1],
      from: [GRID_W - width, 15],
      to: [GRID_W - width, 15],
      triggeredBy: [],
    });
    expect(edit.selection).toEqual({ kind: 'mover', index: 0 });
    expect(edit.pickEnd).toBe(0);
    const again = click(edit.level, 'gate', GRID_W - 2, 15);
    expect(again.selection).toEqual({ kind: 'mover', index: 0 });
    expect(again.pickEnd).toBeUndefined();
  });

  it('selects a lever before the platform under it, and nothing on an empty cell', () => {
    let level = click(blank(), 'platform', 10, 12).level;
    level = click(level, 'lever', 11, 12).level;
    expect(pieceAt(level, [11, 12])).toEqual({ kind: 'device', index: 0 });
    expect(pieceAt(level, [10, 12])).toEqual({ kind: 'mover', index: 0 });
    expect(click(level, 'select', 3, 3).selection).toBeNull();
  });

  it('removes a gem first, then a lever and its links, then a platform; starts and doors stay', () => {
    let level = click(blank(), 'platform', 10, 12).level;
    level = click(level, 'lever', 11, 12).level;
    level = setLink(level, 0, 'lever-1', true);
    level = click(level, 'fireGem', 11, 12).level;
    level = click(level, 'remove', 11, 12).level;
    expect(level.gems).toEqual([]);
    level = click(level, 'remove', 11, 12).level;
    expect(level.devices).toEqual([]);
    expect(level.movers[0]?.triggeredBy).toEqual([]);
    level = click(level, 'remove', 11, 12).level;
    expect(level.movers).toEqual([]);
    expect(applyTool(level, 'remove', level.spawns.fire)).toBeNull();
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
    const changed = updateMover(level, 0, { kind: 'gate', width: 20, height: 0, speed: 2.3 });
    expect(changed.movers[0]).toMatchObject({
      kind: 'gate',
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
    let level = click(withPlatform(), 'lever', 4, 15).level;
    level = setLink(level, 0, 'lever-1', true);
    expect(setLink(level, 0, 'lever-1', true)).toBe(level);
    expect(level.movers[0]?.triggeredBy).toEqual(['lever-1']);
    expect(setLink(level, 0, 'lever-1', false).movers[0]?.triggeredBy).toEqual([]);
  });

  it('removes a device by index and every link to it', () => {
    let level = click(withPlatform(), 'lever', 4, 15).level;
    level = click(level, 'button', 5, 15).level;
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
    const level = click(blank(), 'waterSpawn', 9, 7).level;
    const issue = issueOf(level, 'NO_GROUND');
    expect(issueText(t, 'en-GB', level, issue)).toBe(
      "Water's start needs a wall or a one-way platform below it.",
    );
    expect(issueBoxes(level, issue)).toEqual([{ x: 9, y: 6, w: 1, h: 2 }]);
  });

  it('names the platform a start is in the way of, and marks both ends of a platform', () => {
    let level = click(blank(), 'platform', 10, 14).level;
    level = setMoverEnd(level, 0, [20, 14]);
    level = click(level, 'waterSpawn', 15, 15).level;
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

  it('formats numbers in the form’s language', () => {
    const level = { ...blank(), timeLimitSeconds: 5000 };
    const issue = issueOf(level, 'TIME_LIMIT');
    expect(issueText(t, 'en-GB', level, issue)).toBe('The time limit must be 60 to 600 seconds.');
    const pt = createTestTranslator('pt-BR', catalogs);
    expect(issueText(pt, 'pt-BR', level, issue)).toContain('600');
    expect(issueBoxes(level, issue)).toEqual([]);
  });
});
