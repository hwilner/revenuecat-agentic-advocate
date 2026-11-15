import test from 'node:test';
import assert from 'node:assert/strict';

import type { LanguageModel } from 'ai';

import { runStepWithModel } from '../lib/stepRunner.ts';
import { toExecutableTools } from '../lib/mcpTools.ts';

/**
 * Mirrors the schema object that `@ai-sdk/mcp` attaches to its tools: the JSON
 * schema plus a validator, marked with the symbol the AI SDK looks for.
 */
function mcpSchema(jsonSchema: Record<string, unknown>) {
  return {
    [Symbol.for('vercel.ai.schema')]: true,
    jsonSchema,
    validate: (value: unknown) => ({ success: true, value }),
  };
}

/**
 * Builds a language model double that replays the given responses, so the tool
 * loop of the AI SDK can be exercised without reaching a provider.
 */
function mockModel(responses: Record<string, unknown>[]) {
  const calls: any[] = [];
  let step = 0;

  const model = {
    specificationVersion: 'v1',
    provider: 'mock',
    modelId: 'mock-model',
    defaultObjectGenerationMode: 'json',
    async doGenerate(options: any) {
      calls.push(options);
      step += 1;

      const response = responses[Math.min(step, responses.length) - 1];
      return {
        rawCall: { rawPrompt: null, rawSettings: {} },
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        response: { id: `resp-${step}`, timestamp: new Date(), modelId: 'mock-model' },
        ...response,
      };
    },
    async doStream() {
      throw new Error('doStream is not used by runStep');
    },
  };

  return { model: model as unknown as LanguageModel, calls };
}

test('a specialist step executes the tools it is given', async () => {
  const executed: unknown[] = [];
  const mcpTools = {
    mcp_RC_list_apps: {
      // `@ai-sdk/mcp` returns dynamic tools; the pinned AI SDK rejects that
      // type, which is what the adapter in `lib/mcpTools.ts` takes care of.
      type: 'dynamic',
      description: 'List the apps of a RevenueCat project.',
      inputSchema: mcpSchema({
        type: 'object',
        properties: { project_id: { type: 'string' } },
        required: ['project_id'],
        additionalProperties: false,
      }),
      execute: async (args: unknown) => {
        executed.push(args);
        return { apps: [] };
      },
    },
  };

  const { model, calls } = mockModel([
    {
      finishReason: 'tool-calls',
      toolCalls: [
        {
          toolCallType: 'function',
          toolCallId: 'call-1',
          toolName: 'mcp_RC_list_apps',
          args: '{"project_id":"proj_1"}',
        },
      ],
    },
    { finishReason: 'stop', text: '{"text":"No apps yet."}' },
  ]);

  const result = await runStepWithModel(model, {
    system: 'You are a specialist.',
    task: 'List the apps',
    context: '',
    tools: toExecutableTools(mcpTools),
  });

  assert.equal(executed.length, 1, 'the tool must have been executed');
  assert.deepEqual(executed[0], { project_id: 'proj_1' });
  assert.equal(result.text, 'No apps yet.');

  // The tool must reach the model as a function tool with a JSON schema.
  const advertised = (calls[0].mode as any).tools as any[];
  assert.equal(advertised.length, 1);
  assert.equal(advertised[0].type, 'function');
  assert.equal(advertised[0].name, 'mcp_RC_list_apps');
  assert.deepEqual(advertised[0].parameters, {
    type: 'object',
    properties: { project_id: { type: 'string' } },
    required: ['project_id'],
    additionalProperties: false,
  });
});

test('the adapter strips the tool type of the newer AI SDK generation', () => {
  const converted = toExecutableTools({
    mcp_RC_list_apps: {
      type: 'dynamic',
      description: 'List the apps of a RevenueCat project.',
      inputSchema: mcpSchema({ type: 'object', properties: {} }),
      execute: async () => ({}),
    },
  });

  assert.equal((converted.mcp_RC_list_apps as any).type, undefined);
  assert.equal((converted.mcp_RC_list_apps as any).description, 'List the apps of a RevenueCat project.');
});

test('a specialist step without tools returns the structured result', async () => {
  const { model, calls } = mockModel([
    { finishReason: 'stop', text: '{"text":"A plain answer.","artifacts":["a"]}' },
  ]);

  const result = await runStepWithModel(model, {
    system: 'You are a specialist.',
    task: 'Explain the architecture',
    context: '',
  });

  assert.equal(result.text, 'A plain answer.');
  assert.deepEqual((result.meta as any).artifacts, ['a']);
  assert.equal((calls[0].mode as any).tools, undefined, 'no tools must be advertised');
});
