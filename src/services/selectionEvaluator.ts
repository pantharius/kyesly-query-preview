import * as path from "path";
import * as os from "os";
import * as fs from "fs/promises";
import { spawn } from "child_process";
import { randomUUID } from "crypto";
import { normalizeSelection } from "../utils/normalizeSelection";

export interface CompileResult {
  sql: string;
  parameters: Record<string, unknown>;
}

export interface EvaluateOptions {
  workspaceFolder: string;
  schemaPath: string; // chemin absolu vers le schéma Kysely
  selectedExpression: string; // expression Kysely sélectionnée
  timeoutMs?: number; // par défaut 6000ms
  // Full document context for resolving imported identifiers
  documentPath?: string; // absolute path of current document (for relative requires)
  documentText?: string; // full text of current document (to parse imports)
}

/**
 * Évalue l'expression sélectionnée en construisant toujours une instance locale
 * Kysely<Database> (types importés depuis le schéma) et en appelant .compile().
 *
 * On exécute une petite entrée TypeScript via ts-node (transpile-only) pour
 * permettre `import type { Database }` sans exiger d'export runtime.
 */
export async function compileSelectedQuery(
  opts: EvaluateOptions
): Promise<CompileResult> {
  const {
    workspaceFolder,
    schemaPath,
    selectedExpression,
    timeoutMs = 6000,
    documentPath = path.join(workspaceFolder, "__virtual__.ts"),
    documentText = "",
  } = opts;

  // Dossier et fichiers temporaires
  const tempDir = path.join(os.tmpdir(), `kysely-preview-${randomUUID()}`);
  await fs.mkdir(tempDir, { recursive: true });
  const bootstrapPath = path.join(tempDir, "runner.cjs");
  const entryPath = path.join(tempDir, "entry.ts");

  // Normalisation (this.db -> db, préfixe db., append .compile())
  const normalized = normalizeSelection(selectedExpression);

  // Parse TypeScript import statements from current document to discover
  // identifiers that should be available at runtime in the sandbox.
  type ImportMapValue = { module: string; imported: string };
  const importMap: Record<string, ImportMapValue> = {};

  try {
    const src = String(documentText ?? "");
    // Quick-and-friendly parser for common forms:
    // import X from 'mod';
    // import { a, b as c } from "mod";
    // import X, { a, b as c } from 'mod';
    // import * as ns from 'mod';
    // Skips: import type ...
    const importRegex = /(import\s+[^;]+?from\s+["']([^"']+)["']\s*;?)/g;
    let m: RegExpExecArray | null;
    while ((m = importRegex.exec(src))) {
      const full = m[1];
      const mod = m[2];
      if (/^\s*import\s+type\b/.test(full)) continue;

      // Namespace import: import * as ns from 'mod'
      const nsMatch = full.match(/import\s+\*\s+as\s+([A-Za-z_$][\w$]*)/);
      if (nsMatch) {
        const local = nsMatch[1];
        importMap[local] = { module: mod, imported: "*" };
      }

      // Default import: import DefaultName from 'mod'
      const defaultMatch = full.match(/import\s+([A-Za-z_$][\w$]*)\s*(,|from)/);
      if (defaultMatch && defaultMatch[2] !== '{') {
        const local = defaultMatch[1];
        // Avoid overwriting namespace mapping if both present
        if (!importMap[local]) {
          importMap[local] = { module: mod, imported: "default" };
        }
      }

      // Named imports: import { a, b as c } from 'mod'
      const namedMatch = full.match(/\{([^}]+)\}/);
      if (namedMatch) {
        const inner = namedMatch[1];
        for (const part of inner.split(',')) {
          const seg = part.trim().replace(/^type\s+/, '');
          if (!seg) continue;
          const alias = seg.split(/\s+as\s+/i).map((s) => s.trim());
          const imported = alias[0];
          const local = (alias[1] || imported).trim();
          if (imported) {
            importMap[local] = { module: mod, imported };
          }
        }
      }
    }
  } catch {}

  // Bootstrap CJS: enregistre ts-node et résout les alias TS si présents
  const tsNodeRegisterPath = require.resolve("ts-node/register/transpile-only");
  const bootstrapSource = `
    require(${JSON.stringify(tsNodeRegisterPath)});
    try { require('tsconfig-paths/register'); } catch (_) {}
    require(${JSON.stringify(entryPath)});
  `;

  // Programme TypeScript exécuté par ts-node
  const entrySource = `
    import { Kysely, DummyDriver, SqliteAdapter, SqliteIntrospector, SqliteQueryCompiler, sql } from 'kysely';
    import type { Database } from ${JSON.stringify(schemaPath)};
    import { createRequire } from 'module';
    import * as ts from 'typescript';

    // Dialect SQLite minimal qui n'ouvre jamais de connexion (DummyDriver)
    class NoopSqliteDialect {
      createAdapter() { return new SqliteAdapter(); }
      createDriver() { return new DummyDriver(); }
      createIntrospector(db: any) { return new SqliteIntrospector(db); }
      createQueryCompiler() { return new SqliteQueryCompiler(); }
    }

    const db = new Kysely<Database>({ dialect: new NoopSqliteDialect() as any });
    const EXPR = ${JSON.stringify(normalized)};
    const DOC_PATH = ${JSON.stringify(documentPath)};
    const IMPORT_MAP: Record<string, { module: string; imported: string }> = ${JSON.stringify(
      importMap
    )};

    // Collect names of any free variables we replace
    const freeVarNames = new Set<string>();

    // Resolve imported identifiers at runtime using the document location as base
    const importedValues: Record<string, any> = Object.create(null);
    try {
      const req = createRequire(DOC_PATH);
      for (const [local, info] of Object.entries(IMPORT_MAP)) {
        try {
          const mod: any = req(info.module);
          let val: any;
          if (info.imported === 'default') val = mod?.default;
          else if (info.imported === '*') val = mod;
          else val = mod?.[info.imported];
          if (typeof val !== 'undefined') {
            importedValues[local] = val;
          }
        } catch {}
      }
    } catch {}

    // Proxy used with with(proxy) { ... } to replace unknown identifiers
    const proxy = new Proxy(Object.create(null), {
      has(_target, prop) {
        if (typeof prop !== 'string') return false;
        // Do not shadow known locals
        if (prop === 'db' || prop === 'sql') return false;
        return true; // treat all other identifiers as present on proxy
      },
      get(_target, prop, _recv) {
        if (typeof prop !== 'string') return undefined;
        // Resolve known imported identifiers to their actual values
        if (Object.prototype.hasOwnProperty.call(importedValues, prop)) {
          return importedValues[prop];
        }
        // Return a raw named placeholder like $varName and remember it
        freeVarNames.add(prop);
        // Note: Kysely@0.27 does not expose sql.placeholder().
        // We use raw to ensure $name appears in compiled SQL.
        return sql.raw('$' + prop);
      },
    });

    (async () => {
      try {
        // Transpile TypeScript expression/block to JavaScript first to support TS-only syntax (e.g. generics in tagged templates)
        let transpiled = ts.transpileModule(EXPR, {
          compilerOptions: {
            target: ts.ScriptTarget.ES2020,
            module: ts.ModuleKind.ESNext,
            jsx: ts.JsxEmit.Preserve,
          },
        }).outputText;

        // Remove directives or module boilerplate that would break the with block
        transpiled = transpiled
          .replace(/^[\ufeff\s]*['\"]use strict['\"];?/m, '')
          .replace(/\bexport\s*\{\s*\};?/g, '')
          .trim();

        const expr = transpiled.replace(/;\s*$/, '');
        // eslint-disable-next-line no-new-func
        const fn = new Function('db', 'sql', 'proxy', 'with (proxy) { return (' + expr + '); }');
        const compiled = await (fn as any)(db as any, sql as any, proxy as any);
        if (!compiled || typeof compiled.sql !== 'string') {
          throw new Error('La sélection ne retourne pas un objet compilé de type { sql, parameters }.');
        }
        // If we used any free variables, expose them as a named parameter map (undefined values)
        const out = {
          sql: compiled.sql,
          orderedParameters: compiled.parameters ?? [],
          freeVarNames: Array.from(freeVarNames),
        } as const;
        process.stdout.write(JSON.stringify(out));
      } catch (err: any) {
        process.stderr.write(String(err && (err.stack || err.message || err)));
        process.exit(1);
      }
    })();
  `;

  await fs.writeFile(bootstrapPath, bootstrapSource, "utf8");
  await fs.writeFile(entryPath, entrySource, "utf8");

  const child = spawn(process.execPath, [bootstrapPath], {
    cwd: workspaceFolder,
    env: {
      ...process.env,
      TS_NODE_TRANSPILE_ONLY: "true",
      NODE_PATH: [
        path.join(workspaceFolder, "node_modules"),
        process.env.NODE_PATH || "",
      ]
        .filter(Boolean)
        .join(path.delimiter),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];

  child.stdout.on("data", (d) => stdout.push(Buffer.from(d)));
  child.stderr.on("data", (d) => stderr.push(Buffer.from(d)));

  const done = new Promise<CompileResult>((resolve, reject) => {
    const t = setTimeout(() => {
      child.kill();
      reject(new Error(`Timeout après ${timeoutMs}ms`));
    }, timeoutMs);

    child.on("error", (e) => {
      clearTimeout(t);
      reject(e);
    });
    child.on("exit", (code) => {
      clearTimeout(t);
      if (code === 0) {
        try {
          const json = Buffer.concat(stdout).toString("utf8") || "{}";
          const parsed = JSON.parse(json) as {
            sql?: string;
            orderedParameters?: unknown[];
            freeVarNames?: string[];
          };

          const originalSql: string = parsed.sql ?? "";
          const orderedParams: unknown[] = Array.isArray(parsed.orderedParameters)
            ? parsed.orderedParameters
            : [];
          const freeVarNames: string[] = Array.isArray(parsed.freeVarNames)
            ? parsed.freeVarNames
            : [];

          const { sql, parameters } = convertToNamedParameters(
            originalSql,
            orderedParams,
            freeVarNames
          );

          resolve({ sql, parameters });
        } catch (e: any) {
          reject(new Error(`Sortie invalide du runner: ${e?.message ?? e}`));
        }
      } else {
        const errTxt = Buffer.concat(stderr).toString("utf8") || "Erreur inconnue";
        reject(new Error(friendlyMessage(errTxt)));
      }
    });
  });

  try {
    return await done;
  } finally {
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

// Remplace tous les '?' par des placeholders nommés $paramN et
// construit une map de paramètres { name: value }.
function convertToNamedParameters(
  sql: string,
  ordered: unknown[],
  freeVarNames: string[]
): { sql: string; parameters: Record<string, unknown> } {
  // Start with free var names as undefined entries.
  const paramMap: Record<string, unknown> = Object.create(null);
  for (const n of freeVarNames) {
    // Use the bare name (without $) for object key as per requirement
    paramMap[n] = undefined;
  }

  // Replace every '?' with $paramN in order, consuming ordered parameters.
  let index = 0;
  let counter = 1;
  const replacedSql = sql.replace(/\?/g, () => {
    const value = index < ordered.length ? ordered[index++] : undefined;
    if (isSafeInlineValue(value)) {
      return formatSqlLiteral(value as any);
    }
    const name = `param${counter++}`;
    paramMap[name] = value as unknown;
    return `$${name}`;
  });

  return { sql: replacedSql, parameters: paramMap };
}

function isSafeInlineValue(v: unknown): v is string | number | boolean {
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'boolean') return true;
  if (typeof v === 'string') return true;
  return false;
}

function formatSqlLiteral(v: string | number | boolean): string {
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  // string
  // Escape single quotes by doubling them for SQL literal
  const escaped = v.replace(/'/g, "''");
  return `'${escaped}'`;
}

function friendlyMessage(raw: string): string {
  const text = String(raw || '').trim();
  const firstLine = text.split(/\r?\n/)[0] || text;
  if (/compile\s*is\s*not\s*a\s*function/i.test(text)) {
    return 'La sélection ne correspond pas à un builder Kysely compilable (.compile()). Sélectionne une requête complète.';
  }
  if (/La sélection ne retourne pas un objet compilé/i.test(text)) {
    return 'La sélection ne retourne pas un objet compilé. Ajoute .compile() ou sélectionne la requête complète.';
  }
  if (/SyntaxError|Unexpected\s+token/i.test(text)) {
    return 'Sélection invalide ou incomplète. Assure-toi que la sélection est une expression Kysely valide.';
  }
  if (/Timeout/i.test(text)) {
    return 'Temps dépassé lors de la compilation. Réessaie avec une sélection plus petite.';
  }
  return `Échec de la compilation Kysely: ${firstLine}`;
}
