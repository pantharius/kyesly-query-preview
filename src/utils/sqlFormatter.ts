// Petit formatter SQL "maison" (fallback).
// Tu pourras remplacer par 'sql-formatter' si tu l'ajoutes en dépendance.
export function formatSql(sql: string): string {
  if (!sql) return sql;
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
  let out = sql;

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
