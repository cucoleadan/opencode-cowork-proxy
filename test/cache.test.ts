import { describe, it, expect } from 'vitest';
import { hashSystemPrompt, hasCacheControl } from '../src/cache';

describe('hashSystemPrompt', () => {
  it('produces a stable hash for the same string', () => {
    const h1 = hashSystemPrompt('You are a helpful assistant.');
    const h2 = hashSystemPrompt('You are a helpful assistant.');
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^cache-/);
  });

  it('produces different hashes for different strings', () => {
    const h1 = hashSystemPrompt('You are helpful.');
    const h2 = hashSystemPrompt('You are sarcastic.');
    expect(h1).not.toBe(h2);
  });

  it('handles array system prompts', () => {
    const h = hashSystemPrompt([
      { type: 'text', text: 'Rule 1: be concise.' },
      { type: 'text', text: 'Rule 2: be accurate.' },
    ]);
    expect(h).toMatch(/^cache-/);
  });

  it('returns null for undefined system', () => {
    expect(hashSystemPrompt(undefined)).toBeNull();
  });

  it('returns null for empty string system', () => {
    expect(hashSystemPrompt('')).toBeNull();
  });

  it('returns null for empty array system', () => {
    expect(hashSystemPrompt([])).toBeNull();
  });
});

describe('hasCacheControl', () => {
  it('detects cache_control in array system messages', () => {
    expect(hasCacheControl([], [
      { type: 'text', text: 'cached', cache_control: { type: 'ephemeral' } },
    ])).toBe(true);
  });

  it('detects cache_control in content blocks', () => {
    expect(hasCacheControl([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'hello', cache_control: { type: 'ephemeral' } },
        ],
      },
    ])).toBe(true);
  });

  it('returns false when no cache_control markers present', () => {
    expect(hasCacheControl([
      { role: 'user', content: 'hello' },
    ])).toBe(false);
  });

  it('returns false for empty messages', () => {
    expect(hasCacheControl([])).toBe(false);
  });
});
