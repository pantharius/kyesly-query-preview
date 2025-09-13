import * as vscode from "vscode";
import { formatSql } from "../utils/sqlFormatter";
import { showSideBySide } from "../utils/showSideBySide";

/**
 * Debug hover provider that, during an active Node debug session, evaluates
 * `<symbol>.compile()` in the live runtime and opens a side-by-side preview.
 *
 * Safe and minimal: only triggers when there is an active debug session and a
 * current stack frame. Evaluation is wrapped and returns a JSON string to avoid
 * adapter-specific object previews.
 */
export function registerDebugHoverFeature(
  context: vscode.ExtensionContext,
  options: { enabled: boolean }
) {
  if (!options.enabled) {
    return;
  }

  const selector: vscode.DocumentSelector = [
    { language: "typescript", scheme: "file" },
    { language: "javascript", scheme: "file" },
    { language: "typescriptreact", scheme: "file" },
    { language: "javascriptreact", scheme: "file" },
  ];

  const provider = vscode.languages.registerHoverProvider(selector, {
    async provideHover(document, position, _token) {
      const session = vscode.debug.activeDebugSession;
      const activeItem: any = (vscode.debug as any).activeStackItem ?? (vscode.debug as any).activeStackFrame;
      const frame: any = activeItem?.frame ?? activeItem;
      if (!session || !frame) return undefined;

      // Capture a reasonable expression: identifier or dotted chain
      const range = document.getWordRangeAtPosition(
        position,
        /[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/
      );
      if (!range) return undefined;
      const symbol = document.getText(range);
      if (!symbol) return undefined;

      // Build evaluation expression that JSON.stringifies the compiled object
      const evalExpr = `(() => {\n` +
        `  try {\n` +
        `    const v = (${symbol});\n` +
        `    if (!v || typeof v.compile !== 'function') return '__NO_COMPILE__';\n` +
        `    const res = v.compile();\n` +
        `    const payload = JSON.stringify({ sql: res?.sql, parameters: res?.parameters });\n` +
        `    return '__KYS__' + encodeURIComponent(payload);\n` +
        `  } catch (e) {\n` +
        `    const msg = (e && (e.message || String(e))) || 'unknown error';\n` +
        `    return '__ERROR__' + msg;\n` +
        `  }\n` +
        `})()`;

      try {
        const response: any = await session.customRequest("evaluate", {
          expression: evalExpr,
          frameId: frame?.frameId ?? frame?.id,
          context: "watch",
        });

        let resultText: string = decodeDAPString(response?.result);
        if (!resultText) return undefined;

        if (resultText.startsWith("__NO_COMPILE__")) {
          // Not a query builder — skip silently
          return undefined;
        }
        if (resultText.startsWith("__ERROR__")) {
          const msg = resultText.replace(/^__ERROR__/, "");
          vscode.window.showErrorMessage(`Kysely debug preview: ${msg}`);
          return new vscode.Hover(
            new vscode.MarkdownString(
              `Kysely debug preview error: ${escapeMarkdown(msg)}`
            )
          );
        }

        // Attempt to parse JSON from the runtime
        let parsed: { sql?: string; parameters?: any } | null = null;
        try {
          if (resultText.startsWith('__KYS__')) {
            const enc = resultText.slice(7);
            const json = decodeURIComponent(enc);
            parsed = JSON.parse(json);
          } else {
            resultText = decodeDAPString(resultText);
            parsed = JSON.parse(resultText);
          }
        } catch {
          parsed = null;
        }

        if (!parsed || typeof parsed.sql !== "string") {
          return undefined;
        }

        const formattedSql = formatSql(parsed.sql);
        const paramsJson = JSON.stringify(parsed.parameters ?? {}, null, 2);

        // Open side-by-side preview. Errors are ignored silently.
        showSideBySide(
          { content: formattedSql, language: "sql", title: "Kysely SQL (debug)" },
          { content: paramsJson, language: "json", title: "Kysely Params (debug)" }
        ).catch(() => {});

        // Simple message in hover (copy actions are available in the Debug panel)
        const md = new vscode.MarkdownString(
          "Kysely debug preview opened (see 'Kysely SQL' panel to copy)."
        );
        md.isTrusted = true;
        return new vscode.Hover(md, range);
      } catch (err: any) {
        // Do not spam errors — show once per hover
        const msg = err?.message ?? String(err ?? "Unknown error");
        vscode.window.showErrorMessage(`Kysely debug hover failed: ${msg}`);
        return undefined;
      }
    },
  });

  context.subscriptions.push(provider);
}

function escapeMarkdown(s: string): string {
  return s.replace(/[\\`*_{}\[\]()#+\-.!]/g, "\\$&");
}

function decodeDAPString(out: any): string {
  let s = String(out ?? "");
  for (let i = 0; i < 5; i++) {
    const t = s.trim();
    const first = t[0];
    const last = t[t.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      try {
        const parsed = JSON.parse(t);
        if (typeof parsed === 'string') { s = parsed; continue; }
      } catch {}
    }
    break;
  }
  return s;
}
