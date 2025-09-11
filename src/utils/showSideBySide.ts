import * as vscode from "vscode";

interface DocSpec {
  content: string;
  language: string; // 'sql' | 'json' | ...
  title?: string;
}

export async function showSideBySide(left: DocSpec, right: DocSpec) {
  const leftDoc = await vscode.workspace.openTextDocument({
    language: left.language,
    content: left.content,
  });
  const leftEditor = await vscode.window.showTextDocument(leftDoc, {
    preview: true,
    viewColumn: vscode.ViewColumn.One,
  });
  if (left.title) {
    await vscode.commands.executeCommand(
      "workbench.action.renameFile",
      leftEditor.document.uri
    );
  }

  const rightDoc = await vscode.workspace.openTextDocument({
    language: right.language,
    content: right.content,
  });
  await vscode.window.showTextDocument(rightDoc, {
    preview: true,
    viewColumn: vscode.ViewColumn.Two,
  });

  // met un label dans l’onglet (VS Code ignore le titre custom pour les untitled, mais on garde la signature)
  leftEditor.edit(() => {}); // noop pour forcer le rendu si besoin
}
