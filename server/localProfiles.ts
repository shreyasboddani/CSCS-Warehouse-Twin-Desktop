import { randomBytes, randomUUID } from "node:crypto";
import type { openDatabase } from "./database.js";

export function localProfiles(db: ReturnType<typeof openDatabase>) {
  const find = (id: string) => db.prepare(
    "SELECT u.*,t.name AS workspace FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=?",
  ).get(id);
  const list = () => db.prepare("SELECT id,name FROM users ORDER BY rowid").all();
  const activate = (id: string) => db.prepare(
    "INSERT INTO desktop_profile (slot,user_id) VALUES (1,?) ON CONFLICT(slot) DO UPDATE SET user_id=excluded.user_id",
  ).run(id);
  async function create(name: string) {
    const id = randomUUID(), tenantId = randomUUID();
    await db.exec("BEGIN");
    try {
      await db.prepare("INSERT INTO tenants VALUES (?,?)").run(tenantId, name);
      await db.prepare("INSERT INTO users VALUES (?,?,?,?,?,?)").run(id, tenantId, name,
        id + "@profiles.invalid", randomBytes(64).toString("hex"), randomBytes(16).toString("hex"));
      await activate(id);
      await db.exec("COMMIT");
    } catch (error) {
      await db.exec("ROLLBACK");
      throw error;
    }
    return find(id);
  }
  async function current(previous: () => Promise<string | undefined>) {
    const selected = await db.prepare("SELECT user_id FROM desktop_profile WHERE slot=1").get();
    const previousId = selected ? undefined : await previous();
    const existing = selected ? await find(String(selected.user_id)) :
      (previousId ? await find(previousId) : undefined) ??
      await db.prepare(
        "SELECT u.*,t.name AS workspace FROM users u JOIN tenants t ON t.id=u.tenant_id ORDER BY u.rowid LIMIT 1",
      ).get();
    if (!existing) return create("Account 1");
    if (!selected) await activate(String(existing.id));
    return existing;
  }
  async function rename(id: string, name: string) {
    const profile = await find(id);
    if (!profile) return undefined;
    await db.exec("BEGIN");
    try {
      await db.prepare("UPDATE users SET name=? WHERE id=?").run(name, id);
      await db.prepare("UPDATE tenants SET name=? WHERE id=?").run(name, String(profile.tenant_id));
      await db.exec("COMMIT");
    } catch (error) {
      await db.exec("ROLLBACK");
      throw error;
    }
    return find(id);
  }
  return { current, list, create, activate, find, rename };
}
