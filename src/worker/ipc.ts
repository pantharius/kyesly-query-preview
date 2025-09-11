// Types et helpers pour le dialogue parent <-> enfant
export type WorkerRequest = {
  type: "compile";
  payload: {
    schemaPath: string;
    dbExportName: string;
    tsconfigPath?: string;
    cwd: string;
    selectionExpression: string;
  };
};

export type WorkerResponse =
  | {
      type: "result";
      payload: {
        sql: string;
        parameters: unknown[];
      };
    }
  | {
      type: "error";
      payload: { message: string };
    };

// Helper type-guard
export function isWorkerResponse(msg: any): msg is WorkerResponse {
  return msg && typeof msg.type === "string" && "payload" in msg;
}
