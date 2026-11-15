import { z } from 'zod';
import { generateObject } from 'ai';
import { openai } from '@ai-sdk/openai';
import { getEnv } from './env';

export type GuardrailsDecision = {
  allowed: boolean;
  requiresUpgrade: boolean;
  allowWrites: boolean;
  needsExternalWrite: boolean;
  reason: string;
};

const WorkScope = `
You are a RevenueCat-focused multi-agent system. You are LIMITED to:
- RevenueCat technical content (tutorials, guides, code snippets) and validation.
- Growth experiments related to RevenueCat (SEO/distribution/landing pages/CTAs for RevenueCat content).
- Product feedback about RevenueCat developer experience (friction, clustering, fixes).
- Community/DevRel responses about RevenueCat.
- Interacting with RevenueCat via RevenueCat MCP tools to inspect or modify subscription configuration.
- Interview mode: explain and demo the system, and NEVER fabricate. Ask for evidence or state uncertainty.
- Application support for the RevenueCat role: author a public application letter and publish it to a public URL.
- Create a public portfolio page that links to generated artifacts and evidence.
- Meta questions about the agent itself: introductions, self-descriptions, capability demos, architecture explanations, how the agent works, greetings, and any question that helps evaluate or interview the agent.
- Questions about RevenueCat's values, culture, team, mission, or company philosophy (Customer Obsession, Always Be Shipping, Own It, Balance).
- Writing blog posts, tweets, social media content, or any content related to RevenueCat, app subscriptions, or agentic AI in the context of app development.

Out-of-scope examples (require upgrade token): general coding help unrelated to RevenueCat, crypto trading bots,
medical/legal advice, hacking, unrelated marketing for other products, or anything not connected to RevenueCat.
`;

/**
 * Uses the LLM to classify if a user request is in-scope.
 * This is stricter than keyword checks and is designed for interview-grade behavior.
 */
export async function evaluateGuardrails(prompt: string): Promise<GuardrailsDecision> {
  const env = getEnv();

  if (!env.GUARDRAILS_ENABLED) {
    return {
      allowed: true,
      requiresUpgrade: false,
      allowWrites: false,
      needsExternalWrite: false,
      reason: 'Guardrails disabled by env.',
    };
  }

  const schema = z.object({
    in_scope: z.boolean().describe('True only if request is within the allowed RevenueCat work scope.'),
    needs_write: z
      .boolean()
      .describe('True ONLY if the request explicitly asks to modify RevenueCat subscription configuration via MCP tools (create/update/delete entitlements, offerings, products). Writing content, blog posts, tweets, application letters, publishing artifacts, and portfolio pages are NOT write operations — set needs_write=false for those.'),
    needs_external_write: z
      .boolean()
      .describe('True if the request asks the agent to act on a third-party service with the owner\'s credentials: posting to Twitter/X, creating or commenting on a GitHub issue, creating a public GitHub gist, sending a Slack message, or scheduling content for later publication. Writing the content itself is NOT an external write — only performing the action is.'),
    reason: z.string().describe('One sentence justification.'),
  });

  try {
    const { object } = await generateObject({
      model: openai(env.OPENAI_MODEL),
      system:
        `You are a policy classifier.\n\nWORK SCOPE:\n${WorkScope}\n\nRules:\n- If the request is about the agent itself (introductions, demos, how it works, greetings), set in_scope=true and needs_write=false.\n- If the request is about writing content (blog posts, tweets, letters, application letters) related to RevenueCat or agentic AI, set in_scope=true and needs_write=false.\n- If the request is about publishing content to the portfolio or application-letter page, set in_scope=true and needs_write=false.\n- If the request is clearly unrelated to RevenueCat, app development, or the agent system, set in_scope=false.\n- When in doubt for interview or demo-style questions, lean toward in_scope=true.\n- ONLY set needs_write=true if the request explicitly asks to modify RevenueCat subscription data via MCP tools (e.g., create/update/delete entitlements, offerings, or products in RevenueCat).\n- Content generation, publishing, and interviews should NEVER require needs_write=true.`,
      prompt: `Classify this user request:\n\n${prompt}`,
      schema,
    });

    if (!object.in_scope) {
      return {
        allowed: false,
        requiresUpgrade: true,
        allowWrites: false,
        needsExternalWrite: false,
        reason: object.reason,
      };
    }

    // In scope. A third-party action needs an upgrade token just like a
    // RevenueCat write does, because both spend the owner's credentials.
    return {
      allowed: true,
      requiresUpgrade: object.needs_write || object.needs_external_write,
      allowWrites: object.needs_write,
      needsExternalWrite: object.needs_external_write,
      reason: object.reason,
    };
  } catch (e) {
    // If guardrails cannot be evaluated, fail closed (requires upgrade).
    return {
      allowed: false,
      requiresUpgrade: true,
      allowWrites: false,
      needsExternalWrite: false,
      reason: 'Guardrails classifier failed; defaulting to require upgrade token.',
    };
  }
}
