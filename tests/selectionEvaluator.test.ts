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
  
  async function tempDoc(dirHint?: string, text = ''): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), dirHint ?? 'kysely-preview-doc-'));
    const file = path.join(dir, 'doc.ts');
    await fs.writeFile(file, text, 'utf8');
    return file;
  }

  test("db.selectFrom('users').selectAll() compiles", async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "db.selectFrom('users').selectAll()",
      documentPath: docPath,
      documentText: '',
    });
    expect(sql).toBe('select * from "users"');
    expect(parameters).toEqual({});
  });

  test("this.db.selectFrom('users').selectAll() normalized to same SQL", async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const a = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "db.selectFrom('users').selectAll()",
      documentPath: docPath,
      documentText: '',
    });
    const b = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "this.db.selectFrom('users').selectAll()",
      documentPath: docPath,
      documentText: '',
    });
    expect(b.sql).toBe(a.sql);
    expect(b.parameters).toEqual(a.parameters);
  });

  test('insertInto(...) compiles with values', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "insertInto('t').values({a:1})",
      documentPath: docPath,
      documentText: '',
    });
    expect(sql).toBe('insert into "t" ("a") values (1)');
    expect(parameters).toEqual({});
  });

  test('updateTable(...) compiles with set', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "updateTable('t').set({a:2})",
      documentPath: docPath,
      documentText: '',
    });
    expect(sql).toBe('update "t" set "a" = 2');
    expect(parameters).toEqual({});
  });

  test('deleteFrom(...) compiles', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "deleteFrom('t')",
      documentPath: docPath,
      documentText: '',
    });
    expect(sql).toBe('delete from "t"');
    expect(parameters).toEqual({});
  });

  test('trims trailing semicolon in selection', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "db.selectFrom('t').selectAll();",
      documentPath: docPath,
      documentText: '',
    });
    expect(sql).toBe('select * from "t"');
    expect(parameters).toEqual({});
  });

  test("positional literal is inlined", async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "db.selectFrom('users').selectAll().where('id', '=', 123)",
      documentPath: docPath,
      documentText: '',
    });
    expect(sql).toBe('select * from "users" where "id" = 123');
    expect(parameters).toEqual({});
  });

  test("free variables become named placeholders", async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "db.selectFrom('users').selectAll().where('id', '=', reminderId)",
      documentPath: docPath,
      documentText: '',
    });
    expect(sql).toBe('select * from "users" where "id" = $reminderId');
    expect(parameters).toEqual({ reminderId: undefined });
  });

  test('this.db normalization still works with free vars', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression:
        "this.db.selectFrom('users').selectAll().where('id', '=', unknownVar)",
      documentPath: docPath,
      documentText: '',
    });
    expect(sql).toBe('select * from "users" where "id" = $unknownVar');
    expect(parameters).toEqual({ unknownVar: undefined });
  });

  test('imported function call resolves and compiles', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    // Prepare a temp directory with a helper module
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kysely-preview-import-'));
    const helperPath = path.join(dir, 'helpers.ts');
    await fs.writeFile(
      helperPath,
      `import { sql } from 'kysely';\nexport function withConversationForm(_qb: any) {\n  return sql\`42\`.as('answer');\n}\n`,
      'utf8'
    );

    // Simulate a document that imports the helper and contains a query using it
    const docPath = path.join(dir, 'doc.ts');
    const documentText = `import { withConversationForm } from './helpers'\n// some code...`;
    await fs.writeFile(docPath, documentText, 'utf8');

    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression:
        "db.selectFrom('conversationReminders').select((qb) => [withConversationForm(qb)])",
      documentPath: docPath,
      documentText,
    });

    expect(sql).toMatch(/^select\s+42\s+as\s+/i);
    expect(sql).toContain('from "conversationReminders"');
    expect(parameters).toEqual({});
  });

  test('multi-statement selection compiles last query and strips execute calls', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const selection = `
const ids = db.selectFrom('things').selectAll();
const countQuery = ids.clearSelect().select(sql<number>\`count(*)\`.as('count'));
const scoped = ids.as('scope');
const query = db.selectFrom(scoped).selectAll();
await countQuery.executeTakeFirstOrThrow();
`;

    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: selection,
      documentPath: docPath,
      documentText: '',
    });

    expect(sql.toLowerCase()).toContain('select');
    expect(sql.toLowerCase()).toContain('from');
    expect(sql).toMatch(/"scope"/);
    expect(parameters).toEqual({});
    expect(sql.includes('?')).toBe(false);
  });

  // New tests for enums/booleans and mixed cases
  test('enum variable compiles to $status', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "db.selectFrom('users').selectAll().where('status', '=', status)",
      documentPath: docPath,
      documentText: '',
    });
    expect(sql).toBe('select * from "users" where "status" = $status');
    expect(parameters).toEqual({ status: undefined });
  });

  test('boolean variable compiles to $isDraft', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression: "db.selectFrom('posts').selectAll().where('isDraft', '=', isDraft)",
      documentPath: docPath,
      documentText: '',
    });
    expect(sql).toBe('select * from "posts" where "isDraft" = $isDraft');
    expect(parameters).toEqual({ isDraft: undefined });
  });

  test('mixed free vars and literals have no bare question marks', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    const docPath = await tempDoc();
    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression:
        "db.selectFrom('things').selectAll().where('status', '=', status).where('limit', '=', 10).where('flag', '=', isDraft)",
      documentPath: docPath,
      documentText: '',
    });
    expect(sql).toBe('select * from "things" where "status" = $status and "limit" = 10 and "flag" = $isDraft');
    expect(parameters).toEqual({ status: undefined, isDraft: undefined });
    expect(sql.includes('?')).toBe(false);
  });

  test('imported enum constant is inlined as string', async () => {
    const schemaPath = await writeTempSchema(typeOnlySchema);
    // Create a temp enum module
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kysely-preview-enum-'));
    const enumPath = path.join(dir, 'enums.ts');
    await fs.writeFile(
      enumPath,
      `export enum Status { Active = 'active', Inactive = 'inactive' }\n`,
      'utf8'
    );
    const docPath = path.join(dir, 'doc.ts');
    const documentText = `import { Status } from './enums'\n// use Status.Active`;
    await fs.writeFile(docPath, documentText, 'utf8');

    const { sql, parameters } = await compileSelectedQuery({
      workspaceFolder,
      schemaPath,
      selectedExpression:
        "db.selectFrom('users').selectAll().where('status', '=', Status.Active)",
      documentPath: docPath,
      documentText,
    });

    expect(sql).toBe("select * from \"users\" where \"status\" = 'active'");
    expect(parameters).toEqual({});
  });
});
// Give ts-node runner enough time in CI
jest.setTimeout(20000);
