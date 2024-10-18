"use client";
import React, { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import JSON5 from "json5";
import { format } from "sql-formatter";

// A simple component for syntax highlighting
const SqlHighlight: React.FC<{ sql: string }> = ({ sql }) => {
  const highlightedSql = sql
    .replace(
      /\b(SELECT|FROM|WHERE|AND|OR|INSERT|INTO|VALUES|UPDATE|SET|DELETE)\b/gi,
      '<span style="color: #569CD6;">$1</span>'
    )
    .replace(/('.*?')/g, '<span style="color: #CE9178;">$1</span>')
    .replace(/(\$\d+)/g, '<span style="color: #4EC9B0;">$1</span>');

  return <pre dangerouslySetInnerHTML={{ __html: highlightedSql }} />;
};

export default function MainPage() {
  const [jsonInput, setJsonInput] = useState("");
  const [sqlOutput, setSqlOutput] = useState("");
  const [error, setError] = useState("");

  const formatSql = (json: any) => {
    let sql = json.sql;
    const params = json.parameters;

    // Replace placeholders with actual values
    params.forEach((param: any, index: number) => {
      sql = sql.replace(
        `$${index + 1}`,
        typeof param === "string" ? `'${param}'` : param
      );
    });
    return sql;
  };

  useEffect(() => {
    try {
      if (jsonInput.trim() === "") {
        setSqlOutput("");
        setError("");
        return;
      }
      let cleanJSON = jsonInput.replace(/\bundefined\b/g, "null");
      const parsedJson = JSON5.parse(cleanJSON);
      const formattedSql = formatSql(parsedJson);
      let sqlformated = format(formattedSql);
      setSqlOutput(sqlformated);
      setError("");
    } catch (err) {
      console.error(err);
      setError("Invalid JSON input");
      setSqlOutput("");
    }
  }, [jsonInput]);

  return (
    <div className="w-full">
      <h1 className="text-2xl font-bold mb-4 text-center">
        Kysely SQL Formatter
      </h1>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white text-black p-2 rounded shadow">
          <h2 className="text-lg font-semibold mb-2">JSON Input</h2>
          <Textarea
            className="w-full h-[calc(100vh-200px)] font-mono resize-none"
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            placeholder="Paste your JSON here..."
          />
        </div>
        <div className="bg-white text-black p-4 rounded shadow">
          <h2 className="text-lg font-semibold mb-2">Formatted SQL Output</h2>
          <div className="w-full h-[calc(100vh-200px)] overflow-auto bg-gray-800 text-white p-4 rounded">
            {error ? (
              <p className="text-red-500">{error}</p>
            ) : (
              sqlOutput && <SqlHighlight sql={sqlOutput} />
            )}
          </div>
        </div>
      </div>
      <div className="mt-4 text-center">
        <Button
          onClick={() => {
            if (sqlOutput) {
              navigator.clipboard
                .writeText(sqlOutput)
                .then(() => alert("SQL copied to clipboard!"))
                .catch((err) => console.error("Failed to copy: ", err));
            }
          }}
          disabled={!sqlOutput}
        >
          Copy SQL to Clipboard
        </Button>
      </div>
    </div>
  );
}
