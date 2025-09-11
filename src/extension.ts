import * as vscode from "vscode";
import { getConfig } from "./config";
import { compileSelectionToPreparedSql } from "./staticCompiler";
import { PreviewPanel } from "./panels/PreviewPanel";

export function activate(context: vscode.ExtensionContext) {
  const cmd = vscode.commands.registerCommand(
    "kysely.previewStaticSql",
    async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showErrorMessage(
          "Open a file and select a Kysely query first."
        );
        return;
      }

      const selectionText = editor.document.getText(editor.selection).trim();
      if (!selectionText) {
        vscode.window.showWarningMessage(
          "Select a Kysely QueryBuilder expression, e.g. `db.selectFrom('users').selectAll()`."
        );
        return;
      }

      const cfg = getConfig();
      try {
        const compiled = await compileSelectionToPreparedSql(selectionText, {
          schemaPath: cfg.schemaPath,
          dbExportName: cfg.dbExportName,
          tsconfigPath: cfg.tsconfigPath,
          cwd:
            vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd(),
        });

        await PreviewPanel.showSql(
          "Kysely SQL (prepared)",
          compiled.formattedSql,
          compiled.parameters
        );
      } catch (err) {
        vscode.window.showErrorMessage(
          `Compile error: ${String((err as Error).message || err)}`
        );
      }
    }
  );

  context.subscriptions.push(cmd);
}

export function deactivate() {}
