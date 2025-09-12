export function normalizeSelection(expression: string): string {
  const raw = String(expression ?? "");

  // 1) Trim whitespace and trailing semicolons
  let src = raw.trim().replace(/[;\s]+$/g, (m) => (m.includes("\n") ? "\n" : ""));

  // 2) Normalize this.db -> db
  src = src.replace(/\bthis\.db\b/g, "db").replace(/\bthis\.db\./g, "db.");

  // 3) Remove any direct execution calls (.execute...(...)) that would hit the driver
  //    We drop whole lines that are just execution calls, optionally starting with await.
  const lines = src.split(/\r?\n/);
  const pruned: string[] = [];
  const execCall = /\b(?:await\s+)?[A-Za-z_$][\w$]*\s*\.[\w$]*execute[\w$]*\s*\([^)]*\)\s*;?\s*$/;
  for (const line of lines) {
    if (execCall.test(line.trim())) continue;
    pruned.push(line);
  }
  src = pruned.join("\n").trim();

  // 4) If selection looks like a block (multiple statements / declarations),
  //    wrap it in an IIFE and return a chosen variable (with .compile() if needed).
  const isBlock = /\b(const|let|var)\s+[A-Za-z_$][\w$]*\s*=/.test(src) || src.includes("\n");
  if (isBlock) {
    const declaredVars = Array.from(src.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g)).map(
      (m) => m[1]
    );
    const chosen = chooseReturnVar(declaredVars);
    if (!chosen) {
      // Fall back to expression normalization
      return finalizeExpression(src);
    }

    let assignedWithCompile = false;
    try {
      const assignRe = new RegExp(
        String.raw`\b(?:const|let|var)\s+${escapeRegExp(chosen)}\s*=([\s\S]*?);`
      );
      const m = assignRe.exec(src);
      if (m && typeof m[1] === 'string') {
        assignedWithCompile = /\.compile\(\)/.test(m[1]);
      }
    } catch {}

    const returnExpr = assignedWithCompile ? chosen : `${chosen}.compile()`;
    const body = ensureEndsWithSemicolon(src);
    return `(() => {\n${body}\nreturn ${returnExpr};\n})()`;
  }

  // 5) Single expression path
  return finalizeExpression(src);
}

function finalizeExpression(expr: string): string {
  let normalized = expr.trim().replace(/[;\s]+$/g, "");

  // Prepend db. if obviously starting with an entry point
  if (!/^db\./.test(normalized)) {
    if (/^(selectFrom|insertInto|updateTable|deleteFrom)\b/.test(normalized)) {
      normalized = `db.${normalized}`;
    }
  }

  if (!/\.compile\(\)\s*$/.test(normalized)) {
    normalized = `${normalized}.compile()`;
  }
  return normalized;
}

function ensureEndsWithSemicolon(s: string): string {
  const trimmed = s.trimEnd();
  return /;\s*$/.test(trimmed) ? trimmed : `${trimmed};`;
}

function chooseReturnVar(vars: string[]): string | null {
  if (vars.length === 0) return null;
  // Prefer likely query variable names if present
  const priority = ["query", "qb", "q", "countQuery", "ids", "scoped", "scope"];
  for (const name of priority) {
    const found = vars.filter((v) => v === name);
    if (found.length) return found[found.length - 1];
  }
  // Otherwise use the last declared variable
  return vars[vars.length - 1] ?? null;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
