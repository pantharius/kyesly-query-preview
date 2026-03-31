import * as vscode from "vscode";
import { formatSqlPretty, formatSqlWithParams } from "../utils/sqlDebugFormatter";
import { decodeDAPString, parseCompiledEvalOutput } from "../utils/debugEvalPayload";
// no preview from the panel; copy actions only

type Compiled = { sql: string; parameters: any; rawJson?: string };

class QueryNode extends vscode.TreeItem {
  // Always keep full/raw values separate from any rendered strings
  public readonly rawSql: string;
  public readonly rawParameters: any;
  public readonly mixedSql: string; // rawSql with parameters replaced
  public readonly prettySql: string; // mixedSql formatted
  public readonly compiledJson: string; // full JSON from .compile()

  constructor(
    public readonly labelName: string,
    sql: string,
    parameters: any
  ) {
    super(labelName, vscode.TreeItemCollapsibleState.None);
    this.contextValue = "kyselyQuery";

    // Persist the sources we will copy from
    this.rawSql = String(sql ?? "");
    this.rawParameters = parameters;
    this.mixedSql = formatSqlWithParams({ sql: this.rawSql, parameters: this.rawParameters });
    this.prettySql = formatSqlPretty(this.mixedSql);
    try {
      this.compiledJson = JSON.stringify({ sql: this.rawSql, parameters: this.rawParameters });
    } catch {
      // Fallback without crashing
      this.compiledJson = '{"sql":' + JSON.stringify(this.rawSql) + ',"parameters":null}';
    }

    // Rendered preview can be shortened safely
    this.description = shortenSql(this.rawSql);
    const md = new vscode.MarkdownString();
    md.appendMarkdown(["Raw SQL:", "", "```sql", this.rawSql, "```", ""].join("\n"));
    md.appendMarkdown([
      "SQL With Parameters:",
      "",
      "```sql",
      this.mixedSql,
      "```",
      "",
    ].join("\n"));
    md.appendMarkdown([
      "Formatted SQL:",
      "",
      "```sql",
      this.prettySql,
      "```",
    ].join("\n"));
    md.appendMarkdown(["", "Compiled JSON:", "", "```json", this.compiledJson, "```"].join("\n"));
    this.tooltip = md;
  }
}

type Node = QueryNode;

export class KyselyCompiledProvider implements vscode.TreeDataProvider<Node> {
  private _onDidChangeTreeData = new vscode.EventEmitter<Node | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private items: QueryNode[] = [];

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  setItems(items: QueryNode[]): void {
    this.items = items;
    this.refresh();
  }

  getTreeItem(element: Node): vscode.TreeItem | Thenable<vscode.TreeItem> {
    return element;
  }

  getChildren(_element?: Node): vscode.ProviderResult<Node[]> {
    return this.items;
  }
}

function shortenSql(sql: string): string {
  const s = sql.replace(/\s+/g, " ").trim();
  return s.length > 80 ? s.slice(0, 77) + "…" : s;
}

// decoder moved to utils/debugEvalPayload

