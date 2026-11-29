import { describe, expect, it } from 'vitest';
import {
  NICKNAME_MAX_LENGTH,
  PARTICIPANT_STATUSES,
  nicknameKey,
  nicknameLength,
  normalizeNickname,
  canRemoveParticipant,
  participantResumeExpired,
  resolveNicknameConflict,
  transitionParticipant,
  validateNickname,
  type ParticipantTransitionAction,
  type ParticipantStatus,
} from './participant.js';

const keys = (...nicknames: string[]) => new Set(nicknames.map(nicknameKey));

describe('normalizeNickname', () => {
  it('removes edge spaces and collapses internal spaces of any kind', () => {
    expect(normalizeNickname('  Ana \u00A0  Maria\u3000 ')).toBe('Ana Maria');
  });

  it('composes to NFC: "e" + combining accent becomes "\u00e9"', () => {
    expect(normalizeNickname('Jose\u0301')).toBe('Jos\u00e9');
  });
});

describe('nicknameKey (ADR-0006: lowercase, without accents)', () => {
  it.each([
    ['Ana', 'ana'],
    ['ANA', 'ana'],
    ['\u00c2n\u00e1', 'ana'],
    ['  Jo\u00e3o  Silva ', 'joao silva'],
    ['Jose\u0301', 'jose'],
  ])('%s → %s', (nickname, key) => {
    expect(nicknameKey(nickname)).toBe(key);
  });
});

describe('validateNickname', () => {
  it.each([
    ['minimum of 2', 'Al'],
    ['maximum of 20', 'A'.repeat(20)],
    ['accents and cedilla', 'Concei\u00e7\u00e3o Ñand\u00fa'],
    ['simple emoji', 'Ana 🎉'],
    ['emoji with skin tone and ZWJ counts as 1', 'Dev 👩🏽\u200D💻'],
    ['family (ZWJ between pictographs)', '👨\u200D👩\u200D👧\u200D👦 Silva'],
    ['flag', 'Time 🇧🇷'],
    ['non-Latin script', '李小龍'],
  ])('aceita %s', (_caso, input) => {
    const result = validateNickname(input);
    expect(result.ok).toBe(true);
  });

  it('returns the normalized nickname and the uniqueness key', () => {
    expect(validateNickname('  \u00c1na   Lu ')).toEqual({
      ok: true,
      nickname: '\u00c1na Lu',
      key: 'ana lu',
    });
  });

  it('counts graphemes: 20 emojis with skin tone fit', () => {
    const value = '👍🏽'.repeat(20);
    expect(nicknameLength(value)).toBe(20);
    expect(validateNickname(value).ok).toBe(true);
  });

  it.each([
    ['empty', '', 'TOO_SHORT'],
    ['only spaces', '     ', 'TOO_SHORT'],
    ['1 character after trimming edges', '  A  ', 'TOO_SHORT'],
    ['21 characters', 'A'.repeat(21), 'TOO_LONG'],
    ['control character', 'Ana\u0007', 'INVALID_CHARACTERS'],
    ['line break', 'Ana\nBia', 'INVALID_CHARACTERS'],
    ['tab', 'Ana\tBia', 'INVALID_CHARACTERS'],
    ['zero-width space', 'An\u200Ba', 'INVALID_CHARACTERS'],
    ['stray zero-width joiner', 'Ana\u200D', 'INVALID_CHARACTERS'],
    ['zero-width non-joiner', 'An\u200Ca', 'INVALID_CHARACTERS'],
    ['BOM in the middle', 'An\uFEFFa', 'INVALID_CHARACTERS'],
    ['bidi override', 'Ana\u202Etxt', 'INVALID_CHARACTERS'],
    ['bidi isolate', '\u2066Ana\u2069', 'INVALID_CHARACTERS'],
    ['line separator', 'Ana\u2028Bia', 'INVALID_CHARACTERS'],
    ['private use', 'Ana\uE000', 'INVALID_CHARACTERS'],
    ['lone surrogate', 'Ana\uD800', 'INVALID_CHARACTERS'],
    ['zalgo text', 'A\u0301\u0302\u0303\u0304na', 'INVALID_CHARACTERS'],
  ])('recusa %s', (_caso, input, reason) => {
    expect(validateNickname(input)).toEqual({ ok: false, reason });
  });

  it('BOM at the edges is removed as a space', () => {
    expect(validateNickname('\uFEFFAna')).toMatchObject({ ok: true, nickname: 'Ana' });
  });

  it('accepts up to 2 combining marks per character (e.g. Vietnamese)', () => {
    expect(validateNickname('Nguye\u0302\u0303n').ok).toBe(true);
  });
});

