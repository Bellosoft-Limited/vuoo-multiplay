import { describe, expect, it } from 'vitest';

import { PT_BR_REPERTOIRE, compose } from '../content/pt-br-words.js';
import { classify, pickMixed, pickWords, syllablePattern } from './words.js';

const WORDS_PER_GAME = 20;

/** Small deterministic generator so the draws are reproducible. */
function lcg(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('pt-BR repertoire', () => {
  it('has whole lowercase words, letters only, without duplicates', () => {
    expect(PT_BR_REPERTOIRE.words.length).toBeGreaterThan(300);
    for (const w of PT_BR_REPERTOIRE.words) expect(w.word).toMatch(/^\p{Ll}+$/u);
    expect(new Set(PT_BR_REPERTOIRE.words.map((w) => w.word)).size).toBe(
      PT_BR_REPERTOIRE.words.length,
    );
  });

  it('has at least 40 words per level', () => {
    for (const level of [1, 2, 3] as const) {
      expect(PT_BR_REPERTOIRE.byLevel[level].length).toBeGreaterThanOrEqual(40);
    }
  });

  it('counts syllable structure by sound', () => {
    expect(syllablePattern('ca')).toBe('CV');
    expect(syllablePattern('bra')).toBe('CCV');
    expect(syllablePattern('trem')).toBe('CCVC');
    expect(syllablePattern('lha')).toBe('CV');
    expect(syllablePattern('que')).toBe('CV');
    expect(syllablePattern('qua')).toBe('CVV');
    expect(syllablePattern('ho')).toBe('V');
    expect(syllablePattern('pai')).toBe('CVV');
    expect(syllablePattern('mão')).toBe('CVV');
  });

  it('derives categories from the syllable separation', () => {
    expect(classify(['ca', 'sa']).categories).toEqual(['simple']);
    expect(classify(['lu', 'a']).categories).toEqual(['hiatus']);
    expect(classify(['lei', 'te']).categories).toEqual(['diphthong']);
    expect(classify(['bra', 'ço']).categories.sort()).toEqual(['cedilla', 'consonant-cluster']);
    expect(classify(['ca', 'chor', 'ro']).categories.sort()).toEqual(['digraph-ch-lh-nh', 'rr-ss']);
    expect(classify(['quei', 'jo']).categories.sort()).toEqual(['diphthong', 'qu-gu']);
    expect(classify(['cam', 'po']).categories).toEqual(['nasal-m-n']);
    expect(classify(['á', 'gua']).categories.sort()).toEqual(['accent', 'diphthong']);
  });

  it('raises the level with the number of patterns', () => {
    expect(PT_BR_REPERTOIRE.info.get('casa')?.level).toBe(1);
    expect(PT_BR_REPERTOIRE.info.get('abelha')?.level).toBe(2);
    expect(PT_BR_REPERTOIRE.info.get('cachorro')?.level).toBe(3);
  });

  it('draws distinct words of the requested level', () => {
    const words = pickWords(2, WORDS_PER_GAME, lcg(1), PT_BR_REPERTOIRE);
    expect(new Set(words).size).toBe(WORDS_PER_GAME);
    for (const w of words) expect(PT_BR_REPERTOIRE.info.get(w)?.level).toBe(2);
  });

  it('mixes the three levels, from easy to hard, without repeats', () => {
    const words = pickMixed(WORDS_PER_GAME, lcg(7), PT_BR_REPERTOIRE);
    expect(words).toHaveLength(WORDS_PER_GAME);
    expect(new Set(words).size).toBe(WORDS_PER_GAME);
    const levels = words.map((w) => PT_BR_REPERTOIRE.info.get(w)?.level);
    expect(levels).toEqual([...levels].sort());
    expect(new Set(levels)).toEqual(new Set([1, 2, 3]));
  });
});

describe('ABNT2 dead keys', () => {
  it('composes accent + letter; a letter without that accent comes out plain', () => {
    expect(compose('´', 'a')).toBe('á');
    expect(compose('~', 'o')).toBe('õ');
    expect(compose('^', 'e')).toBe('ê');
    expect(compose('`', 'a')).toBe('à');
    expect(compose('~', 'e')).toBe('e');
    expect(compose(null, 'ç')).toBe('ç');
  });
});
