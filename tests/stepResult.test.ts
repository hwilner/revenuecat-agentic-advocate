import test from 'node:test';
import assert from 'node:assert/strict';

import { extractJsonObjects, parseStepResult } from '../lib/stepRunner.ts';

test('parses a plain JSON object', () => {
  const result = parseStepResult('{"text":"Shipped it.","artifacts":[1,2],"evidence":"e"}');
  assert.equal(result.text, 'Shipped it.');
  assert.deepEqual(result.artifacts, [1, 2]);
  assert.equal(result.evidence, 'e');
});

test('parses a JSON object wrapped in a Markdown code fence', () => {
  const result = parseStepResult('```json\n{"text":"Shipped it."}\n```');
  assert.equal(result.text, 'Shipped it.');
});

test('parses a JSON object surrounded by prose', () => {
  const raw = 'Here is my result:\n{"text":"Shipped it."}\nHope that helps.';
  const result = parseStepResult(raw);
  assert.equal(result.text, 'Shipped it.');
});

test('keeps braces that appear inside string values', () => {
  const result = parseStepResult('{"text":"the snippet is { not: json }","evidence":null}');
  assert.equal(result.text, 'the snippet is { not: json }');
  assert.equal(result.evidence, null);
});

test('prefers the last JSON object when an earlier one is a tool result', () => {
  const raw = [
    'Tool output: {"status":"ok","text":"tool text"}',
    'My answer: {"text":"the step answer"}',
  ].join('\n');
  const result = parseStepResult(raw);
  assert.equal(result.text, 'the step answer');
});

test('falls back to the raw text when the reply holds no JSON', () => {
  const result = parseStepResult('I could not produce a JSON object.');
  assert.equal(result.text, 'I could not produce a JSON object.');
  assert.equal(result.artifacts, undefined);
});

test('falls back to the raw text when the JSON is malformed', () => {
  const raw = '{"text":"unterminated';
  assert.equal(parseStepResult(raw).text, raw);
});

test('falls back to the raw text when the JSON object has no text field', () => {
  const raw = '{"summary":"no text field"}';
  assert.equal(parseStepResult(raw).text, raw);
});

test('returns an empty result for an empty reply', () => {
  assert.deepEqual(parseStepResult('   '), { text: '' });
});

test('extracts every top-level JSON object', () => {
  const objects = extractJsonObjects('{"a":1} then {"b":2}');
  assert.deepEqual(objects, ['{"a":1}', '{"b":2}']);
});

test('does not treat a brace inside a string as the end of an object', () => {
  assert.deepEqual(extractJsonObjects('{"a":"}"}'), ['{"a":"}"}']);
});
