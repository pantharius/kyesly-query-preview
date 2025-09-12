// Petit formatter SQL "maison" (fallback).
// Tu pourras remplacer par 'sql-formatter' si tu l'ajoutes en dépendance.
function toSnakeCase(id: string): string {
  // Convert camelCase or PascalCase to snake_case without touching existing underscores
  return id
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}

function convertIdentifiersToSnakeCase(sql: string): string {
  // Replace any double-quoted identifier with its snake_case version
  // Example: "createdAt" -> "created_at"
  return sql.replace(/"([^"]+)"/g, (_m, ident) => {
    return '"' + toSnakeCase(ident) + '"';
  });
}

export function formatSql(sql: string): string {
  if (!sql) return sql;
  // First, normalize identifiers to snake_case for display purposes
  let out = convertIdentifiersToSnakeCase(sql);
  // Simplissime: nouvelle ligne après certains mots-clés.
  const keywords = [
    "SELECT",
    "FROM",
    "WHERE",
    "GROUP BY",
    "HAVING",
    "ORDER BY",
    "LIMIT",
    "OFFSET",
    "JOIN",
    "LEFT JOIN",
    "INNER JOIN",
    "RIGHT JOIN",
  ];
  for (const kw of keywords) {
    const re = new RegExp(`\\b${kw}\\b`, "gi");
    out = out.replace(re, `\n${kw}`);
  }

  // indentation grossière sur AND/OR
  out = out.replace(/\b(AND|OR)\b/gi, "\n  $1");

  // Compacte espaces multiples
  out = out
    .replace(/[ \t]+/g, " ")
    .replace(/\n +/g, (m) => m.replace(/ +/g, " "));
  // Trim et normalise retours à la ligne
  out = out
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .trim();

  // Ajoute un point-virgule si absent
  if (!out.trim().endsWith(";")) out += ";";

  return out;
}
