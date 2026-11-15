import { z } from 'zod';
import { generateObject, generateText } from 'ai';
import type { LanguageModel, ToolSet } from 'ai';

/**
 * Structured result returned by a specialist step.
 *
 * A specialist is asked to finish its reply with a JSON object carrying these
 * fields. The parser below is deliberately tolerant: a model that wraps the
 * object in a Markdown code fence, or adds a sentence of prose around it, still
 * yields a usable result instead of an error.
 */
export type StepResult = {
  text: string;
  artifacts?: unknown;
  evidence?: unknown;
};

/**
 * Removes a Markdown code fence when the text is wrapped in one.
 */
function stripCodeFence(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return fenced ? fenced[1] : raw;
}

/**
 * Finds every top-level JSON object in `text`.
 *
 * Brace counting ignores braces inside string literals, so a value such as
 * `"a { b"` does not end an object early. Objects are returned in the order
 * they appear.
 */
export function extractJsonObjects(text: string): string[] {
  const found: string[] = [];

  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && start !== -1) {
        found.push(text.slice(start, i + 1));
        start = -1;
      }
      if (depth < 0) depth = 0;
    }
  }

  return found;
}

/**
 * Converts a JSON document into a step result, or returns null when the
 * document is not a usable step result.
 */
function toStepResult(json: string): StepResult | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.text !== 'string') return null;

  const result: StepResult = { text: record.text };
  if ('artifacts' in record) result.artifacts = record.artifacts;
  if ('evidence' in record) result.evidence = record.evidence;
  return result;
}

/**
 * Parses the structured result of a specialist step.
 *
 * The reply is inspected from the end backwards, because the instruction asks
 * the specialist to *finish* its reply with the JSON object and an earlier
 * object may well be a tool result rather than the step result. When the reply
 * holds no usable object the raw text is returned unchanged, so a specialist
 * that ignores the instruction still contributes its answer.
 */
export function parseStepResult(raw: string): StepResult {
  const text = raw.trim();
  if (!text) return { text: '' };

  const direct = toStepResult(text);
  if (direct) return direct;

  const candidates = [stripCodeFence(text), ...extractJsonObjects(text)];
  for (let i = candidates.length - 1; i >= 0; i--) {
    const result = toStepResult(candidates[i]);
    if (result) return result;
  }

  return { text };
}

/**
 * Runs a step against an explicit model and returns its structured result.
 *
 * A step that owns tools needs an API that can call them. `generateObject`
 * renders its schema as a single tool call and drops any tool set it is given
 * (`ai@4` ignores the `tools` option entirely), so a tool-using step runs
 * through `generateText`, which executes the tool loop, and the structured
 * result is recovered from the final reply.
 *
 * The model is a parameter rather than a model name so the execution path can
 * be exercised without reaching a provider.
 */
export async function runStepWithModel(
  model: LanguageModel,
  args: {
    system: string;
    task: string;
    context: string;
    tools?: ToolSet;
  },
): Promise<{ text: string; meta: unknown }> {
  const schema = z.object({
    text: z.string(),
    artifacts: z.any().optional(),
    evidence: z.any().optional(),
  });

  const prompt = `Context (shared memory):\n${args.context}\n\nYour task:\n${args.task}\n\nReturn a concise result with artifacts/evidence if relevant. Remember: you are Revvy. Write in Revvy's voice.`;

  if (args.tools && Object.keys(args.tools).length > 0) {
    const { text, toolCalls, toolResults } = await generateText({
      model,
      system: args.system,
      prompt: `${prompt}\n\nWhen you are done, finish your reply with a single JSON object with the keys "text" (required), "artifacts" and "evidence" (optional).`,
      tools: args.tools,
      maxSteps: 5,
    });

    const parsed = parseStepResult(text);
    return {
      text: parsed.text,
      meta: {
        ...parsed,
        tool_calls: toolCalls.length,
        tool_results: toolResults.length,
      },
    };
  }

  const { object } = await generateObject({
    model,
    system: args.system,
    prompt,
    schema,
  });

  return { text: object.text, meta: object };
}
