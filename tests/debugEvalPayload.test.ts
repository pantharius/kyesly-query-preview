import { decodeDAPString, parseCompiledEvalOutput } from '../src/utils/debugEvalPayload';

describe('decodeDAPString', () => {
  test('unwraps nested quoted strings', () => {
    const s = decodeDAPString('"\"hello\""');
    expect(s.includes('hello')).toBe(true);
  });
});

describe('parseCompiledEvalOutput', () => {
  test('parses __KYS__ encoded compiled payload', () => {
    const payload = { sql: 'select 1', parameters: [1] };
    const raw = '__KYS__' + encodeURIComponent(JSON.stringify(payload));
    const res = parseCompiledEvalOutput(raw);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.sql).toBe('select 1');
      expect(res.value.parameters).toEqual([1]);
    }
  });

  test('handles invalid JSON input', () => {
    const raw = '__KYS__' + '%7Binvalid';
    const res = parseCompiledEvalOutput(raw);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('invalid_json');
  });

  test('detects non-Kysely objects (__NO_COMPILE__)', () => {
    const res = parseCompiledEvalOutput('__NO_COMPILE__');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('no_compile');
  });
});
