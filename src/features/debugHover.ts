import * as vscode from "vscode";
import { formatSqlPretty, formatSqlWithParams } from "../utils/sqlDebugFormatter";
import { showSideBySide } from "../utils/showSideBySide";
import { decodeDAPString, parseCompiledEvalOutput } from "../utils/debugEvalPayload";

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
        `    const g = (typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this)));\n` +
        `    g.__KYS_STORE__ = g.__KYS_STORE__ || Object.create(null);\n` +
        `    const key = 'k' + Math.random().toString(36).slice(2);\n` +
        `    g.__KYS_STORE__[key] = payload;\n` +
        `    return '__KYSID__' + key + '|' + String(payload.length);\n` +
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

        const pre = parseCompiledEvalOutput(response?.result);
        let compiled: { sql?: string; parameters?: any } | null = null;
        if (pre.ok) {
          compiled = pre.value;
        } else if (pre.reason === 'large') {
          // Fetch chunks when payload is large
          const { key, length } = pre;
          const chunkSize = 64;
          let acc = '';
          for (let i = 0; i < length; i += chunkSize) {
            const end = Math.min(i + chunkSize, length);
            const chunkExpr = `(() => {\n` +
              `  try {\n` +
              `    const g = (typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this)));\n` +
              `    const s = g.__KYS_STORE__ && g.__KYS_STORE__[${JSON.stringify(key)}];\n` +
              `    if (!s) return '__ERROR__missing';\n` +
              `    return s.slice(${i}, ${end});\n` +
              `  } catch (e) { return '__ERROR__' + (e && (e.message || String(e)) || 'error'); }\n` +
              `})()`;
            const cres: any = await session.customRequest('evaluate', {
              expression: chunkExpr,
              frameId: frame?.frameId ?? frame?.id,
              context: 'watch',
            });
            const val = decodeDAPString(cres?.result);
            if (val?.startsWith?.('__ERROR__')) {
              vscode.window.showErrorMessage(`Kysely debug preview: ${val.replace(/^__ERROR__/, '')}`);
              return undefined;
            }
            acc += val || '';
          }
          try {
            compiled = JSON.parse(acc);
            // Cleanup stored payload
            try {
              await session.customRequest('evaluate', {
                expression:
                  `(() => { try { const g=(typeof globalThis!=='undefined'?globalThis:(typeof window!=='undefined'?window:(typeof global!=='undefined'?global:this))); if (g.__KYS_STORE__) delete g.__KYS_STORE__[${JSON.stringify(key)}]; } catch {} return 1; })()`,
                frameId: frame?.frameId ?? frame?.id,
                context: 'watch',
              });
            } catch {}
          } catch {
            compiled = null;
          }
        } else {
          if (pre.reason === 'no_compile') return undefined; // Not a Kysely query
          const msg = pre.reason === 'invalid_json' ? 'Invalid JSON input' : pre.message ?? 'Unknown error';
          vscode.window.showErrorMessage(`Kysely debug preview: ${msg}`);
          return new vscode.Hover(new vscode.MarkdownString(`Kysely debug preview error: ${escapeMarkdown(msg)}`));
        }

        if (!compiled) return undefined;
        const replaced = formatSqlWithParams({ sql: compiled.sql ?? '', parameters: compiled.parameters ?? [] });
        const formattedSql = formatSqlPretty(replaced);
        const paramsJson = JSON.stringify(compiled.parameters ?? {}, null, 2);

        // Open side-by-side preview. Errors are ignored silently.
        showSideBySide(
          { content: formattedSql, language: "sql", title: "Kysely SQL (debug)" },
          { content: paramsJson, language: "json", title: "Kysely Params (debug)" }
        ).catch(() => {});

        const md = new vscode.MarkdownString(
          "Kysely debug preview opened (see 'Kysely SQL' panel to copy)."
        );
        md.isTrusted = true;
        return new vscode.Hover(md, range);
      } catch (err: any) {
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

// decodeDAPString moved to utils/debugEvalPayload
