import * as path from "path";
import * as os from "os";
import * as fs from "fs/promises";
import { spawn } from "child_process";
import { randomUUID } from "crypto";
import { normalizeSelection } from "../utils/normalizeSelection";

export interface CompileResult {
  sql: string;
  parameters: unknown[] | Record<string, unknown>;
}

export interface EvaluateOptions {
  workspaceFolder: string;
  schemaPath: string; // chemin absolu vers le schéma Kysely
  selectedExpression: string; // expression Kysely sélectionnée
  timeoutMs?: number; // par défaut 6000ms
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
  const { workspaceFolder, schemaPath, selectedExpression, timeoutMs = 6000 } = opts;

  // Dossier et fichiers temporaires
  const tempDir = path.join(os.tmpdir(), `kysely-preview-${randomUUID()}`);
  await fs.mkdir(tempDir, { recursive: true });
  const bootstrapPath = path.join(tempDir, "runner.cjs");
  const entryPath = path.join(tempDir, "entry.ts");

  // Normalisation (this.db -> db, préfixe db., append .compile())
  const normalized = normalizeSelection(selectedExpression);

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

    // Dialect SQLite minimal qui n'ouvre jamais de connexion (DummyDriver)
    class NoopSqliteDialect {
      createAdapter() { return new SqliteAdapter(); }
      createDriver() { return new DummyDriver(); }
      createIntrospector(db: any) { return new SqliteIntrospector(db); }
      createQueryCompiler() { return new SqliteQueryCompiler(); }
    }

    const db = new Kysely<Database>({ dialect: new NoopSqliteDialect() as any });
    const EXPR = ${JSON.stringify(normalized)};

    // Collect names of any free variables we replace
    const freeVarNames = new Set<string>();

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
        // Return a raw named placeholder like $varName and remember it
        freeVarNames.add(prop);
        return sql.raw('$' + prop);
      },
    });

    (async () => {
      try {
        // eslint-disable-next-line no-new-func
        const fn = new Function('db', 'sql', 'proxy', 'with (proxy) { return (' + EXPR + '); }');
        const compiled = await (fn as any)(db as any, sql as any, proxy as any);
        if (!compiled || typeof compiled.sql !== 'string') {
          throw new Error('La sélection ne retourne pas un objet compilé de type { sql, parameters }.');
        }
        // If we used any free variables, expose them as a named parameter map (undefined values)
        const out = {
          sql: compiled.sql,
          parameters: (freeVarNames.size > 0)
            ? Object.fromEntries(Array.from(freeVarNames).map((n) => [n, undefined]))
            : (compiled.parameters ?? []),
        };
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
          const parsed = JSON.parse(json);
          resolve({
            sql: parsed.sql ?? "",
            parameters: parsed.parameters ?? [],
          });
        } catch (e: any) {
          reject(new Error(`Sortie invalide du runner: ${e?.message ?? e}`));
        }
      } else {
        const errTxt = Buffer.concat(stderr).toString("utf8") || "Erreur inconnue";
        reject(new Error(errTxt));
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
