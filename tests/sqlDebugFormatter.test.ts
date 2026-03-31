import { formatSqlWithParams, formatSqlPretty } from '../src/utils/sqlDebugFormatter';

describe('formatSqlWithParams', () => {
  test('replaces numeric $1, $2 with literals', () => {
    const sql = 'select * from t where id = $1 and name = $2';
    const out = formatSqlWithParams({ sql, parameters: [123, 'Alice'] });
    expect(out).toBe("select * from t where id = 123 and name = 'Alice'");
  });

  test('numeric placeholders do not collide ($1 vs $10)', () => {
    const sql = 'where a=$1 and b=$10';
    const out = formatSqlWithParams({ sql, parameters: [1,2,3,4,5,6,7,8,9,99] });
    expect(out).toBe("where a=1 and b=99");
  });

  test('replaces positional ? in order', () => {
    const sql = 'where id = ? and flag = ?';
    const out = formatSqlWithParams({ sql, parameters: [1, true] });
    expect(out).toBe('where id = 1 and flag = true');
  });

  test('replaces named placeholders with object parameters', () => {
    const sql = 'where id = $reminderId and name = $name and extra = $extra';
    const out = formatSqlWithParams({ sql, parameters: { reminderId: undefined, name: 'Bob', extra: 42 } });
    expect(out).toBe("where id = null and name = 'Bob' and extra = 42");
  });

  test('supports booleans and null for named placeholders', () => {
    const sql = 'where is_active = $isActive and deleted_at is $deleted';
    const out = formatSqlWithParams({ sql, parameters: { isActive: true, deleted: null } });
    expect(out).toBe('where is_active = true and deleted_at is null');
  });

  test('handles large queries without truncation', () => {
    const sql = [
      'WITH a AS (SELECT * FROM t1)',
      'SELECT a.id, b.name',
      'FROM a',
      'JOIN t2 b ON b.id = a.id',
      'UNION',
      'SELECT id, name FROM t3',
      'ORDER BY id DESC',
      'LIMIT 100'
    ].join(' ');
    const out = formatSqlWithParams({ sql, parameters: [] });
    expect(out).toBe(sql); // no placeholders => unchanged
    expect(out.length).toBe(sql.length);
  });
});

describe('formatSqlPretty', () => {
  test('formats basic SQL without throwing', () => {
    const sql = 'select id, name from users where id=1 and name=\'A\'';
    const pretty = formatSqlPretty(sql);
    expect(typeof pretty).toBe('string');
    expect(pretty.toLowerCase()).toContain('select');
    expect(pretty).not.toHaveLength(0);
  });
});
