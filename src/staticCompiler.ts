import * as path from "node:path";
import { fork } from "node:child_process";
import { formatSqlPretty } from "./utils/sqlFormat";
import { isWorkerResponse, WorkerRequest, WorkerResponse } from "./worker/ipc";

type Options = {
  schemaPath: string;
  dbExportName: string;
  tsconfigPath?: string;
  cwd: string;
};

export async function compileSelectionToPreparedSql(
  selectionExpression: string,
  opts: Options
): Promise<{ sql: string; parameters: unknown[]; formattedSql: string }> {
  const workerPath = path.join(__dirname, "worker", "tsCompileWorker.js");

  const child = fork(workerPath, {
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    env: {
      ...process.env,
      // Désactive toute tentative de source-map-support à ce niveau
      NODE_OPTIONS:
        process.env.NODE_OPTIONS?.replace(/--enable-source-maps/g, "") ?? "",
    },
  });

  const payload: WorkerRequest = {
    type: "compile",
    payload: {
      schemaPath: opts.schemaPath,
      dbExportName: opts.dbExportName,
      tsconfigPath: opts.tsconfigPath,
      cwd: opts.cwd,
      selectionExpression,
    },
  };

  const result = await new Promise<WorkerResponse>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      reject(new Error("Worker timed out while compiling selection."));
    }, 10000);

    child.once("message", (msg: any) => {
      clearTimeout(timer);
      if (isWorkerResponse(msg)) {
        resolve(msg);
      } else {
        reject(new Error("Invalid worker response"));
      }
    });

    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.once("exit", (code) => {
      if (code && code !== 0) {
        // Si pas déjà résolu/rejeté
      }
    });

    child.send(payload);
  });

  if (result.type === "error") {
    throw new Error(result.payload.message);
  }

  const { sql, parameters } = result.payload;
  const formattedSql = formatSqlPretty(sql);

  return { sql, parameters, formattedSql };
}
