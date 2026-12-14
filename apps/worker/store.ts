export class Fault extends Error {
  constructor(
    message: string,
    public status = 400,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
export function check(ok: unknown, code: string, status = 400): asserts ok {
  if (!ok) throw new Fault(code, status);
}
export type Change = { k: string; v: unknown };
export interface Store {
  read<T>(k: string): Promise<T | undefined>;
  range<T>(
    prefix: string,
    before?: number,
    after?: number,
    n?: number,
  ): Promise<T[]>;
  commit(root: string, version: number, changes: Change[]): Promise<void>;
}
export const row = (prefix: string, n: number) =>
  prefix + String(n).padStart(15, "0");
export class Memory implements Store {
  data = new Map<string, unknown>();
  async read<T>(k: string) {
    return structuredClone(this.data.get(k)) as T | undefined;
  }
  async range<T>(
    prefix: string,
    before = Number.MAX_SAFE_INTEGER,
    after: number | undefined = undefined,
    n = 100,
  ) {
    const keys = [...this.data.keys()]
      .filter(
        (k) =>
          k.startsWith(prefix) &&
          k < row(prefix, before) &&
          k > row(prefix, after ?? 0),
      )
      .sort();
    return structuredClone(
      (after !== undefined ? keys.slice(0, n) : keys.slice(-n)).map((k) =>
        this.data.get(k),
      ),
    ) as T[];
  }
  async commit(root: string, version: number, changes: Change[]) {
    check((this.data.get("v:" + root) ?? 0) === version, "CONFLICT", 409);
    for (const { k, v } of structuredClone(changes)) this.data.set(k, v);
    this.data.set("v:" + root, version + 1);
  }
}
export class Persistent implements Store {
  constructor(private db: D1Database) {}
  async read<T>(k: string) {
    const r = await this.db
      .prepare("SELECT value FROM records WHERE key=?")
      .bind(k)
      .first<string>("value");
    return r === null ? undefined : (JSON.parse(r) as T);
  }
  async range<T>(
    prefix: string,
    before = Number.MAX_SAFE_INTEGER,
    after: number | undefined = undefined,
    n = 100,
  ) {
    const q =
      "SELECT value FROM records WHERE key>? AND key<? ORDER BY key " +
      (after !== undefined ? "ASC" : "DESC") +
      " LIMIT ?";
    const { results } = await this.db
      .prepare(q)
      .bind(row(prefix, after ?? 0), row(prefix, before), n)
      .all<{ value: string }>();
    return (after !== undefined ? results : results.reverse()).map(
      (x) => JSON.parse(x.value) as T,
    );
  }
  async commit(root: string, version: number, changes: Change[]) {
    const op = crypto.randomUUID(),
      guard = "v:" + root;
    const first = this.db
      .prepare(
        "INSERT INTO records(key,value,op) SELECT ?,?,? WHERE ?=0 OR EXISTS(SELECT 1 FROM records WHERE key=?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,op=excluded.op WHERE records.value=?",
      )
      .bind(guard, String(version + 1), op, version, guard, String(version));
    const sql =
      "INSERT INTO records(key,value,op) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM records WHERE key=? AND op=?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,op=excluded.op";
    const [result] = await this.db.batch([
      first,
      ...changes.map((c) =>
        this.db.prepare(sql).bind(c.k, JSON.stringify(c.v), op, guard, op),
      ),
    ]);
    check(result.meta.changes === 1, "CONFLICT", 409);
  }
}
export async function hash(s: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
export const uid = () => crypto.randomUUID().replaceAll("-", "");