async function evalCompile(
  session: vscode.DebugSession,
  frameId: number,
  evaluateName: string
): Promise<Compiled | null> {
  const expr =
    `(() => {\n` +
    `  try {\n` +
    `    const v = (${evaluateName});\n` +
    `    if (!v || typeof v.compile !== 'function') return '__NO__';\n` +
    `    const r = v.compile();\n` +
    `    const payload = JSON.stringify({ sql: r?.sql, parameters: r?.parameters });\n` +
    `    const g = (typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this)));\n` +
    `    g.__KYS_STORE__ = g.__KYS_STORE__ || Object.create(null);\n` +
    `    const key = 'k' + Math.random().toString(36).slice(2);\n` +
    `    g.__KYS_STORE__[key] = payload;\n` +
    `    return '__KYSID__' + key + '|' + String(payload.length);\n` +
    `  } catch (e) {\n` +
    `    return '__ERR__' + ((e && (e.message || String(e))) || 'error');\n` +
    `  }\n` +
    `})()`;

  const res: any = await session.customRequest("evaluate", {
    expression: expr,
    frameId,
    context: "watch",
  });
  let parsed = parseCompiledEvalOutput(res?.result);
  if (parsed.ok) return parsed.value as Compiled;
  if (!parsed.ok && parsed.reason === 'large') {
    const { key, length } = parsed;
    // Keep chunks very small to avoid adapter preview truncation in any environment
    const chunkSize = 64;
    let acc = '';
    for (let i = 0; i < length; i += chunkSize) {
      const end = Math.min(i + chunkSize, length);
      const chunkExpr =
        `(() => {\n` +
        `  try {\n` +
        `    const g = (typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this)));\n` +
        `    const s = g.__KYS_STORE__ && g.__KYS_STORE__[${JSON.stringify(key)}];\n` +
        `    if (!s) return '__ERR__missing';\n` +
        `    return s.slice(${i}, ${end});\n` +
        `  } catch (e) { return '__ERR__' + (e && (e.message || String(e)) || 'error'); }\n` +
        `})()`;
      const cres: any = await session.customRequest('evaluate', {
        expression: chunkExpr,
        frameId,
        context: 'watch',
      });
      const val = decodeDAPString(cres?.result);
      if (val?.startsWith?.('__ERR__')) return null;
      acc += val || '';
    }
    try {
      // Some debug adapters double-escape strings in chunks. Try to
      // decode any extra quoting/escaping before parsing the final JSON.
      const decodeLoose = (s: string): any => {
        // First pass: try direct parse
        try { return JSON.parse(s); } catch {}
        // Second pass: try decoding like a DAP string and parse
        try {
          const d = decodeDAPString(s);
          return JSON.parse(d);
        } catch {}
        // Third pass: iteratively parse if we got a JSON-string of JSON
        let cur: any = s;
        for (let i = 0; i < 4; i++) {
          if (typeof cur !== 'string') break;
          try {
            const p = JSON.parse(cur);
            if (typeof p === 'string') { cur = p; continue; }
            return p;
          } catch { break; }
        }
        // Final heuristic: fix common double-escaped quotes/backslashes
        try {
          const fixed = s.replace(/\\\\\"/g, '\\\"').replace(/\\\\\\\\/g, '\\\\');
          return JSON.parse(fixed);
        } catch {}
        return null;
      };
      const obj = decodeLoose(acc);
      if (obj && typeof obj.sql === 'string') {
        // Cleanup stored payload
        try {
          await session.customRequest('evaluate', {
            expression:
              `(() => { try { const g=(typeof globalThis!=='undefined'?globalThis:(typeof window!=='undefined'?window:(typeof global!=='undefined'?global:this))); if (g.__KYS_STORE__) delete g.__KYS_STORE__[${JSON.stringify(key)}]; } catch {} return 1; })()`,
            frameId,
            context: 'watch',
          });
        } catch {}
        return { sql: obj.sql, parameters: obj.parameters, rawJson: typeof obj === 'string' ? obj : acc } as Compiled;
      }
    } catch {}
    return null;
  }
  return null;
}

interface DAPVariable {
  name: string;
  value?: string;
  evaluateName?: string;
  variablesReference?: number;
}

async function listVariables(
  session: vscode.DebugSession,
  variablesReference: number
): Promise<DAPVariable[]> {
  try {
    const vres: any = await session.customRequest("variables", {
      variablesReference,
    });
    return Array.isArray(vres?.variables)
      ? (vres.variables as DAPVariable[])
      : [];
  } catch {
    return [];
  }
}

async function collectEvaluateTargets(
  session: vscode.DebugSession,
  rootRefs: number[],
  maxDepth: number,
  maxCount: number
): Promise<{ name: string; evalName: string }[]> {
  const seen = new Set<string>();
  const targets: { name: string; evalName: string }[] = [];

  async function walk(ref: number, depth: number) {
    if (targets.length >= maxCount) return;
    const vars = await listVariables(session, ref);
    for (const v of vars) {
      const evalName = v.evaluateName || v.name;
      if (evalName && !seen.has(evalName)) {
        seen.add(evalName);
        targets.push({ name: v.name || evalName, evalName });
        if (targets.length >= maxCount) break;
      }
      const childRef =
        typeof v.variablesReference === "number" ? v.variablesReference : 0;
      if (childRef && depth < maxDepth) {
        await walk(childRef, depth + 1);
        if (targets.length >= maxCount) break;
      }
    }
  }

  for (const ref of rootRefs) {
    await walk(ref, 0);
    if (targets.length >= maxCount) break;
  }
  return targets;
}

async function discoverCompiledQueries(
  session: vscode.DebugSession,
  frameId: number
): Promise<QueryNode[]> {
  try {
    const scopes: any = await session.customRequest("scopes", { frameId });
    const scopesArr: any[] = Array.isArray(scopes?.scopes) ? scopes.scopes : [];
    const rootRefs = scopesArr
      .map((s) =>
        typeof s?.variablesReference === "number" ? s.variablesReference : 0
      )
      .filter((n) => n && n > 0);
    // Collect evaluate targets recursively from scopes
    const evalTargets = await collectEvaluateTargets(session, rootRefs, 2, 200);

    const nodes: QueryNode[] = [];
    // Evaluate in small batches to reduce load
    const batchSize = 8;
    for (let i = 0; i < evalTargets.length; i += batchSize) {
      const batch = evalTargets.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map(async (t) => {
          const compiled = await evalCompile(session, frameId, t.evalName);
          return compiled
            ? new QueryNode(
                `${t.name} (${t.evalName})`,
                compiled.sql,
                compiled.parameters
              )
            : null;
        })
      );
      for (const r of results) if (r) nodes.push(r);
      if (nodes.length >= 50) break;
    }
    return nodes;
  } catch {
    return [];
  }
}

