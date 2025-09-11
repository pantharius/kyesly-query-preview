import * as vscode from "vscode";

export class PreviewPanel {
  static async showSql(title: string, sql: string, parameters: unknown[]) {
    const doc = await vscode.workspace.openTextDocument({
      content: sql,
      language: "sql",
    });
    await vscode.window.showTextDocument(doc, { preview: true });

    if (parameters && (parameters as any[]).length > 0) {
      const paramsDoc = await vscode.workspace.openTextDocument({
        content: JSON.stringify(parameters, null, 2),
        language: "json",
      });
      await vscode.window.showTextDocument(paramsDoc, {
        viewColumn: vscode.ViewColumn.Beside,
        preview: true,
      });
    }
  }
}
