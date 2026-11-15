import type { ToolSet } from 'ai';

/**
 * Tools that change state outside this application.
 *
 * They act on a third-party service (Twitter/X, GitHub, Slack) with the
 * owner's credentials, so they are only exposed once an upgrade token has
 * been validated. `INSTRUCTIONS.md` states the same rule: "if a user
 * requests extra/out-of-scope work (or write actions), the system generates a
 * single-use token and sends it to you via Telegram".
 *
 * Tools that only write to this application's own database are not listed:
 * publishing an artifact is deliberately token-free, because the guardrails
 * policy treats content generation as in scope.
 */
export const EXTERNAL_WRITE_TOOLS = new Set<string>([
  'post_tweet',
  'post_thread',
  'create_github_issue',
  'comment_on_issue',
  'create_code_sample',
  'send_slack_message',
  'send_product_feedback',
  'send_weekly_report',
  'schedule_content',
  // A weekly plan schedules content for later publication on Twitter/X and
  // GitHub, so it spends the owner's credentials just like `schedule_content`.
  'generate_weekly_plan',
]);

/**
 * Tools that only read, and are therefore always available.
 */
export const READ_ONLY_TOOLS = new Set<string>([
  'search_twitter',
  'get_mentions',
  'search_github_issues',
  'search_revenuecat_issues',
  'list_scheduled_content',
  'get_kpi_summary',
]);

/**
 * Tools that write to this application's own database.
 *
 * They are not gated: publishing an artifact is deliberately token-free,
 * because the guardrails policy treats content generation as in scope, and
 * the self-edit tool checks the token itself before it writes.
 */
export const APPLICATION_WRITE_TOOLS = new Set<string>([
  'publish_public_artifact',
  'update_agent_config',
  'log_growth_experiment',
]);

/**
 * Returns true when the named tool acts on a third-party service.
 */
export function isExternalWriteTool(name: string): boolean {
  return EXTERNAL_WRITE_TOOLS.has(name);
}

/**
 * Returns true when the named tool is classified.
 *
 * Every tool the agent can call must land in exactly one of the three
 * categories, so that a new tool cannot be added without deciding what it
 * does.
 */
export function isClassifiedTool(name: string): boolean {
  return (
    EXTERNAL_WRITE_TOOLS.has(name) ||
    READ_ONLY_TOOLS.has(name) ||
    APPLICATION_WRITE_TOOLS.has(name)
  );
}

/**
 * Removes the tools that change state outside this application unless an
 * upgrade token has been validated.
 *
 * The tools are removed rather than disabled so the model cannot attempt a
 * side effect it is not allowed to perform. The guardrails classifier asks
 * for the token up front, so a request that needs one is told about it
 * before the agent starts working.
 */
export function filterExternalWriteTools(tools: ToolSet, tokenValidated: boolean): ToolSet {
  if (tokenValidated) return tools;

  const filtered: ToolSet = {};
  for (const [name, tool] of Object.entries(tools)) {
    if (!isExternalWriteTool(name)) filtered[name] = tool;
  }
  return filtered;
}
