import * as path from "node:path";
import * as vscode from "vscode";
import type { ExtensionConfig } from "./config";

let tsnodeRegistered = false;

/**
 * Enregistre ts-node pour autoriser require/import de fichiers .ts du workspace
 * sans strict type-check (transpile-only : rapide, suffisant pour charger `db`).
 */
function ensureTsNodeRegistered(tsconfigPath?: string) {
  if (tsnodeRegistered) {
    return;
  }

  // Résolution relative au workspace
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const project = tsconfigPath
    ? path.isAbsolute(tsconfigPath)
      ? tsconfigPath
      : root
      ? path.join(root, tsconfigPath)
      : tsconfigPath
    : undefined;

  // Dynamique pour éviter de lier l’extension si non installé
  // @ts-ignore
  try {
    require("ts-node").register({
      transpileOnly: true,
      project,
      compilerOptions: {
        module: "commonjs",
      },
    });
  } catch (err) {
    console.error(err);
  }

  tsnodeRegistered = true;
}

/**
 * Charge l’export Kysely (db) depuis le fichier schemaPath.
 * Supporte export default et named export.
 */
export async function loadDbFromSchema(cfg: ExtensionConfig): Promise<unknown> {
  ensureTsNodeRegistered(cfg.tsconfigPath);

  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!root) {
    throw new Error("No workspace folder open.");
  }

  const absPath = path.isAbsolute(cfg.schemaPath)
    ? cfg.schemaPath
    : path.join(root, cfg.schemaPath);

  // IMPORTANT: clear cache si re-loads pendant la session
  delete require.cache[require.resolve(absPath)];

  const mod = require(absPath);
  const db =
    mod?.[cfg.dbExportName] ??
    mod?.default ??
    (() => {
      throw new Error(
        `Export '${cfg.dbExportName}' not found in '${cfg.schemaPath}'.`
      );
    })();

  return db;
}
