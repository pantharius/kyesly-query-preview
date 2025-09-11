import * as vscode from "vscode";

export type ExtensionConfig = {
  /**
   * Module (TS/JS) qui exporte la Kysely instance (ex: ./src/db/map.ts).
   * Chemin relatif au workspace root.
   */
  schemaPath: string;
  /**
   * Nom de l'export par défaut: "db".
   */
  dbExportName: string;
  /**
   * Chemin d’un tsconfig si nécessaire (pour ts-node).
   */
  tsconfigPath?: string;
  /**
   * Dialect pour le formatage (affichage). N’influe pas la compilation.
   */
  dialect: "postgres" | "mysql" | "sqlite";
};

export function getConfig(): ExtensionConfig {
  const ws = vscode.workspace.getConfiguration("kyselyPreview");
  return {
    schemaPath: ws.get<string>("schemaPath", "db/schema.ts"),
    dbExportName: ws.get<string>("dbExportName", "db"),
    tsconfigPath: ws.get<string | undefined>("tsconfigPath", "./tsconfig.json"),
    dialect: ws.get<"postgres" | "mysql" | "sqlite">("dialect", "postgres"),
  };
}
