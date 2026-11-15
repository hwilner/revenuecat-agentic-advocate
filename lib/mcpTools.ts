import { tool, type ToolSet } from 'ai';

/**
 * Shape of a tool as returned by the MCP client of `@ai-sdk/mcp`.
 *
 * The fields are optional because the client is a separate package whose tool
 * shape is not tied to the AI SDK version pinned by this repository.
 */
type McpTool = {
  description?: string;
  inputSchema?: unknown;
  execute?: (args: any, options: any) => unknown;
  type?: string;
};

/**
 * Globally registered markers the AI SDK uses to recognise a schema and a
 * validator. The MCP client of the newer AI SDK generation only carries the
 * first one.
 */
const SCHEMA_SYMBOL = Symbol.for('vercel.ai.schema');
const VALIDATOR_SYMBOL = Symbol.for('vercel.ai.validator');

/**
 * Wraps the JSON schema of an MCP tool so the pinned AI SDK can use it.
 *
 * The AI SDK distinguishes a *schema* (which describes the arguments) from a
 * *validator* (which checks them) and marks both with globally registered
 * symbols. The schema object of the MCP client only carries the first marker,
 * so the pinned AI SDK falls back to treating the schema as a Zod schema and
 * fails with "zodSchema.safeParse is not a function".
 */
function toAiSdkSchema(mcpSchema: unknown): any {
  const source = (mcpSchema ?? {}) as {
    jsonSchema?: unknown;
    validate?: (value: unknown) => unknown;
  };

  const jsonSchema =
    source.jsonSchema && typeof source.jsonSchema === 'object'
      ? source.jsonSchema
      : { type: 'object', properties: {}, additionalProperties: false };

  return {
    [SCHEMA_SYMBOL]: true,
    [VALIDATOR_SYMBOL]: true,
    jsonSchema,
    validate: (value: unknown) => {
      // The MCP server validates the arguments itself, so a validator that
      // cannot be reused here must not reject the call.
      if (typeof source.validate !== 'function') return { success: true, value };

      try {
        const result = source.validate(value) as { value?: unknown } | undefined;
        const validated =
          result && typeof result === 'object' && 'value' in result ? result.value : value;
        return { success: true, value: validated };
      } catch (error) {
        return { success: false, error };
      }
    },
  };
}

/**
 * Converts the tools returned by the MCP client into tools the AI SDK pinned
 * by this repository is able to execute.
 *
 * `@ai-sdk/mcp` is built for a later generation of the AI SDK than the `ai`
 * package used here: it returns *dynamic* tools whose schema lives in
 * `inputSchema`, while `ai@4` accepts function tools whose schema lives in
 * `parameters` and rejects every other tool type with
 * "Unsupported tool type: dynamic". The schema is therefore moved to the
 * field the pinned version reads and the newer generation's type marker is
 * dropped.
 */
export function toExecutableTools(mcpTools: Record<string, McpTool>): ToolSet {
  const converted: ToolSet = {};

  for (const [name, mcpTool] of Object.entries(mcpTools)) {
    converted[name] = tool({
      description: mcpTool.description,
      parameters: toAiSdkSchema(mcpTool.inputSchema),
      execute: mcpTool.execute as any,
    });
  }

  return converted;
}
