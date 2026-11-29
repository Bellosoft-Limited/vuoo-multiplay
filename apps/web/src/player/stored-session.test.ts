import { describe, expect, it } from 'vitest';

import {
  clearStoredSession,
  loadStoredSession,
  saveStoredSession,
  type StoredSessionStorage,
} from './stored-session.js';

// (ADR-0004) — the participant credential lives only in the tab's sessionStorage.

const SESSION = {
  participantId: '7f1e2d3c-4b5a-4c6d-8e9f-0a1b2c3d4e5f',
  nickname: 'Ana',
  credential: 'credencial-do-participante-0123456789',
};

function memoryStorage(): StoredSessionStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const broken: StoredSessionStorage = {
  getItem: () => {
    throw new DOMException('bloqueado', 'SecurityError');
  },
  setItem: () => {
    throw new DOMException('cheio', 'QuotaExceededError');
  },
  removeItem: () => {
    throw new DOMException('bloqueado', 'SecurityError');
  },
};

describe('stored Controller session', () => {
  it('stores, reads and clears', () => {
    const storage = memoryStorage();
    expect(loadStoredSession(storage)).toBeNull();
    saveStoredSession(SESSION, storage);
    expect(loadStoredSession(storage)).toEqual(SESSION);
    clearStoredSession(storage);
    expect(loadStoredSession(storage)).toBeNull();
    expect(storage.data.size).toBe(0);
  });

  it('ignores corrupted content or content outside the contract', () => {
    const storage = memoryStorage();
    storage.setItem('vuoo.controller.session', '{isto nao e json');
    expect(loadStoredSession(storage)).toBeNull();
    storage.setItem('vuoo.controller.session', JSON.stringify({ credential: 'curta' }));
    expect(loadStoredSession(storage)).toBeNull();
  });

  it('missing storage or storage that throws does not break the screen', () => {
    expect(loadStoredSession(null)).toBeNull();
    expect(() => {
      saveStoredSession(SESSION, null);
      clearStoredSession(null);
    }).not.toThrow();
    expect(loadStoredSession(broken)).toBeNull();
    expect(() => {
      saveStoredSession(SESSION, broken);
      clearStoredSession(broken);
    }).not.toThrow();
  });
});
