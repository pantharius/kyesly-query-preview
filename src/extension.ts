import * as vscode from "vscode";
import { findKyselySchemaPath } from "./services/schemaLoader";
import { compileSelectedQuery } from "./services/selectionEvaluator";
import { formatSqlPretty, formatSqlWithParams } from "./utils/sqlDebugFormatter";
import { showSideBySide } from "./utils/showSideBySide";
// Phase 2 (stub)
import { registerDebugHoverFeature } from "./features/debugHover";
import { registerDebugPanelFeature } from "./features/debugPanel";

export function activate(context: vscode.ExtensionContext) {
  // Commande principale: prévisualiser la sélection Kysely
  const previewSelectionCmd = vscode.commands.registerCommand(
    "kysely.previewSelection",
    async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showWarningMessage(
          "Ouvre un fichier TS/JS et fais une sélection Kysely."
        );
        return;
      }

      const selection = editor.selection;
      const selectedText = editor.document.getText(selection).trim();

      if (!selectedText) {
        vscode.window.showWarningMessage(
          "Sélectionne une expression Kysely (ex: db.selectFrom(...).selectAll()...)."
        );
        return;
      }

      const workspaceFolder =
        vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!workspaceFolder) {
        vscode.window.showErrorMessage("Aucun workspace ouvert.");
        return;
      }

      const schemaPath = await findKyselySchemaPath(workspaceFolder);
      if (!schemaPath) {
        vscode.window.showErrorMessage(
          "Schéma Kysely introuvable. Configure ou place un fichier comme /db/schema.ts."
        );
        return;
      }

      const status = vscode.window.setStatusBarMessage(
        "$(database) Kysely: compilation en cours..."
      );
      try {
        const result = await compileSelectedQuery({
          workspaceFolder,
          schemaPath,
          selectedExpression: selectedText,
          documentPath: editor.document.uri.fsPath,
          documentText: editor.document.getText(),
        });

        const replaced = formatSqlWithParams({ sql: result.sql ?? "", parameters: result.parameters ?? [] });
        const formattedSql = formatSqlPretty(replaced);
        const paramsJson = JSON.stringify(result.parameters ?? [], null, 2);

        // Affiche deux éditeurs temporaires: SQL + JSON
        await showSideBySide(
          {
            content: formattedSql,
            language: "sql",
            title: "Kysely SQL (preview)",
          },
          {
            content: paramsJson,
            language: "json",
            title: "Kysely Params (preview)",
          }
        );
      } catch (err: any) {
        console.error(err);
        vscode.window.showErrorMessage(
          `Échec de la compilation Kysely: ${err?.message ?? err}`
        );
      } finally {
        status.dispose();
      }
    }
  );

  // Optionnel: commande utilitaire pour prévisualiser sans sélection (prend la ligne courante)
  const previewAtCursorCmd = vscode.commands.registerCommand(
    "kysely.previewAtCursor",
    async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;

      const range = editor.document.lineAt(editor.selection.active.line).range;
      const line = editor.document.getText(range).trim();
      if (!line) {
        vscode.window.showWarningMessage(
          "Ligne vide. Sélectionne une expression Kysely."
        );
        return;
      }

      // Reutilise la commande principale en simulant une sélection
      editor.selection = new vscode.Selection(range.start, range.end);
      await vscode.commands.executeCommand("kysely.previewSelection");
    }
  );

  // Debug features
  registerDebugHoverFeature(context, { enabled: true });
  registerDebugPanelFeature(context);

  context.subscriptions.push(previewSelectionCmd, previewAtCursorCmd);
}

export function deactivate() {}
