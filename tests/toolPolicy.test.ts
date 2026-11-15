import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { tool } from 'ai';
import { z } from 'zod';

import {
  APPLICATION_WRITE_TOOLS,
  EXTERNAL_WRITE_TOOLS,
  READ_ONLY_TOOLS,
  filterExternalWriteTools,
  isClassifiedTool,
  isExternalWriteTool,
} from '../lib/toolPolicy.ts';

/**
 * Reads the names of the tools a tool set literal defines.
 */
function toolNamesIn(source: string, literal: string): string[] {
  const start = source.indexOf(`const ${literal}: ToolSet = {`);
  assert.notEqual(start, -1, `the route must define ${literal}`);

  const body = source.slice(start);
  const names = [...body.matchAll(/^\s{4}([a-z_]+): tool\(\{/gm)].map((match) => match[1]);
  return names;
}

const routeSource = readFileSync(
  new URL('../app/api/agent/route.ts', import.meta.url),
  'utf8',
);

test('external write tools are removed without an upgrade token', () => {
  const tools = {
    post_tweet: tool({ description: 'post', parameters: z.object({}), execute: async () => ({}) }),
    search_twitter: tool({ description: 'search', parameters: z.object({}), execute: async () => ({}) }),
  };

  const filtered = filterExternalWriteTools(tools as never, false);
  assert.deepEqual(Object.keys(filtered), ['search_twitter']);
});

test('external write tools are kept once an upgrade token was validated', () => {
  const tools = {
    post_tweet: tool({ description: 'post', parameters: z.object({}), execute: async () => ({}) }),
    search_twitter: tool({ description: 'search', parameters: z.object({}), execute: async () => ({}) }),
  };

  const filtered = filterExternalWriteTools(tools as never, true);
  assert.deepEqual(Object.keys(filtered), ['post_tweet', 'search_twitter']);
});

test('every tool the agent can call is classified', () => {
  const names = [
    ...toolNamesIn(routeSource, 'publishingTools'),
    ...toolNamesIn(routeSource, 'socialTools'),
  ];

  assert.ok(names.length > 0, 'the route must define tools');
  for (const name of names) {
    assert.equal(isClassifiedTool(name), true, `${name} is not classified in lib/toolPolicy.ts`);
  }
});

test('the route applies the gate to the step tools and to the final tools', () => {
  assert.ok(
    routeSource.includes('filterExternalWriteTools(stepTools, tokenValidated)'),
    'the specialist steps must be gated',
  );
  assert.ok(
    routeSource.includes('filterExternalWriteTools({ ...publishingTools, ...socialTools }, tokenValidated)'),
    'the final answer step must be gated',
  );
});

test('the classified sets do not overlap', () => {
  const all = [
    ...EXTERNAL_WRITE_TOOLS,
    ...READ_ONLY_TOOLS,
    ...APPLICATION_WRITE_TOOLS,
  ];
  assert.equal(new Set(all).size, all.length, 'a tool is classified twice');
});

test('the tools that act on a third-party service are the external write tools', () => {
  const names = [
    ...toolNamesIn(routeSource, 'publishingTools'),
    ...toolNamesIn(routeSource, 'socialTools'),
  ];

  for (const name of names) {
    const external = isExternalWriteTool(name);
    if (external) {
      assert.equal(READ_ONLY_TOOLS.has(name), false, `${name} is both read-only and external`);
    }
  }

  // Every third-party tool of the route must be gated.
  assert.equal(EXTERNAL_WRITE_TOOLS.has('post_tweet'), true);
  assert.equal(EXTERNAL_WRITE_TOOLS.has('create_github_issue'), true);
  assert.equal(EXTERNAL_WRITE_TOOLS.has('send_slack_message'), true);
  assert.equal(EXTERNAL_WRITE_TOOLS.has('create_code_sample'), true);
});
