import * as vscode from "vscode";
import { formatSql } from "../utils/sqlFormatter";
// no preview from the panel; copy actions only

type Compiled = { sql: string; parameters: any };

class QueryNode extends vscode.TreeItem {
  constructor(
    public readonly labelName: string,
    public readonly sql: string,
    public readonly parameters: any
  ) {
    super(labelName, vscode.TreeItemCollapsibleState.None);
    this.contextValue = "kyselyQuery";
    this.description = shortenSql(sql);
    this.tooltip = new vscode.MarkdownString(
      ["SQL:", "", "```sql", formatSql(sql), "```"].join("\n")
    );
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

function decodeDAPString(out: any): string {
  let s = String(out ?? "");
  for (let i = 0; i < 5; i++) {
    const t = s.trim();
    const first = t[0];
    const last = t[t.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      try {
        const parsed = JSON.parse(t);
        if (typeof parsed === 'string') {
          s = parsed;
          continue;
        }
      } catch {}
    }
    break;
  }
  return s;
}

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
    `    return '__KYS__' + encodeURIComponent(payload);\n` +
    `  } catch (e) {\n` +
    `    return '__ERR__' + ((e && (e.message || String(e))) || 'error');\n` +
    `  }\n` +
    `})()`;

  const res: any = await session.customRequest("evaluate", {
    expression: expr,
    frameId,
    context: "watch",
  });
  let out = decodeDAPString(res?.result);
  if (!out || out === "undefined" || out === "null") return null;
  if (out.startsWith("__NO__")) return null;
  if (out.startsWith("__ERR__")) return null;
  try {
    // Preferred path: our encoded sentinel
    if (out.startsWith("__KYS__")) {
      const enc = out.slice(7);
      const json = decodeURIComponent(enc);
      const parsed = JSON.parse(json);
      if (!parsed || typeof parsed.sql !== "string") return null;
      return parsed as Compiled;
    }
    // Fallback path: try to decode nested quoting and parse
    out = decodeDAPString(out);
    const parsed = JSON.parse(out);
    if (!parsed || typeof parsed.sql !== "string") return null;
    return parsed as Compiled;
  } catch {
    return null;
  }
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
        await vscode.env.clipboard.writeText(formatSql(item.sql));
        vscode.window.showInformationMessage(
          "Kysely: SQL copied to clipboard."
        );
      }
    ),
    vscode.commands.registerCommand(
      "kysely.panel.copyParams",
      async (item: QueryNode) => {
        if (!item) return;
        const text = JSON.stringify(item.parameters ?? [], null, 2);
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
        try {
          const mixed = buildMixedSql(item.sql, item.parameters ?? []);
          await vscode.env.clipboard.writeText(mixed);
          vscode.window.showInformationMessage("Kysely: Mixed SQL copied to clipboard.");
        } catch (e: any) {
          vscode.window.showErrorMessage(`Kysely: Failed to build mixed SQL: ${e?.message ?? e}`);
        }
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

function toSqlLiteral(val: any): string {
  if (val === null || typeof val === 'undefined') return 'null';
  const t = typeof val;
  if (t === 'number') {
    if (!Number.isFinite(val)) return 'null';
    return String(val);
  }
  if (t === 'boolean') return val ? 'true' : 'false';
  if (t === 'string') return `'${val.replace(/'/g, "''")}'`;
  if (val instanceof Date) return `'${val.toISOString().replace(/'/g, "''")}'`;
  // Fallback: JSON as string literal
  try {
    return `'${JSON.stringify(val).replace(/'/g, "''")}'`;
  } catch {
    return `'${String(val).replace(/'/g, "''")}'`;
  }
}

function buildMixedSql(sql: string, parameters: any[]): string {
  if (!Array.isArray(parameters)) parameters = [];
  // Detect placeholder style: $1, $2 ... or ?
  const hasDollar = /\$\d+/.test(sql);
  if (hasDollar) {
    // Replace $1..$n without touching $10 when replacing $1 (use negative lookahead)
    let out = sql;
    for (let i = parameters.length; i >= 1; i--) {
      const re = new RegExp(String.raw`\$${i}(?!\d)`, 'g');
      out = out.replace(re, toSqlLiteral(parameters[i - 1]));
    }
    return out;
  }
  // Fallback: replace ? placeholders in order
  let idx = 0;
  return sql.replace(/\?/g, () => toSqlLiteral(parameters[idx++]));
}
