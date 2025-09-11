#!/usr/bin/env node
import * as path from "node:path";
import * as vm from "node:vm";
import { WorkerRequest, WorkerResponse } from "./ipc";

// Empêche source-map-support de s’initialiser si jamais…
process.env.TS_NODE_DISABLE_TRANSPILE_ONLY_WARNING = "true";

process.on("message", async (raw: WorkerRequest) => {
  try {
    if (raw.type !== "compile") {
      return;
    }

    const { schemaPath, dbExportName, tsconfigPath, cwd, selectionExpression } =
      raw.payload;

    // 1) Enregistre ts-node dans **le process enfant**
    //    NB: on require seulement ici, jamais dans l’Extension Host
    const tsNode = require("ts-node");
    tsNode.register({
      transpileOnly: true,
      project: tsconfigPath ? path.resolve(cwd, tsconfigPath) : undefined,
      compilerOptions: { module: "commonjs" },
    });

    // 2) Résout et charge le module de schéma
    const absSchema = path.isAbsolute(schemaPath)
      ? schemaPath
      : path.resolve(cwd, schemaPath);

    delete require.cache[require.resolve(absSchema)];
    const mod = require(absSchema);
    const db = mod?.[dbExportName] ?? mod?.default;
    if (!db) {
      throw new Error(`Export '${dbExportName}' not found in '${schemaPath}'.`);
    }

    // 3) Prépare un wrapper VM qui:
    //    - reçoit (db)
    //    - évalue l'expression
    //    - appelle .compile()
    const wrapped = `
(async (db) => {
  const qb = (${selectionExpression});
  if (!qb || typeof qb.compile !== 'function') {
    throw new Error("Selected expression did not return a Kysely QueryBuilder.");
  }
  const c = qb.compile();
  return { sql: c.sql, parameters: Array.isArray(c.parameters) ? c.parameters : [] };
})
`;

    const script = new vm.Script(wrapped, {
      filename: "kysely-selection-evaluator.js",
    });

    const context = vm.createContext({
      console, // optionnel
    });

    const fn: (db: unknown) => Promise<{ sql: string; parameters: unknown[] }> =
      script.runInContext(context);

    const { sql, parameters } = await fn(db);

    const resp: WorkerResponse = {
      type: "result",
      payload: { sql, parameters },
    };
    process.send?.(resp);
  } catch (e: any) {
    const resp: WorkerResponse = {
      type: "error",
      payload: { message: e?.message || String(e) },
    };
    process.send?.(resp);
  }
});
