import * as path from "path";
import * as fs from "fs/promises";
import * as vscode from "vscode";

const DEFAULT_CANDIDATES = [
  "db/schema.ts",
  "db/schema/index.ts",
  "src/db/schema.ts",
  "src/db/schema/index.ts",
];

export async function findKyselySchemaPath(
  workspaceFolder: string
): Promise<string | null> {
  // 1) Option config utilisateur (kysely.schemaPath)
  const configured = vscode.workspace
    .getConfiguration("kysely")
    .get<string>("schemaPath");
  if (configured) {
    const abs = path.isAbsolute(configured)
      ? configured
      : path.join(workspaceFolder, configured);
    try {
      const st = await fs.stat(abs);
      if (st.isFile()) return abs;
    } catch {
      // continue to candidates below
    }
  }

  const candidates = DEFAULT_CANDIDATES.map((p) =>
    path.join(workspaceFolder, p)
  );

  for (const candidate of candidates) {
    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile()) return candidate;
    } catch {
      // ignore
    }
  }
  return null;
}
