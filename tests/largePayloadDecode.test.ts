import { decodeDAPString } from '../src/utils/debugEvalPayload';

function simulateChunkedEvalDecode(chunks: string[]): string {
  let acc = '';
  for (const c of chunks) {
    // Simulate the DAP adapter returning a quoted string result per chunk
    const dapResult = JSON.stringify(c); // wraps in double quotes
    acc += decodeDAPString(dapResult);
  }
  return acc;
}

describe('Chunked payload decode and parse', () => {
  test('reassembles JSON with quotes and backslashes intact', () => {
    const original = {
      sql: "select 'a\\b' as x, \"col\" as y, path from users where path = 'C:\\\\Temp\\\\file.sql' and note = 'line\\nnext' and long = '" + 'x'.repeat(300) + "'",
      parameters: { p: "O'Reilly", n: 42, b: true, s: 'x\\y' },
    };
    const payload = JSON.stringify(original);
    // Split into small slices similar to runtime chunking
    const size = 64;
    const parts: string[] = [];
    for (let i = 0; i < payload.length; i += size) parts.push(payload.slice(i, i + size));
    const assembled = simulateChunkedEvalDecode(parts);
    const parsed = JSON.parse(assembled);
    expect(parsed).toEqual(original);
  });

  test('single-quoted adapter result chunks still decode correctly', () => {
    const original = { sql: "select 'x'", parameters: { p: 'C:\\\\path' } };
    const payload = JSON.stringify(original);
    const size = 32;
    const parts: string[] = [];
    for (let i = 0; i < payload.length; i += size) parts.push(payload.slice(i, i + size));
    // Simulate single-quoted DAP result for each chunk
    let acc = '';
    for (const c of parts) {
      const dapResult = `'${c}'`;
      acc += decodeDAPString(dapResult);
    }
    const parsed = JSON.parse(acc);
    expect(parsed).toEqual(original);
  });
});
