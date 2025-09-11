import { format } from "sql-formatter";

export function formatSqlPretty(sql: string): string {
  try {
    return format(sql, {
      language: "postgresql", // safe par défaut; n’influe pas la compilation
      keywordCase: "upper",
      linesBetweenQueries: 1,
    });
  } catch {
    // Au pire on renvoie le SQL brut
    return sql;
  }
}
