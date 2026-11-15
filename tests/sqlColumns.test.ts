import test from 'node:test';
import assert from 'node:assert/strict';

import {
  checkRepository,
  columnsOfStatement,
  extractSqlStatements,
  parseSchemas,
} from '../tools/check_sql_columns.ts';

const SCHEMAS = new Map([
  [
    'learning_journal',
    new Set(['id', 'created_at', 'kind', 'insight', 'source_run_id', 'confidence', 'applied']),
  ],
]);

test('a select of an existing column is accepted', () => {
  const named = columnsOfStatement(
    'select id, created_at, source_run_id as run_id, insight, kind as category, applied from learning_journal',
  );
  assert.deepEqual(named, [
    { table: 'learning_journal', column: 'id' },
    { table: 'learning_journal', column: 'created_at' },
    { table: 'learning_journal', column: 'source_run_id' },
    { table: 'learning_journal', column: 'insight' },
    { table: 'learning_journal', column: 'kind' },
    { table: 'learning_journal', column: 'applied' },
  ]);
});

test('a select of a column the table does not have is reported', () => {
  const named = columnsOfStatement(
    'select id, run_id, insight, category, applied from learning_journal',
  );
  const unknown = named.filter(
    ({ column }) => !SCHEMAS.get('learning_journal')!.has(column),
  );
  assert.deepEqual(unknown, [
    { table: 'learning_journal', column: 'run_id' },
    { table: 'learning_journal', column: 'category' },
  ]);
});

test('function calls and wildcards are not treated as columns', () => {
  const named = columnsOfStatement(
    'select count(*)::text as count, *, kind from learning_journal',
  );
  assert.deepEqual(named, [{ table: 'learning_journal', column: 'kind' }]);
});

test('the schemas are read from the create table statements', () => {
  const source = `
    create table if not exists widget (
      id bigserial primary key,
      label text not null,
      weight real not null default 0,
      primary key (id)
    );
  `;
  const schemas = parseSchemas([{ file: 'x.ts', source }]);
  assert.ok(schemas.has('widget'));
  assert.ok(schemas.get('widget')!.has('label'));
  assert.ok(schemas.get('widget')!.has('weight'));
  assert.ok(schemas.get('widget')!.has('id'));
});

test('every SQL statement of the repository matches a declared schema', () => {
  const findings = checkRepository();
  assert.deepEqual(findings, [], 'the SQL statements must match the declared schemas');
});

test('the guard reads the SQL templates of the source files', () => {
  const statements = extractSqlStatements(
    'const a = sql`select id from widgets`;\nconst b = 1;\n',
  );
  assert.equal(statements.length, 1);
  assert.equal(statements[0].sql, 'select id from widgets');
  assert.equal(statements[0].line, 1);
});
