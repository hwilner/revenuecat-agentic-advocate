/**
 * Checks every SQL statement in the repository against the table schemas the
 * repository itself declares.
 *
 * A statement that names a column the table does not have fails at runtime.
 * When the failure sits behind a `catch` that treats it as "the table may not
 * exist yet", the page silently renders without the data it promises, which
 * is how the Learning Journal section of the Evolution Log stayed empty
 * while the repository recorded insights after every interaction.
 *
 * Usage: node --experimental-strip-types tools/check_sql_columns.ts
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

type Source = {
  file: string;
  source: string;
};

type Finding = {
  file: string;
  line: number;
  table: string;
  column: string;
};

type Column = {
  table: string;
  column: string;
};

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SOURCE_DIRECTORIES = ['lib', 'app', 'scripts'];

/** Column types the repository declares. */
const COLUMN_TYPES = new Set([
  'bigint',
  'bigserial',
  'boolean',
  'date',
  'double',
  'int',
  'integer',
  'json',
  'jsonb',
  'numeric',
  'real',
  'serial',
  'text',
  'timestamptz',
  'timestamp',
  'uuid',
]);

/** Lines of a table definition that are constraints rather than columns. */
const TABLE_CONSTRAINT = /^(primary|unique|constraint|foreign|check|exclude)\b/i;

const COLUMN_DEFINITION = /^([a-z_][a-z0-9_]*)\s+([a-z]+)\b/i;

/**
 * Returns every source file of the repository.
 */
export function collectSourceFiles(root: string = REPO_ROOT): string[] {
  const files = [];

  for (const directory of SOURCE_DIRECTORIES) {
    const absolute = join(root, directory);
    let entries;
    try {
      entries = readdirSync(absolute);
    } catch {
      continue;
    }

    for (const entry of entries) {
      const path = join(absolute, entry);
      if (statSync(path).isDirectory()) {
        files.push(...collectFiles(path));
      } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
        files.push(path);
      }
    }
  }

  return files.sort();
}

function collectFiles(directory: string): string[] {
  const files = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      files.push(...collectFiles(path));
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      files.push(path);
    }
  }
  return files;
}

/**
 * Reads the body of a parenthesised block that starts at `start`.
 */
function readBalanced(source: string, start: number): string {
  // The caller passes the position just after the opening parenthesis, so the
  // body starts at depth one.
  let depth = 1;
  let inString = false;

  for (let i = start; i < source.length; i++) {
    const ch = source[i];

    if (inString) {
      if (ch === "'") inString = false;
      continue;
    }
    if (ch === "'") {
      inString = true;
      continue;
    }
    if (ch === '(') depth++;
    if (ch === ')') {
      depth--;
      if (depth === 0) return source.slice(start, i);
    }
  }

  return source.slice(start);
}

/**
 * Reads the table schemas the repository declares.
 *
 * The schemas are taken from the `create table` statements themselves, so the
 * guard cannot drift away from the code it checks.
 */
export function parseSchemas(sources: Source[]): Map<string, Set<string>> {
  const schemas = new Map();

  for (const { source } of sources) {
    const pattern = /create\s+table\s+if\s+not\s+exists\s+([a-z_][a-z0-9_]*)\s*\(/gi;

    let match;
    while ((match = pattern.exec(source)) !== null) {
      const table = match[1].toLowerCase();
      const body = readBalanced(source, match.index + match[0].length);
      const columns = schemas.get(table) ?? new Set();

      for (const line of body.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || TABLE_CONSTRAINT.test(trimmed)) continue;

        const definition = trimmed.match(COLUMN_DEFINITION);
        if (!definition) continue;
        if (!COLUMN_TYPES.has(definition[2].toLowerCase())) continue;

        columns.add(definition[1].toLowerCase());
      }

      schemas.set(table, columns);
    }
  }

  return schemas;
}

/**
 * Splits text on a separator that is not nested in parentheses or a string.
 */
function splitTopLevel(text: string, separator: string): string[] {
  const parts = [];
  let depth = 0;
  let current = '';
  let inString = false;

  for (const ch of text) {
    if (inString) {
      current += ch;
      if (ch === "'") inString = false;
      continue;
    }
    if (ch === "'") {
      inString = true;
      current += ch;
      continue;
    }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === separator && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);

  return parts;
}

/**
 * Returns the bare column names of a select list.
 *
 * Function calls, wildcards and interpolated expressions cannot be checked
 * against the schema and are skipped.
 */
