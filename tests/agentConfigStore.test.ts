import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { writeAgentConfig, type SqlExecutor } from '../lib/agentConfigStore.ts';

/**
 * Builds an executor that records the statements it runs.
 */
function recordingExecutor(rows: unknown[]): {
  execute: SqlExecutor;
  statements: string[];
} {
  const statements: string[] = [];

  const execute = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    statements.push(strings.join('?'));
    return rows;
  }) as unknown as SqlExecutor;

  return { execute, statements };
}

test('the configuration write is an upsert that returns the row it wrote', async () => {
  const { execute, statements } = recordingExecutor([{ system_prompt_addendum: 'new' }]);

  const written = await writeAgentConfig(execute, {
    systemPromptAddendum: 'new',
    positioning: 'sharp',
    editor: 'self-improvement-engine',
  });

  assert.equal(written, true);
  assert.equal(statements.length, 1);
  assert.match(statements[0], /insert into agent_config/i);
  assert.match(statements[0], /on conflict \(id\) do update/i);
  assert.match(statements[0], /returning/i);
});

test('a configuration write that touched no row is reported as not written', async () => {
  const { execute } = recordingExecutor([]);

  const written = await writeAgentConfig(execute, {
    systemPromptAddendum: 'new',
    positioning: 'sharp',
    editor: 'self-improvement-engine',
  });

  assert.equal(written, false);
});

test('the self-improvement cycle checks that the configuration was written', () => {
  const source = readFileSync(new URL('../lib/learning.ts', import.meta.url), 'utf8');

  assert.ok(source.includes('writeAgentConfig('), 'the cycle must write the configuration');
  assert.ok(
    source.includes('if (!written) {'),
    'the cycle must not report an improvement it did not apply',
  );
  assert.ok(
    /if \(!written\) \{[\s\S]*?improved: false/.test(source),
    'a failed write must not be reported as an improvement',
  );
});

test('the insights are only marked as applied after the configuration was written', () => {
  const source = readFileSync(new URL('../lib/learning.ts', import.meta.url), 'utf8');

  const writeIndex = source.indexOf('writeAgentConfig(');
  const markIndex = source.indexOf('update learning_journal set applied = true');

  assert.ok(writeIndex !== -1 && markIndex !== -1);
  assert.ok(
    writeIndex < markIndex,
    'the insights must be marked as applied after the configuration was written',
  );
});
