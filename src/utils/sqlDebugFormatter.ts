import { format as sqlFormat } from 'sql-formatter';

export type SqlAndParams = { sql: string; parameters: any[] | Record<string, any> };

function toSqlLiteral(val: any): string {
  if (val === null || typeof val === 'undefined') return 'null';
  const t = typeof val;
  if (t === 'number') return Number.isFinite(val) ? String(val) : 'null';
  if (t === 'boolean') return val ? 'true' : 'false';
  if (t === 'string') return `'${val.replace(/'/g, "''")}'`;
  if (val instanceof Date) return `'${val.toISOString().replace(/'/g, "''")}'`;
  try {
    return `'${JSON.stringify(val).replace(/'/g, "''")}'`;
  } catch {
    return `'${String(val).replace(/'/g, "''")}'`;
  }
}

/**
 * Replace placeholders in SQL with parameter values.
 * - Supports numeric placeholders: $1, $2, ... and '?'
 * - Supports named placeholders: $paramName
 * - Strings are quoted, numbers/booleans are not; undefined -> null
 */
export function formatSqlWithParams(input: SqlAndParams): string {
  let { sql, parameters } = input || ({} as SqlAndParams);
  sql = String(sql ?? '');
  const params = parameters as any;

  // Helper to fetch value by numeric index or name
  const getNumeric = (i: number) => (Array.isArray(params) ? params[i] : undefined);
  const getNamed = (name: string) => (!Array.isArray(params) && params ? params[name] : undefined);

  let out = sql;

  // 1) Replace numeric placeholders like $1, $2 ...
  // To avoid $1 in $10, replace in descending order of index discovered in SQL
  const numericMatches = Array.from(out.matchAll(/\$(\d+)/g));
  if (numericMatches.length) {
    const uniqueIdx = Array.from(new Set(numericMatches.map((m) => Number(m[1])))).sort((a, b) => b - a);
    for (const n of uniqueIdx) {
      const re = new RegExp(String.raw`\$${n}(?!\d)`, 'g');
      out = out.replace(re, toSqlLiteral(getNumeric(n - 1)));
    }
  }

  // 2) Replace positional '?' placeholders in order
  if (/\?/.test(out) && Array.isArray(params)) {
    let idx = 0;
    out = out.replace(/\?/g, () => toSqlLiteral(params[idx++]));
  }

  // 3) Replace named placeholders like $name (but not $1 numeric)
  // Match $ followed by a letter or underscore, then any word chars or $
  out = out.replace(/\$([A-Za-z_][\w$]*)/g, (m, name: string) => {
    // If it's also a numeric-like name, keep original
    if (/^\d+$/.test(name)) return m;
    return toSqlLiteral(getNamed(name));
  });

  return out;
}

/** Pretty format SQL using sql-formatter. */
export function formatSqlPretty(sql: string): string {
  try {
    return sqlFormat(String(sql ?? ''));
  } catch {
    return String(sql ?? '');
  }
}