describe('resolveNicknameConflict (ADR-0006)', () => {
  it('keeps the nickname when its key is free', () => {
    expect(resolveNicknameConflict('Ana', keys('Bia'))).toBe('Ana');
  });

  it('adds a suffix starting at 2, comparing without accents and case', () => {
    expect(resolveNicknameConflict('Ana', keys('ANA'))).toBe('Ana 2');
    expect(resolveNicknameConflict('\u00c2na', keys('ana'))).toBe('\u00c2na 2');
  });

  it('uses the first free suffix', () => {
    expect(resolveNicknameConflict('Ana', keys('Ana', 'Ana 2', 'Ana 3'))).toBe('Ana 4');
    expect(resolveNicknameConflict('Ana', keys('Ana', 'Ana 3'))).toBe('Ana 2');
  });

  it('skips a suffix already chosen manually by another participant', () => {
    expect(resolveNicknameConflict('Ana', keys('Ana', 'ana 2'))).toBe('Ana 3');
  });

  it('shortens the base so the final nickname fits in 20 characters', () => {
    const long = 'Bartolomeu Gusm\u00e3oz\u00e3o';
    expect(nicknameLength(long)).toBe(20);
    const first = resolveNicknameConflict(long, keys(long));
    expect(first).toBe('Bartolomeu Gusm\u00e3oz 2');
    expect(nicknameLength(first)).toBe(NICKNAME_MAX_LENGTH);
  });

  it('shortens further when the suffix has two digits', () => {
    const base = 'A'.repeat(20);
    const taken = keys(base, ...Array.from({ length: 8 }, (_, i) => `${'A'.repeat(18)} ${i + 2}`));
    const result = resolveNicknameConflict(base, taken);
    expect(result).toBe(`${'A'.repeat(17)} 10`);
    expect(nicknameLength(result)).toBe(20);
  });

  it('does not cut an emoji in half and leaves no space before the suffix', () => {
    const value = `${'A'.repeat(17)} 👩🏽\u200D💻X`;
    expect(nicknameLength(value)).toBe(20);
    expect(resolveNicknameConflict(value, keys(value))).toBe(`${'A'.repeat(17)} 2`);
  });

  it('the final nickname passes validation', () => {
    const result = resolveNicknameConflict('Z\u00e9', keys('ze', 'Z\u00e9 2'));
    expect(result).toBe('Z\u00e9 3');
    expect(validateNickname(result).ok).toBe(true);
  });
});

describe('transitionParticipant (docs/domain-model.md §7)', () => {
  const valid: [ParticipantStatus, ParticipantTransitionAction, ParticipantStatus][] = [
    ['JOINING', 'connect', 'CONNECTED'],
    ['CONNECTED', 'disconnect', 'DISCONNECTED'],
    ['DISCONNECTED', 'connect', 'CONNECTED'],
  ];

  it.each(valid)('%s --%s--> %s', (from, action, to) => {
    expect(transitionParticipant(from, action)).toEqual({ ok: true, to });
  });

  const actions: ParticipantTransitionAction[] = ['connect', 'disconnect'];
  const invalid = PARTICIPANT_STATUSES.flatMap((from) =>
    actions
      .filter((action) => !valid.some(([f, a]) => f === from && a === action))
      .map((action) => [from, action] as const),
  );

  it.each(invalid)('%s --%s--> refused', (from, action) => {
    expect(transitionParticipant(from, action)).toEqual({
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
    });
  });

  it('there are no LEFT or EXPIRED stored states (ADR-0012)', () => {
    expect([...PARTICIPANT_STATUSES]).toEqual(['JOINING', 'CONNECTED', 'DISCONNECTED']);
  });
});

describe('canRemoveParticipant (ADR-0012)', () => {
  it.each([
    ['CONNECTED', 'leave', true],
    ['DISCONNECTED', 'leave', false],
    ['JOINING', 'leave', false],
    ['DISCONNECTED', 'expire', true],
    ['CONNECTED', 'expire', false],
    ['JOINING', 'expire', false],
  ] as const)('%s --%s--> %s', (from, action, allowed) => {
    expect(canRemoveParticipant(from, action)).toBe(allowed);
  });
});

describe('blank or visually duplicated nicknames (security review)', () => {
  it.each([
    ['Hangul filler U+3164', '\u3164\u3164'],
    ['half-width Hangul filler U+FFA0', '\uFFA0\uFFA0'],
    ['Hangul fillers U+115F and U+1160', '\u115F\u1160'],
    ['empty braille U+2800', '\u2800\u2800'],
    ['name with a filler at the end', 'Ana\u3164'],
    ['variation selector after a letter', 'Ana\uFE0F'],
    ['grapheme joiner U+034F', 'An\u034Fa'],
    ['punctuation only', '...'],
  ])('recusa %s', (_caso, nickname) => {
    expect(validateNickname(nickname)).toEqual({ ok: false, reason: 'INVALID_CHARACTERS' });
  });

  it.each([
    ['emoji with variation selector', '\u2764\uFE0F Ana'],
    ['key (keycap)', '1\uFE0F\u20E3 Ana'],
    ['visible symbol', '\u2605 Ana'],
  ])('aceita %s', (_caso, nickname) => {
    expect(validateNickname(nickname).ok).toBe(true);
  });

  it.each([
    ['full width', '\uFF21\uFF4E\uFF41'],
    ['mathematical alphanumeric', '\u{1D400}\u{1D427}\u{1D41A}'],
  ])('%s tem a mesma chave do apelido comum, recebendo sufixo', (_caso, lookalike) => {
    expect(nicknameKey(lookalike)).toBe(nicknameKey('Ana'));
    expect(resolveNicknameConflict(lookalike, keys('Ana'))).toBe(`${lookalike} 2`);
  });
});

describe('participantResumeExpired (ADR-0002)', () => {
  const now = new Date('2026-11-06T12:00:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it('DISCONNECTED expires once the window is complete, not before', () => {
    expect(participantResumeExpired('DISCONNECTED', ago(59_999), now, 60_000)).toBe(false);
    expect(participantResumeExpired('DISCONNECTED', ago(60_000), now, 60_000)).toBe(true);
  });

  it('uses 60 s by default and honours the configured window', () => {
    expect(participantResumeExpired('DISCONNECTED', ago(60_000), now)).toBe(true);
    expect(participantResumeExpired('DISCONNECTED', ago(60_000), now, 120_000)).toBe(false);
  });

  it.each(PARTICIPANT_STATUSES.filter((status) => status !== 'DISCONNECTED'))(
    '%s is never treated as a pending expiry',
    (status) => {
      expect(participantResumeExpired(status, ago(3_600_000), now)).toBe(false);
    },
  );

  it('without a recorded last presence, does not expire', () => {
    expect(participantResumeExpired('DISCONNECTED', null, now)).toBe(false);
  });
});
