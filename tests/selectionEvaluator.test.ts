import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs/promises';
import { normalizeSelection } from '../src/utils/normalizeSelection';
import { compileSelectedQuery } from '../src/services/selectionEvaluator';

async function writeTempSchema(contents: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kysely-preview-test-'));
  const file = path.join(dir, 'schema.ts');
  await fs.writeFile(file, contents, 'utf8');
  return file;
}

describe('normalizeSelection', () => {
  test('rewrites this.db. to db.', () => {
    expect(normalizeSelection("this.db.selectFrom('users').selectAll()")).toBe(
      "db.selectFrom('users').selectAll().compile()"
    );
  });

  test('appends .compile() when missing', () => {
    expect(normalizeSelection("db.selectFrom('t').selectAll()")).toBe(
      "db.selectFrom('t').selectAll().compile()"
    );
  });

  test('keeps .compile() if already present', () => {
    expect(normalizeSelection("db.selectFrom('t').compile()"))
      .toBe("db.selectFrom('t').compile()");
  });

  test('prepends db. for known entry points', () => {
    expect(normalizeSelection("selectFrom('t').selectAll()")).toBe(
      "db.selectFrom('t').selectAll().compile()"
    );
    expect(normalizeSelection("insertInto('t').values({a:1})")).toBe(
      "db.insertInto('t').values({a:1}).compile()"
    );
    expect(normalizeSelection("updateTable('t').set({a:1})")).toBe(
      "db.updateTable('t').set({a:1}).compile()"
    );
    expect(normalizeSelection("deleteFrom('t')")).toBe(
      "db.deleteFrom('t').compile()"
    );
  });
});

describe('compileSelectedQuery (with types-only schema)', () => {
  const workspaceFolder = process.cwd();
  const typeOnlySchema = 'export type Database = any';

  test("db.selectFrom('users').selectAll() compiles", async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "db.selectFrom('users').selectAll()",
    });
    expect(sql).toBe('select * from "users"');
    expect(parameters).toEqual([]);
  });

  test("this.db.selectFrom('users').selectAll() normalized to same SQL", async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const a = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "db.selectFrom('users').selectAll()",
    });
    const b = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "this.db.selectFrom('users').selectAll()",
    });
    expect(b.sql).toBe(a.sql);
    expect(b.parameters).toEqual(a.parameters);
  });

  test('insertInto(...) compiles with values', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "insertInto('t').values({a:1})",
    });
    expect(sql).toBe('insert into "t" ("a") values (?)');
    expect(parameters).toEqual([1]);
  });

  test('updateTable(...) compiles with set', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "updateTable('t').set({a:2})",
    });
    expect(sql).toBe('update "t" set "a" = ?');
    expect(parameters).toEqual([2]);
  });

  test('deleteFrom(...) compiles', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "deleteFrom('t')",
    });
    expect(sql).toBe('delete from "t"');
    expect(parameters).toEqual([]);
  });

  test("positional parameters stay as array for literals", async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "db.selectFrom('users').selectAll().where('id', '=', 123)",
    });
    expect(sql).toBe('select * from "users" where "id" = ?');
    expect(parameters).toEqual([123]);
  });

  test("free variables become named placeholders", async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "db.selectFrom('users').selectAll().where('id', '=', reminderId)",
    });
    expect(sql).toBe('select * from "users" where "id" = $reminderId');
    expect(parameters).toEqual({ reminderId: undefined });
  });

  test('this.db normalization still works with free vars', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression:
        "this.db.selectFrom('users').selectAll().where('id', '=', unknownVar)",
    });
    expect(sql).toBe('select * from "users" where "id" = $unknownVar');
    expect(parameters).toEqual({ unknownVar: undefined });
  });
});
// Give ts-node runner enough time in CI
jest.setTimeout(20000);
