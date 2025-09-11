export function normalizeSelection(expression: string): string {
  const raw = (expression ?? "").trim();

  // Normalize any occurrence of this.db -> db (method/property access)
  // handle `this.db`, `this.db.`, `this.db\n` etc.
  let normalized = raw.replace(/\bthis\.db\b/g, "db").replace(/\bthis\.db\./g, "db.");

  // Ensure expression starts with db.
  if (!/^db\./.test(normalized)) {
    // If user selected starting mid-chain, try to prepend 'db.'
    // only when it's clearly a query builder entry point.
    if (/^(selectFrom|insertInto|updateTable|deleteFrom)\b/.test(normalized)) {
      normalized = `db.${normalized}`;
    }
  }

  // Ensure it ends with .compile()
  const hasCompile = /\.compile\(\)\s*;?\s*$/.test(normalized);
  if (!hasCompile) {
    normalized = `${normalized}.compile()`;
  }

  return normalized;
}
