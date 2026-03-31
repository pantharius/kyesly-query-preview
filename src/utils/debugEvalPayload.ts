export type CompiledPayload = { sql: string; parameters: any };

export type ParseResult =
  | { ok: true; value: CompiledPayload }
  | { ok: false; reason: 'no_compile' }
  | { ok: false; reason: 'error'; message: string }
  | { ok: false; reason: 'invalid_json' }
  | { ok: false; reason: 'large'; key: string; length: number };

/** Decode DAP string results that may be quoted multiple times. */
export function decodeDAPString(out: any): string {
  let s = String(out ?? '');
  for (let i = 0; i < 5; i++) {
    const t = s.trim();
    const first = t[0];
    const last = t[t.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      if (first === '"') {
        try {
          const parsed = JSON.parse(t);
          if (typeof parsed === 'string') { s = parsed; continue; }
        } catch {
          // Fallback: strip double quotes when JSON.parse fails
          s = t.slice(1, -1);
          continue;
        }
      } else {
        // Single-quoted string: not valid JSON; strip quotes directly
        s = t.slice(1, -1);
        continue;
      }
    }
    break;
  }
  return s;
}

/** Parse evaluation output from the debug adapter into a compiled payload. */
export function parseCompiledEvalOutput(raw: any): ParseResult {
  let out = decodeDAPString(raw);
  // If a sentinel is present with a leading junk prefix (like a stray quote), trim to sentinel
  const sentinels = ["__KYSID__", "__KYS__", "__NO_COMPILE__", "__NO__", "__ERROR__", "__ERR__"];
  for (const s of sentinels) {
    const idx = out.indexOf(s);
    if (idx > 0) { out = out.slice(idx); break; }
  }
  if (!out || out === 'undefined' || out === 'null') {
    return { ok: false, reason: 'invalid_json' };
  }
  if (out.startsWith('__NO_COMPILE__') || out.startsWith('__NO__')) {
    return { ok: false, reason: 'no_compile' };
  }
  if (out.startsWith('__ERROR__') || out.startsWith('__ERR__')) {
    const msg = out.replace(/^__(ERROR|ERR)__/, '');
    return { ok: false, reason: 'error', message: msg };
  }
  if (out.startsWith('__KYSID__')) {
    // Large payload key: __KYSID__<key>|<len>
    const rest = out.slice('__KYSID__'.length);
    const [key, lenStr] = rest.split('|');
    const length = Number(lenStr || 0) | 0;
    if (key && length > 0) return { ok: false, reason: 'large', key, length };
    return { ok: false, reason: 'invalid_json' };
  }
  try {
    if (out.startsWith('__KYS__')) {
      const enc = out.slice(7);
      const json = decodeURIComponent(enc);
      const parsed = JSON.parse(json);
      if (!parsed || typeof parsed.sql !== 'string') return { ok: false, reason: 'invalid_json' };
      return { ok: true, value: parsed };
    }
    // Fallback path: decode and parse
    out = decodeDAPString(out);
    const parsed = JSON.parse(out);
    if (!parsed || typeof parsed.sql !== 'string') return { ok: false, reason: 'invalid_json' };
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
}
