import { describe, it, expect } from 'vitest';
import { extractCachedTokens, extractInputTokens, extractOutputTokens, extractUncachedInputTokens } from '../src/utils/tokens';

describe('extractCachedTokens', () => {
  it('extracts cached_tokens from usage.prompt_tokens_details', () => {
    expect(extractCachedTokens({
      prompt_tokens_details: { cached_tokens: 500 },
    })).toBe(500);
  });

  it('returns 0 when prompt_tokens_details is missing', () => {
    expect(extractCachedTokens({ prompt_tokens: 100 })).toBe(0);
  });

  it('returns 0 for undefined usage', () => {
    expect(extractCachedTokens(undefined)).toBe(0);
  });

  it('returns 0 for null usage', () => {
    expect(extractCachedTokens(null)).toBe(0);
  });

  it('returns 0 when cached_tokens is 0', () => {
    expect(extractCachedTokens({
      prompt_tokens_details: { cached_tokens: 0 },
    })).toBe(0);
  });

  it('extracts cached tokens from Anthropic-compatible usage', () => {
    expect(extractCachedTokens({ cache_read_input_tokens: 123 })).toBe(123);
  });
});

describe('token usage extraction', () => {
  it('extracts OpenAI-style usage tokens', () => {
    const usage = { prompt_tokens: 10, completion_tokens: 5 };
    expect(extractInputTokens(usage)).toBe(10);
    expect(extractOutputTokens(usage)).toBe(5);
  });

  it('subtracts cached tokens from Anthropic input token mapping', () => {
    const usage = { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 400 } };
    expect(extractUncachedInputTokens(usage)).toBe(600);
  });

  it('extracts Anthropic/OpenCode-compatible usage tokens', () => {
    const usage = { input_tokens: 12, output_tokens: 7 };
    expect(extractInputTokens(usage)).toBe(12);
    expect(extractOutputTokens(usage)).toBe(7);
  });

  it('extracts camelCase usage tokens', () => {
    const usage = { inputTokens: 20, outputTokens: 9 };
    expect(extractInputTokens(usage)).toBe(20);
    expect(extractOutputTokens(usage)).toBe(9);
  });
});
