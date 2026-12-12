import test from 'node:test';
import assert from 'node:assert/strict';
import { getGroqApiKey, parseGroqSseChunk } from './groq';

test('parseGroqSseChunk extracts token deltas and ignores DONE or malformed lines', () => {
  assert.equal(
    parseGroqSseChunk('data: {"choices":[{"delta":{"content":"Severity 1 [1]"}}]}'),
    'Severity 1 [1]'
  );
  assert.equal(parseGroqSseChunk('data: {"choices":[{"delta":{"role":"assistant"}}]}'), null);
  assert.equal(parseGroqSseChunk('data: [DONE]'), null);
  assert.equal(parseGroqSseChunk(': keepalive'), null);
  assert.equal(parseGroqSseChunk('data: {bad json'), null);
});

test('getGroqApiKey ignores blank and placeholder values and accepts real keys', () => {
  const prev = process.env.GROQ_API_KEY;
  try {
    process.env.GROQ_API_KEY = '';
    assert.equal(getGroqApiKey(), null);

    process.env.GROQ_API_KEY = 'MY_GROQ_API_KEY';
    assert.equal(getGroqApiKey(), null);

    process.env.GROQ_API_KEY = 'gsk_example_test_key_123';
    assert.equal(getGroqApiKey(), 'gsk_example_test_key_123');
  } finally {
    if (prev === undefined) {
      delete process.env.GROQ_API_KEY;
    } else {
      process.env.GROQ_API_KEY = prev;
    }
  }
});