function selectColumns(list: string): string[] {
  const columns = [];

  for (const raw of splitTopLevel(list, ',')) {
    const item = raw.trim().replace(/^distinct\s+/i, '');
    if (!item) continue;
    if (item.includes('${')) continue;
    if (item.includes('(')) continue;
    if (item === '*' || item.endsWith('.*')) continue;

    const withoutAlias = item.split(/\s+as\s+/i)[0].trim();
    const column = (withoutAlias.split('.').pop() ?? withoutAlias).trim().toLowerCase();
    if (!/^[a-z_][a-z0-9_]*$/.test(column)) continue;

    columns.push(column);
  }

  return columns;
}

/**
 * Returns the column names of an insert list.
 */
function insertColumns(list: string): string[] {
  const columns = [];

  for (const raw of splitTopLevel(list, ',')) {
    const column = raw.trim().toLowerCase();
    if (!column || column.includes('${')) continue;
    if (!/^[a-z_][a-z0-9_]*$/.test(column)) continue;

    columns.push(column);
  }

  return columns;
}

/**
 * Returns the column names of an assignment list.
 */
function assignmentColumns(list: string): string[] {
  const columns = [];

  for (const raw of splitTopLevel(list, ',')) {
    const item = raw.trim();
    const separator = item.indexOf('=');
    if (separator === -1) continue;

    const column = item.slice(0, separator).trim().toLowerCase();
    if (!column || column.includes('${')) continue;
    if (!/^[a-z_][a-z0-9_]*$/.test(column)) continue;

    columns.push(column);
  }

  return columns;
}

/**
 * Returns the table a statement reads from or writes to.
 */
function primaryTable(sql: string): string | null {
  const patterns = [
    /insert\s+into\s+([a-z_][a-z0-9_]*)/i,
    /update\s+([a-z_][a-z0-9_]*)\s+set\b/i,
    /from\s+([a-z_][a-z0-9_]*)/i,
  ];

  for (const pattern of patterns) {
    const match = sql.match(pattern);
    if (match) return match[1].toLowerCase();
  }

  return null;
}

/**
 * Returns the columns a statement names, together with the table they belong
 * to.
 */
export function columnsOfStatement(sql: string): Column[] {
  const table = primaryTable(sql);
  if (!table) return [];

  const named = [];

  const select = sql.match(/select\s+([\s\S]*?)\s+from\b/i);
  if (select) named.push(...selectColumns(select[1]));

  const insert = sql.match(/insert\s+into\s+[a-z_][a-z0-9_]*\s*\(([^)]*)\)/i);
  if (insert) named.push(...insertColumns(insert[1]));

  const update = sql.match(/update\s+[a-z_][a-z0-9_]*\s+set\s+([\s\S]*?)(?:\s+where\b|\s+returning\b|$)/i);
  if (update) named.push(...assignmentColumns(update[1]));

  const conflict = sql.match(
    /on\s+conflict\s*\([^)]*\)\s*do\s+update\s+set\s+([\s\S]*?)(?:\s+where\b|\s+returning\b|$)/i,
  );
  if (conflict) named.push(...assignmentColumns(conflict[1]));

  return named.map((column) => ({ table, column }));
}

/**
 * Returns the SQL template literals of a source file.
 */
export function extractSqlStatements(source: string): { sql: string; line: number }[] {
  const statements = [];
  let index = 0;

  while (index < source.length) {
    const start = source.indexOf('`', index);
    if (start === -1) break;

    const end = source.indexOf('`', start + 1);
    if (end === -1) break;

    const text = source.slice(start + 1, end);
    if (/\b(select|insert\s+into|update)\b/i.test(text)) {
      statements.push({ sql: text, line: source.slice(0, start).split('\n').length });
    }
    index = end + 1;
  }

  return statements;
}

/**
 * Checks the repository and returns the unknown columns it finds.
 */
export function checkRepository(files: string[] = collectSourceFiles()): Finding[] {
  const sources = files.map((file) => ({ file, source: readFileSync(file, 'utf8') }));
  const schemas = parseSchemas(sources);
  const findings = [];

  for (const { file, source } of sources) {
    for (const statement of extractSqlStatements(source)) {
      for (const { table, column } of columnsOfStatement(statement.sql)) {
        const columns = schemas.get(table);
        // A table the repository does not declare is out of scope for this
        // guard; it may live in another database.
        if (!columns) continue;
        if (columns.has(column)) continue;

        findings.push({
          file: relative(REPO_ROOT, file),
          line: statement.line,
          table,
          column,
        });
      }
    }
  }

  return findings;
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const findings = checkRepository();

  if (findings.length === 0) {
    console.log('check_sql_columns: every SQL statement matches a declared schema.');
    process.exit(0);
  }

  console.error(`check_sql_columns: found ${findings.length} unknown column(s):`);
  for (const finding of findings) {
    console.error(`  ${finding.file}:${finding.line} ${finding.table}.${finding.column}`);
  }
  process.exit(1);
}