export function registerDebugPanelFeature(context: vscode.ExtensionContext) {
  const provider = new KyselyCompiledProvider();
  const view = vscode.window.createTreeView("kysely.compiledQueries", {
    treeDataProvider: provider,
  });

  async function refreshFromRuntime() {
    const session = vscode.debug.activeDebugSession;
    const activeItem: any =
      (vscode.debug as any).activeStackItem ??
      (vscode.debug as any).activeStackFrame;
    const frame: any = activeItem?.frame ?? activeItem;
    if (!session || !frame) {
      provider.setItems([]);
      return;
    }
    const frameId: number = frame?.frameId ?? frame?.id;
    const items = await discoverCompiledQueries(session, frameId);
    provider.setItems(items);
  }

  const debouncedRefresh = debounce(refreshFromRuntime, 200);

  context.subscriptions.push(
    view,
    vscode.commands.registerCommand("kysely.panel.refresh", debouncedRefresh),
    vscode.debug.onDidStartDebugSession(debouncedRefresh),
    vscode.debug.onDidTerminateDebugSession(() => provider.setItems([])),
    vscode.debug.onDidChangeActiveDebugSession(debouncedRefresh),
    (vscode.debug as any).onDidChangeActiveStackItem?.(debouncedRefresh),
    vscode.window.onDidChangeActiveTextEditor(debouncedRefresh),
    vscode.workspace.onDidChangeTextDocument(() => {}),
    // Commands for copy actions
    vscode.commands.registerCommand(
      "kysely.panel.copySql",
      async (item: QueryNode) => {
        if (!item) return;
        // Always use the preserved full raw SQL, never a rendered/shortened value
        await vscode.env.clipboard.writeText(item.rawSql ?? "");
        vscode.window.showInformationMessage("Kysely: SQL copied to clipboard.");
      }
    ),
    vscode.commands.registerCommand(
      "kysely.panel.copyParams",
      async (item: QueryNode) => {
        if (!item) return;
        const text = JSON.stringify(item.rawParameters ?? [], null, 2);
        await vscode.env.clipboard.writeText(text);
        vscode.window.showInformationMessage(
          "Kysely: Params copied to clipboard."
        );
      }
    ),
    vscode.commands.registerCommand(
      "kysely.panel.copyMixed",
      async (item: QueryNode) => {
        if (!item) return;
        // Use precomputed pretty SQL based on full raw strings
        await vscode.env.clipboard.writeText(item.prettySql ?? "");
        vscode.window.showInformationMessage("Kysely: Formatted SQL copied to clipboard.");
      }
    ),
    vscode.commands.registerCommand(
      "kysely.panel.copyCompiledJson",
      async (item: QueryNode) => {
        if (!item) return;
        await vscode.env.clipboard.writeText(item.compiledJson ?? "{}");
        vscode.window.showInformationMessage("Kysely: Compiled JSON copied to clipboard.");
      }
    )
  );

  // Initial refresh when activated in debug
  refreshFromRuntime();
}

function debounce<T extends (...args: any[]) => any>(fn: T, wait: number) {
  let h: any;
  return (...args: Parameters<T>) => {
    clearTimeout(h);
    h = setTimeout(() => fn(...args), wait);
  };
}

// Parameter replacement and pretty formatting live in src/utils/sqlDebugFormatter.ts
