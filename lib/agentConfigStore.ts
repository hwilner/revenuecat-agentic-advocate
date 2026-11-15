/**
 * Storage of the agent configuration.
 *
 * The module takes the database executor as an argument, so the write can be
 * exercised without a database.
 */

/**
 * A tagged template that runs a statement and returns its rows.
 */
export type SqlExecutor = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<unknown[]>;

/**
 * Writes the configuration the self-improvement cycle produced.
 *
 * The table holds a single row (id = 1) that nothing creates on a fresh
 * database, so a plain `UPDATE` matches zero rows: the improvement would be
 * dropped while the cycle still reported it as applied and marked the
 * insights as used. The write is therefore an upsert, and the returned row
 * proves that it landed.
 *
 * Returns false when the write touched no row, so the caller can keep the
 * insights unapplied and try again.
 */
export async function writeAgentConfig(
  execute: SqlExecutor,
  args: {
    systemPromptAddendum: string;
    positioning: string;
    editor: string;
  },
): Promise<boolean> {
  const rows = await execute`
    insert into agent_config (id, system_prompt_addendum, positioning, last_editor, constraint_check)
    values (
      1,
      ${args.systemPromptAddendum},
      ${args.positioning},
      ${args.editor},
      ${JSON.stringify({
        invariant: 'guardrails-and-token-gating-not-editable',
      })}::jsonb
    )
    on conflict (id) do update set
      system_prompt_addendum = excluded.system_prompt_addendum,
      positioning = excluded.positioning,
      last_editor = excluded.last_editor,
      constraint_check = excluded.constraint_check,
      updated_at = now()
    returning system_prompt_addendum
  `;

  return rows.length === 1;
}
