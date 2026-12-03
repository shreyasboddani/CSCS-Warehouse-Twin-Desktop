import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { openDatabase } from "./database.js";
import {
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { imageUploadSchema, imageSignature } from "../src/domain/media.js";
import { draftInputSchema } from "../src/domain/drafts.js";
import {
  applyAutomation,
  automationCommandSchema,
} from "../src/domain/automation.js";
import type { DesignDraft, DraftInput } from "../src/domain/drafts.js";
import {
  configSchema,
  generateLayout,
  recordSchema,
  validateRecordSet,
  validateRecordChange,
  validateRecord,
  showcaseWarehouse,
} from "../src/domain/warehouse.js";
import type { Warehouse, Activity } from "../src/domain/warehouse.js";
import { importCsv, importItemMaster } from "../src/domain/csv.js";
import { cartonProfileSchema, itemKey, itemMasterEntrySchema, unitDimensionsSchema } from "../src/domain/itemMaster.js";
import { applyOperation, operationSchema } from "../src/domain/operations.js";
import { runtimeConfig } from "./runtime.js";
import { localProfiles } from "./localProfiles.js";
import { localPhotoPath, portableFormat, portableLimit, portableSchema } from "../src/domain/portableWarehouse.js";

const scrypt = promisify(scryptCallback);
const credentials = z.object({
  email: z
    .string()
    .email()
    .max(200)
    .transform((v) => v.toLowerCase()),
  password: z.string().min(10).max(128),
});
const registration = credentials.extend({
  name: z.string().trim().min(2).max(80),
  workspace: z.string().trim().min(2).max(80),
});
type User = {
  id: string;
  tenant_id: string;
  name: string;
  email: string;
  password: string;
  salt: string;
  workspace: string;
};
class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
async function readBody(req: IncomingMessage, limitBytes = 1048576): Promise<unknown> {
  if (!req.headers["content-type"]?.includes("application/json"))
    throw new HttpError(415, "Use JSON for this request.");
  const parsedBody = (req as IncomingMessage & { body?: unknown }).body;
  if (parsedBody !== undefined) {
    const serialized =
      typeof parsedBody === "string" ? parsedBody : JSON.stringify(parsedBody);
    if (Buffer.byteLength(serialized) > limitBytes)
      throw new HttpError(413, "Request is too large.");
    try {
      return typeof parsedBody === "string"
        ? JSON.parse(parsedBody)
        : parsedBody;
    } catch {
      throw new HttpError(400, "Invalid JSON.");
    }
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk);
    if (size > limitBytes) throw new HttpError(413, "Request is too large.");
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "Invalid JSON.");
  }
}
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function createApplication(
  databasePath = process.env.DB_PATH || "./var/warehouse.db",
  connectionString = process.env.DATABASE_URL,
  staticRoot = resolve("dist"),
  options: { localProfiles?: boolean } = {},
) {
  if (process.env.VERCEL && !process.env.DATABASE_URL)
    throw new Error("Vercel requires a managed DATABASE_URL.");
  const db = openDatabase(databasePath, connectionString);
  if (options.localProfiles && db.remote) throw new Error("Local profiles require the desktop database.");
  const profiles = options.localProfiles ? localProfiles(db) : undefined;
  const ready = db.exec(`
    ${db.remote ? "BEGIN; SELECT pg_advisory_xact_lock(748201);" : "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;"}
    CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, salt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires BIGINT NOT NULL);
    CREATE TABLE IF NOT EXISTS warehouses (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), version INTEGER NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS design_drafts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), version INTEGER NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS draft_tenant ON design_drafts(tenant_id);
    CREATE INDEX IF NOT EXISTS warehouse_tenant ON warehouses(tenant_id);
    CREATE TABLE IF NOT EXISTS archived_warehouses (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), version INTEGER NOT NULL, payload TEXT NOT NULL, archived_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS archived_warehouse_tenant ON archived_warehouses(tenant_id);
    CREATE TABLE IF NOT EXISTS record_images (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), warehouse_id TEXT NOT NULL, mime TEXT NOT NULL, data TEXT NOT NULL, digest TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(tenant_id,warehouse_id,digest));
    CREATE INDEX IF NOT EXISTS record_image_tenant ON record_images(tenant_id,warehouse_id);
    CREATE TABLE IF NOT EXISTS auth_attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset BIGINT NOT NULL);
    CREATE INDEX IF NOT EXISTS auth_attempt_expiry ON auth_attempts(reset);
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
    ${profiles ? "CREATE TABLE IF NOT EXISTS desktop_profile (slot INTEGER PRIMARY KEY CHECK (slot = 1), user_id TEXT NOT NULL REFERENCES users(id));" : ""}
    ${db.remote ? "COMMIT;" : ""}
  `);
  void ready.catch(() => undefined);
  let passwordJobs = 0;
  async function derivePassword(password: string, salt: string) {
    if (passwordJobs >= 8)
      throw new HttpError(503, "Sign-in is busy. Try again shortly.");
    passwordJobs += 1;
    try {
      return (await scrypt(password, salt, 64)) as Buffer;
    } finally {
      passwordJobs -= 1;
    }
  }
  async function limit(key: string, maximum: number) {
    const now = Date.now();
    await db.prepare("DELETE FROM auth_attempts WHERE reset<?").run(now);
    const result = await db
      .prepare(
        `INSERT INTO auth_attempts (key,count,reset) VALUES (?,1,?)
      ON CONFLICT(key) DO UPDATE SET count=auth_attempts.count+1 RETURNING count`,
      )
      .get(hash(key), now + 900000);
    if (Number(result?.count) > maximum)
      throw new HttpError(
        429,
        "Too many attempts. Try again in a few minutes.",
      );
  }
  async function sessionUser(req: IncomingMessage): Promise<User | undefined> {
    const cookie = req.headers.cookie
      ?.split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith("wt_session="))
      ?.slice(11);
    if (!cookie) return undefined;
    return (await db
      .prepare(
        "SELECT u.*, t.name AS workspace FROM sessions s JOIN users u ON u.id=s.user_id JOIN tenants t ON t.id=u.tenant_id WHERE s.token=? AND s.expires>?",
      )
      .get(hash(cookie), Date.now())) as User | undefined;
  }
  async function userFor(req: IncomingMessage): Promise<User | undefined> {
    if (!profiles) return sessionUser(req);
    return await profiles.current(async () => (await sessionUser(req))?.id) as User;
  }
  function publicUser(u: User) {
    return { id: u.id, name: u.name, email: profiles ? "" : u.email, workspace: u.workspace };
  }
  async function establishSession(res: ServerResponse, userId: string) {
    const token = randomBytes(32).toString("hex");
    await db.prepare("DELETE FROM sessions WHERE expires<?").run(Date.now());
    await db
      .prepare("INSERT INTO sessions VALUES (?,?,?)")
      .run(hash(token), userId, Date.now() + 604800000);
    res.setHeader(
      "Set-Cookie",
      `wt_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
    );
  }
  function event(
    user: User,
    entityId: string,
    action: string,
    message: string,
  ): Activity {
    return {
      id: randomUUID(),
      at: new Date().toISOString(),
      entityId,
      action,
      message,
      actor: user.name,
    };
  }
  async function getWarehouse(id: string, user: User): Promise<Warehouse> {
    const row = (await db
      .prepare("SELECT payload FROM warehouses WHERE id=? AND tenant_id=?")
      .get(id, user.tenant_id)) as { payload: string } | undefined;
    if (!row) throw new HttpError(404, "Warehouse not found.");
    return JSON.parse(row.payload);
  }
  async function saveWarehouse(
    w: Warehouse,
    user: User,
    expectedVersion: number,
    simulationOnly = false,
  ) {
    const issue = simulationOnly ? null : validateRecordSet(w.records, w.config);
    if (issue) throw new HttpError(422, issue);
    const updated = {
      ...w,
      version: expectedVersion + 1,
      updatedAt: new Date().toISOString(),
      events: w.events.slice(-2000),
    };
    const result = await db
      .prepare(
        "UPDATE warehouses SET payload=?,version=? WHERE id=? AND tenant_id=? AND version=?",
      )
      .run(
        JSON.stringify(updated),
        updated.version,
        w.id,
        user.tenant_id,
        expectedVersion,
      );
    if (!result.changes)
      throw new HttpError(
        409,
        "This warehouse changed in another session. Reload before saving.",
      );
    return updated;
  }
  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    let pathname = "";
    const method = req.method || "GET";
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-Request-ID", randomUUID());
    function json(value: unknown, status = 200) {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify(value));
    }
    try {
      await ready;
      try {
        pathname = new URL(req.url || "/", "http://localhost").pathname;
        decodeURIComponent(pathname);
      } catch {
        throw new HttpError(400, "Invalid request path.");
      }
      if (pathname.startsWith("/api/"))
        res.setHeader("Cache-Control", "no-store");
      if (!["GET", "HEAD"].includes(method)) {
        const origin = req.headers.origin;
        const expected =
          (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL
            ? `https://${process.env.VERCEL_URL}`
            : process.env.PUBLIC_ORIGIN) || `http://${req.headers.host}`;
        if (!origin || origin !== expected)
          throw new HttpError(403, "Request origin is not allowed.");
      }
      if (pathname === "/api/v1/health" && method === "GET") {
        await db.prepare("SELECT 1").get();
        json({ ok: true });
        return;
      }
      if (pathname === "/api/v1/auth/me" && method === "GET") {
        const u = await userFor(req);
        json({ user: u ? publicUser(u) : null });
        return;
      }
      if (
        ["/api/v1/auth/register", "/api/v1/auth/login"].includes(pathname) &&
        method === "POST"
      ) {
        if (profiles) throw new HttpError(404, "This desktop app uses local profiles.");
        const ip = process.env.VERCEL
          ? String(req.headers["x-forwarded-for"] || "unknown")
              .split(",")[0]
              .trim()
          : req.socket.remoteAddress || "unknown";
        await limit("ip:" + ip, 120);
        const body = await readBody(req);
        const identity = credentials.parse(body);
        await limit("account:" + hash(identity.email), 15);
        if (pathname.endsWith("register")) {
          const data = registration.parse(body);
          if (
            await db
              .prepare("SELECT id FROM users WHERE email=?")
              .get(data.email)
          )
            throw new HttpError(
              409,
              "An account with this email already exists.",
            );
          const salt = randomBytes(16).toString("hex");
          const password = (await derivePassword(data.password, salt)).toString(
            "hex",
          );
          const id = randomUUID();
          const tenantId = randomUUID();
          if (
            await db
              .prepare("SELECT id FROM users WHERE email=?")
              .get(data.email)
          )
            throw new HttpError(
              409,
              "An account with this email already exists.",
            );
          await db.exec("BEGIN");
          try {
            await db
              .prepare("INSERT INTO tenants VALUES (?,?)")
              .run(tenantId, data.workspace);
            await db
              .prepare("INSERT INTO users VALUES (?,?,?,?,?,?)")
              .run(id, tenantId, data.name, data.email, password, salt);
            await db.exec("COMMIT");
          } catch (e) {
            await db.exec("ROLLBACK");
            throw e;
          }
          await establishSession(res, id);
          json(
            {
              user: {
                id,
                name: data.name,
                email: data.email,
                workspace: data.workspace,
              },
            },
            201,
          );
        } else {
          const data = credentials.parse(body);
          const user = (await db
            .prepare(
              "SELECT u.*,t.name AS workspace FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE email=?",
            )
            .get(data.email)) as User | undefined;
          const derived = (await derivePassword(
            data.password,
            user?.salt || "missing-account-salt",
          )) as Buffer;
          if (
            !user ||
            !timingSafeEqual(Buffer.from(user.password, "hex"), derived)
          )
            throw new HttpError(401, "Email or password is incorrect.");
          await establishSession(res, user.id);
          json({ user: publicUser(user) });
        }
        return;
      }
      if (pathname.startsWith("/api/")) {
        const user = await userFor(req);
        if (!user) throw new HttpError(401, "Sign in to continue.");
        if (profiles) {
          const match = pathname.match(/^\/api\/v1\/desktop\/profiles(?:\/([a-zA-Z0-9-]+))?(?:\/(activate))?$/);
          if (match) {
            const [, id, action] = match;
            if (!id && method === "GET") {
              json({ profiles: await profiles.list(), activeId: user.id });
              return;
            }
            if (id && action && method === "POST") {
              const selected = await profiles.find(id) as User | undefined;
              if (!selected) throw new HttpError(404, "Local profile not found.");
              await profiles.activate(id);
              json({ user: publicUser(selected) });
              return;
            }
            if ((!id && method === "POST") || (id && !action && method === "PATCH")) {
              const name = z.object({ name: z.string().trim().min(1).max(80) }).parse(await readBody(req)).name;
              const local = await profiles.list();
              if (local.some(profile => profile.id !== id && String(profile.name).toLowerCase() === name.toLowerCase()))
                throw new HttpError(409, "A local profile already uses this name.");
              const saved = (id ? await profiles.rename(id, name) : await profiles.create(name)) as User | undefined;
              if (!saved) throw new HttpError(404, "Local profile not found.");
              json({ user: publicUser(id && id !== user.id ? user : saved) }, id ? 200 : 201);
              return;
            }
            throw new HttpError(405, "This profile action is not supported.");
          }
        }
        if (pathname === "/api/v1/auth/logout" && method === "POST") {
          if (profiles) throw new HttpError(404, "Switch profiles in the desktop app.");
          const token = req.headers.cookie
            ?.split(";")
            .map((s) => s.trim())
            .find((s) => s.startsWith("wt_session="))
            ?.slice(11);
          if (token)
            await db
              .prepare("DELETE FROM sessions WHERE token=?")
              .run(hash(token));
          res.setHeader(
            "Set-Cookie",
            "wt_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
          );
          json({ ok: true });
          return;
        }
        if (profiles) {
          const transfer = pathname.match(/^\/api\/v1\/desktop\/warehouses\/([a-f0-9-]{36})\/export$/);
          if (transfer && method === "GET") {
            const warehouse = await getWarehouse(transfer[1], user);
            const referenced = new Set(warehouse.records.flatMap(record => {
              const match = localPhotoPath.exec(record.imageUrl ?? "");
              return match?.[1] === warehouse.id ? [match[2]] : [];
            }));
            const photos = [];
            let total = 0;
            for (const id of referenced) {
              const photo = await db.prepare("SELECT id,mime,data FROM record_images WHERE id=? AND warehouse_id=? AND tenant_id=?")
                .get(id, warehouse.id, user.tenant_id);
              if (!photo) continue;
              total += String(photo.data).length;
              if (total > portableLimit) throw new HttpError(413, "The warehouse export exceeds 32 MB.");
              photos.push(photo);
            }
            const { id, config, records, itemMaster, events } = warehouse;
            const bundle = { format: portableFormat, version: 1, warehouse: { id, config, records, itemMaster, events }, photos };
            const bytes = JSON.stringify(bundle);
            if (Buffer.byteLength(bytes) > portableLimit) throw new HttpError(413, "The warehouse export exceeds 32 MB.");
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            res.end(bytes);
            return;
          }
          if (pathname === "/api/v1/desktop/warehouses/import" && method === "POST") {
            const bundle = portableSchema.parse(await readBody(req, portableLimit));
            const seed = bundle.warehouse;
            const layout = generateLayout(seed.config);
            if (layout.errors.length) throw new HttpError(422, layout.errors[0]);
            const id = randomUUID();
            const at = new Date().toISOString();
            const photos = new Map<string, { id: string; data: string; mime: string; digest: string }>();
            const byDigest = new Map<string, string>();
            for (const photo of bundle.photos) {
              const bytes = Buffer.from(photo.data, "base64");
              if (!imageSignature(bytes, photo.mime) || bytes.toString("base64") !== photo.data || photos.has(photo.id))
                throw new HttpError(422, "The warehouse file contains an invalid photo.");
              const digest = createHash("sha256").update(bytes).digest("hex");
              const imageId = byDigest.get(digest) ?? randomUUID();
              byDigest.set(digest, imageId);
              photos.set(photo.id, { id: imageId, digest, mime: photo.mime, data: photo.data });
            }
            const records = seed.records.map(record => {
              const ref = localPhotoPath.exec(record.imageUrl ?? "");
              if (!ref) return record;
              const image = ref[1] === seed.id ? photos.get(ref[2]) : undefined;
              return { ...record, imageUrl: image ? `/api/v1/warehouses/${id}/images/${image.id}` : undefined };
            });
            const issue = validateRecordSet(records, seed.config);
            if (issue) throw new HttpError(422, issue);
            const warehouse: Warehouse = { ...seed, id, records, version: 1, createdAt: at, updatedAt: at,
              events: [...seed.events.map(entry => ({ ...entry, entityId: entry.entityId === seed.id ? id : entry.entityId })),
                event(user, id, "Warehouse imported", "Created a local copy from a portable warehouse file.")].slice(-2000) };
            await db.exec("BEGIN");
            try {
              await db.prepare("INSERT INTO warehouses VALUES (?,?,?,?)").run(id, user.tenant_id, 1, JSON.stringify(warehouse));
              for (const photo of photos.values()) {
                await db.prepare("INSERT INTO record_images VALUES (?,?,?,?,?,?,?) ON CONFLICT (tenant_id,warehouse_id,digest) DO NOTHING")
                  .run(photo.id, user.tenant_id, id, photo.mime, photo.data, photo.digest, at);
              }
              await db.exec("COMMIT");
            } catch (error) {
              await db.exec("ROLLBACK");
              throw error;
            }
            json({ warehouse }, 201);
            return;
          }
        }

        if (pathname === "/api/v1/drafts" && method === "GET") {
          const rows = (await db
            .prepare(
              "SELECT payload FROM design_drafts WHERE tenant_id=? ORDER BY updated_at DESC",
            )
            .all(user.tenant_id)) as { payload: string }[];
          json({
            drafts: rows
              .map((r) => JSON.parse(r.payload) as DesignDraft)
              .filter((d) => !d.completed),
          });
          return;
        }
        const draftMatch = pathname.match(
          /^\/api\/v1\/drafts(?:\/([a-zA-Z0-9-]+))?(?:\/(complete))?$/,
        );
        if (draftMatch) {
          const draftId = draftMatch[1],
            row = draftId
              ? ((await db
                  .prepare(
                    "SELECT payload,version FROM design_drafts WHERE id=? AND tenant_id=?",
                  )
                  .get(draftId, user.tenant_id)) as
                  { payload: string; version: number } | undefined)
              : undefined;
          if (draftId && !row)
            throw new HttpError(404, "Design draft not found.");
          if (method === "GET" && row) {
            json({ draft: JSON.parse(row.payload) });
            return;
          }
          if (
            (method === "POST" && !draftId) ||
            (method === "PUT" && row) ||
            (method === "POST" && row && draftMatch[2])
          ) {
            const body = await readBody(req),
              input = draftMatch[2]
                ? z.object({ version: z.number().int().min(1) }).parse(body)
                : draftInputSchema.parse(body);
            if (row && input.version !== row.version)
              throw new HttpError(
                409,
                "This draft was changed in another tab. Reload before saving.",
              );
            if ("warehouseId" in input && input.warehouseId)
              await getWarehouse(input.warehouseId, user);
            if (!row) {
              const count = await db
                .prepare("SELECT payload FROM design_drafts WHERE tenant_id=?")
                .all(user.tenant_id);
              if (
                (count as { payload: string }[]).filter(
                  (r) => !(JSON.parse(r.payload) as DesignDraft).completed,
                ).length >= 200
              )
                throw new HttpError(
                  422,
                  "This workspace has reached its draft limit.",
                );
            }
            const at = new Date().toISOString(),
              old = row ? (JSON.parse(row.payload) as DesignDraft) : undefined;
            const draft: DesignDraft = draftMatch[2]
              ? {
                  ...old!,
                  version: row!.version + 1,
                  updatedAt: at,
                  completed: true,
                }
              : {
                  ...(input as DraftInput),
                  id: draftId || randomUUID(),
                  version: (row?.version || 0) + 1,
                  createdAt: old?.createdAt || at,
                  updatedAt: at,
                  completed: false,
                };
            if (row) {
              const result = await db
                .prepare(
                  "UPDATE design_drafts SET payload=?,version=?,updated_at=? WHERE id=? AND tenant_id=? AND version=?",
                )
                .run(
                  JSON.stringify(draft),
                  draft.version,
                  at,
                  draft.id,
                  user.tenant_id,
                  row.version,
                );
              if (!result.changes)
                throw new HttpError(
                  409,
                  "Draft changed. Reload before saving.",
                );
            } else
              await db
                .prepare("INSERT INTO design_drafts VALUES (?,?,?,?,?)")
                .run(
                  draft.id,
                  user.tenant_id,
                  draft.version,
                  JSON.stringify(draft),
                  at,
                );
            json({ draft }, row ? 200 : 201);
            return;
          }
        }
        if (pathname === "/api/v1/warehouses/archived" && method === "GET") {
          const rows = (await db
            .prepare(
              "SELECT id,version,payload,archived_at FROM archived_warehouses WHERE tenant_id=? ORDER BY archived_at DESC",
            )
            .all(user.tenant_id)) as {
            id: string;
            version: number;
            payload: string;
            archived_at: string;
          }[];
          json({
            warehouses: rows.map((r) => ({
              id: r.id,
              version: r.version,
              name: (JSON.parse(r.payload) as Warehouse).config.name,
              archivedAt: r.archived_at,
            })),
          });
          return;
        }
        const restoreMatch = pathname.match(
          /^\/api\/v1\/warehouses\/([a-zA-Z0-9-]+)\/restore$/,
        );
        if (restoreMatch && method === "POST") {
          const body = z
            .object({ version: z.number().int().min(1) })
            .parse(await readBody(req));
          const row = (await db
            .prepare(
              "SELECT payload,version FROM archived_warehouses WHERE id=? AND tenant_id=?",
            )
            .get(restoreMatch[1], user.tenant_id)) as
            { payload: string; version: number } | undefined;
          if (!row) throw new HttpError(404, "Archived warehouse not found.");
          if (body.version !== row.version)
            throw new HttpError(
              409,
              "Archived warehouse changed. Reload before restoring.",
            );
          const warehouse = JSON.parse(row.payload) as Warehouse;
          warehouse.version += 1;
          warehouse.updatedAt = new Date().toISOString();
          warehouse.events = [
            ...warehouse.events,
            event(
              user,
              warehouse.id,
              "Warehouse restored",
              "Restored the warehouse and its operational records.",
            ),
          ].slice(-2000);
          await db.exec("BEGIN");
          try {
            await db
              .prepare("INSERT INTO warehouses VALUES (?,?,?,?)")
              .run(
                warehouse.id,
                user.tenant_id,
                warehouse.version,
                JSON.stringify(warehouse),
              );
            await db
              .prepare(
                "DELETE FROM archived_warehouses WHERE id=? AND tenant_id=?",
              )
              .run(warehouse.id, user.tenant_id);
            await db.exec("COMMIT");
          } catch (e) {
            await db.exec("ROLLBACK");
            throw e;
          }
          json({ warehouse });
          return;
        }
        if (pathname === "/api/v1/warehouses" && method === "GET") {
          const rows = (await db
            .prepare(
              "SELECT payload FROM warehouses WHERE tenant_id=? ORDER BY id DESC",
            )
            .all(user.tenant_id)) as { payload: string }[];
          json({ warehouses: rows.map((r) => JSON.parse(r.payload)) });
          return;
        }
        if (pathname === "/api/v1/warehouses" && method === "POST") {
          const body = z
            .object({
              config: configSchema.optional(),
              example: z.boolean().optional(),
            })
            .parse(await readBody(req));
          const seed = body.example
            ? showcaseWarehouse()
            : { config: configSchema.parse(body.config), records: [], itemMaster: undefined };
          const layout = generateLayout(seed.config);
          if (layout.errors.length) throw new HttpError(422, layout.errors[0]);
          const id = randomUUID();
          const at = new Date().toISOString();
          const w: Warehouse = {
            id,
            config: seed.config,
            records: seed.records,
            itemMaster: seed.itemMaster,
            events: [
              event(
                user,
                id,
                "Created",
                body.example
                  ? "Created an example warehouse with clearly labeled example records."
                  : "Mapped a new warehouse.",
              ),
            ],
            version: 1,
            createdAt: at,
            updatedAt: at,
          };
          await db
            .prepare("INSERT INTO warehouses VALUES (?,?,?,?)")
            .run(id, user.tenant_id, 1, JSON.stringify(w));
          json({ warehouse: w }, 201);
          return;
        }
        const actionMatch = pathname.match(
          /^\/api\/v1\/warehouses\/([a-zA-Z0-9-]+)\/(import|item-master|operations|packaging)$/,
        );
        if (actionMatch && method === "POST") {
          const warehouse = await getWarehouse(actionMatch[1], user);
          const body = z
            .object({
              version: z.number().int().min(1),
              csv: z.string().max(1000000).optional(),
              operation: operationSchema.optional(),
              packaging: z.object({
                recordId: z.string().trim().min(1).max(120),
                profile: cartonProfileSchema,
                dimensions: unitDimensionsSchema.optional(),
              }).optional(),
            })
            .parse(await readBody(req));
          if (body.version !== warehouse.version)
            throw new HttpError(
              409,
              "This warehouse changed. Reload before saving.",
            );
          if (actionMatch[2] === "packaging") {
            if (!body.packaging) throw new HttpError(422, "Choose a packaging style.");
            const { recordId, profile, dimensions } = body.packaging;
            const record = warehouse.records.find((row) => row.id === recordId);
            if (!record?.sku || record.kind === "Truck") throw new HttpError(404, "Inventory item not found.");
            const items = warehouse.itemMaster ?? [];
            const key = itemKey(record.sku, record.unit);
            const previous = items.find((item) => itemKey(item.sku, item.unit) === key);
            if (!previous && !dimensions) throw new HttpError(422, "Provide the dimensions of one stocked unit.");
            if (!previous && items.length >= 10000) throw new HttpError(422, "The Item Master has reached its entry limit.");
            const entry = itemMasterEntrySchema.parse({
              ...(previous ?? { sku: record.sku, unit: record.unit || "units", name: record.label.slice(0, 100), ...dimensions }),
              packaging: profile.style === "auto" && profile.unitsPerCarton === undefined ? undefined : profile,
            });
            warehouse.itemMaster = [...items.filter((item) => itemKey(item.sku, item.unit) !== key), entry];
            warehouse.events.push(event(user, record.id, "Packaging updated", entry.sku + " · " + entry.unit));
          } else if (actionMatch[2] === "item-master") {
            if (!body.csv) throw new HttpError(422, "Choose an Item Master CSV file.");
            let result;
            try {
              result = importItemMaster(body.csv, warehouse.itemMaster);
            } catch (error) {
              throw new HttpError(422, error instanceof Error ? error.message : "Invalid CSV.");
            }
            if (result.errors.length)
              throw new HttpError(422, result.errors.slice(0, 5).join(" "));
            warehouse.itemMaster = result.items;
            warehouse.events.push(event(user, warehouse.id, "Item Master imported",
              `${result.added} added · ${result.updated} updated`));
          } else if (actionMatch[2] === "import") {
            if (!body.csv) throw new HttpError(422, "Choose a CSV file.");
            let result;
            try {
              result = importCsv(body.csv, warehouse.config, warehouse.itemMaster);
            } catch (error) {
              throw new HttpError(
                422,
                error instanceof Error ? error.message : "Invalid CSV.",
              );
            }
            if (result.errors.length)
              throw new HttpError(422, result.errors.slice(0, 5).join(" "));
            const map = new Map(warehouse.records.map((r) => [r.id, r]));
            for (const record of result.records) map.set(record.id, record);
            if (map.size > 10000)
              throw new HttpError(
                422,
                "This import would exceed the warehouse record limit.",
              );
            const changesIssue = validateRecordChange(warehouse.records, [
              ...map.values(),
            ]);
            if (changesIssue) throw new HttpError(422, changesIssue);
            warehouse.records = [...map.values()];
            warehouse.events.push(
              event(
                user,
                warehouse.id,
                "CSV imported",
                "Imported " +
                  result.records.length +
                  " records. Existing IDs were updated.",
              ),
            );
          } else {
            const operation = operationSchema.parse(body.operation);
            let result;
            try {
              result = applyOperation(warehouse, operation, () => randomUUID());
            } catch (error) {
              throw new HttpError(
                422,
                error instanceof Error
                  ? error.message
                  : "Operation could not be completed.",
              );
            }
            if (result.records.length > 10000)
              throw new HttpError(422, "Warehouse record limit reached.");
            warehouse.records = result.records;
            warehouse.events.push(
              event(
                user,
                operation.recordId,
                "Operation: " + operation.type,
                result.message,
              ),
            );
          }
          const setIssue = validateRecordSet(
            warehouse.records,
            warehouse.config,
          );
          if (setIssue) throw new HttpError(422, setIssue);
          json({
            warehouse: await saveWarehouse(warehouse, user, body.version),
          });
          return;
        }
        const imageMatch = pathname.match(/^\/api\/v1\/warehouses\/([a-f0-9-]{36})\/images(?:\/([a-f0-9-]{36}))?$/);
        if (imageMatch) {
          const warehouse = await getWarehouse(imageMatch[1], user);
          if (method === "POST" && !imageMatch[2]) {
            const input = imageUploadSchema.parse(await readBody(req));
            const bytes = Buffer.from(input.data, "base64");
            if (!imageSignature(bytes, input.mime) || bytes.toString("base64") !== input.data)
              throw new HttpError(422, "Choose a valid JPG, PNG or WebP photo under 250 KB after compression.");
            const digest = createHash("sha256").update(bytes).digest("hex");
            await db.prepare("INSERT INTO record_images VALUES (?,?,?,?,?,?,?) ON CONFLICT (tenant_id,warehouse_id,digest) DO NOTHING")
              .run(randomUUID(), user.tenant_id, warehouse.id, input.mime, input.data, digest, new Date().toISOString());
            const stored = await db.prepare("SELECT id FROM record_images WHERE tenant_id=? AND warehouse_id=? AND digest=?")
              .get(user.tenant_id, warehouse.id, digest) as { id: string };
            json({ imageUrl: `/api/v1/warehouses/${warehouse.id}/images/${stored.id}` }, 201);
            return;
          }
          if (method === "GET" && imageMatch[2]) {
            const image = await db.prepare("SELECT mime,data FROM record_images WHERE id=? AND tenant_id=? AND warehouse_id=?")
              .get(imageMatch[2], user.tenant_id, warehouse.id) as { mime: string; data: string } | undefined;
            if (!image) throw new HttpError(404, "Photo not found.");
            res.setHeader("Content-Type", image.mime);
            res.setHeader("Cache-Control", "private, no-store");
            res.setHeader("X-Content-Type-Options", "nosniff");
            res.end(Buffer.from(image.data, "base64"));
            return;
          }
          throw new HttpError(405, "This photo request is not supported.");
        }
        const automationMatch = pathname.match(
          /^\/api\/v1\/warehouses\/([a-zA-Z0-9-]+)\/automation$/,
        );
        if (automationMatch && method === "POST") {
          const warehouse = await getWarehouse(automationMatch[1], user);
          const body = z
            .object({
              version: z.number().int().min(1),
              command: automationCommandSchema,
            })
            .parse(await readBody(req));
          if (warehouse.version !== body.version)
            throw new HttpError(
              409,
              "This warehouse changed. Reload before changing the simulation.",
            );
          try {
            warehouse.automation = applyAutomation(
              warehouse.config,
              warehouse.automation,
              body.command,
              () => randomUUID(),
            );
          } catch (error) {
            throw new HttpError(
              422,
              error instanceof Error
                ? error.message
                : "Simulation command rejected.",
            );
          }
          if (body.command.type !== "step") {
            warehouse.events.push(event(
              user, warehouse.id, "Simulation: " + body.command.type,
              "Local route simulation only. No inventory or hardware command issued.",
            ));
          }
          const saved = await saveWarehouse(warehouse, user, body.version, true);
          const compact = new URL(req.url || "/", "http://localhost").searchParams.get("response") === "simulation";
          if (compact) {
            const { id, version, updatedAt, automation, events } = saved;
            json({ simulation: { id, version, updatedAt, automation,
              ...(body.command.type !== "step" ? { events } : {}) } });
          } else json({ warehouse: saved });
          return;
        }
        const match = pathname.match(
          /^\/api\/v1\/warehouses\/([a-zA-Z0-9-]+)(?:\/records(?:\/([^/]+))?)?$/,
        );
        if (match) {
          const w = await getWarehouse(match[1], user);
          const previousRecords = [...w.records];
          if (method === "GET") {
            json({ warehouse: w });
            return;
          }
          const body = z
            .object({
              version: z.number().int().min(1),
              config: configSchema.optional(),
              record: recordSchema.optional(),
            })
            .parse(await readBody(req));
          if (body.version !== w.version)
            throw new HttpError(
              409,
              "This warehouse changed in another session. Reload before saving.",
            );
          if (!pathname.includes("/records") && method === "PUT") {
            const config = configSchema.parse(body.config);
            const layout = generateLayout(config);
            if (layout.errors.length)
              throw new HttpError(422, layout.errors[0]);
            const configIssue = validateRecordSet(w.records, config);
            if (configIssue) throw new HttpError(422, configIssue);
            w.config = config;
            // A geometry revision invalidates all simulated positions and queued circuits.
            w.automation = undefined;
            w.events.push(
              event(
                user,
                w.id,
                "Layout updated",
                "Updated warehouse configuration.",
              ),
            );
          } else if (!pathname.includes("/records") && method === "DELETE") {
            const archivedAt = new Date().toISOString();
            w.version += 1;
            w.updatedAt = archivedAt;
            w.events = [
              ...w.events,
              event(
                user,
                w.id,
                "Warehouse archived",
                "Archived the warehouse. It can be restored from the dashboard.",
              ),
            ].slice(-2000);
            await db.exec("BEGIN");
            try {
              await db
                .prepare("INSERT INTO archived_warehouses VALUES (?,?,?,?,?)")
                .run(
                  w.id,
                  user.tenant_id,
                  w.version,
                  JSON.stringify(w),
                  archivedAt,
                );
              const result = await db
                .prepare(
                  "DELETE FROM warehouses WHERE id=? AND tenant_id=? AND version=?",
                )
                .run(w.id, user.tenant_id, body.version);
              if (!result.changes)
                throw new HttpError(
                  409,
                  "Warehouse changed. Reload and try again.",
                );
              await db.exec("COMMIT");
            } catch (e) {
              await db.exec("ROLLBACK");
              throw e;
            }
            json({ ok: true });
            return;
          } else if (
            pathname.includes("/records") &&
            method === "POST" &&
            !match[2]
          ) {
            const record = recordSchema.parse(body.record);
            const issue = validateRecord(record, w.config);
            if (issue) throw new HttpError(422, issue);
            if (w.records.length >= 10000)
              throw new HttpError(
                422,
                "This warehouse has reached its record limit.",
              );
            if (w.records.some((r) => r.id === record.id))
              throw new HttpError(409, "This record ID already exists.");
            w.records.push({ ...record, source: "Manual" });
            w.events.push(
              event(
                user,
                record.id,
                "Record added",
                `${record.kind}: ${record.label}`,
              ),
            );
          } else if (method === "PUT" && match[2]) {
            const record = recordSchema.parse(body.record);
            if (record.id !== decodeURIComponent(match[2]))
              throw new HttpError(422, "Record IDs cannot change.");
            const index = w.records.findIndex((r) => r.id === record.id);
            if (index < 0) throw new HttpError(404, "Record not found.");
            const issue = validateRecord(record, w.config);
            if (issue) throw new HttpError(422, issue);
            w.records[index] = { ...record, source: "Manual" };
            w.events.push(
              event(
                user,
                record.id,
                "Record updated",
                `${record.label} · ${record.status} · ${record.locationId}`,
              ),
            );
          } else if (method === "DELETE" && match[2]) {
            const id = decodeURIComponent(match[2]);
            const record = w.records.find((r) => r.id === id);
            if (!record) throw new HttpError(404, "Record not found.");
            w.records = w.records.filter((r) => r.id !== id);
            w.events.push(event(user, id, "Record removed", record.label));
          } else throw new HttpError(405, "Method not allowed.");
          const changeIssue = validateRecordChange(previousRecords, w.records);
          if (changeIssue) throw new HttpError(422, changeIssue);
          json({ warehouse: await saveWarehouse(w, user, body.version) });
          return;
        }
        throw new HttpError(404, "Endpoint not found.");
      }
      if (!["GET", "HEAD"].includes(method))
        throw new HttpError(405, "Method not allowed.");
      const root = resolve(staticRoot);
      const relative = decodeURIComponent(pathname).replace(/^\/+/, "");
      let file = resolve(root, relative || "index.html");
      if (
        !file.startsWith(root + "/") &&
        !file.startsWith(root + "\\") &&
        file !== root
      )
        throw new HttpError(403, "Invalid path.");
      if (
        (!existsSync(file) || !statSync(file).isFile()) &&
        (extname(relative) || relative.startsWith("assets/"))
      )
        throw new HttpError(404, "Asset not found.");
      if (!existsSync(file) || !statSync(file).isFile())
        file = resolve(root, "index.html");
      if (!existsSync(file)) {
        res.writeHead(404);
        res.end("Build the frontend or start npm run dev.");
        return;
      }
      const mime: Record<string, string> = {
        ".html": "text/html",
        ".js": "text/javascript",
        ".css": "text/css",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".glb": "model/gltf-binary",
        ".hdr": "application/octet-stream",
        ".webp": "image/webp",
        ".ico": "image/x-icon",
        ".woff2": "font/woff2",
      };
      res.setHeader(
        "Content-Type",
        mime[extname(file)] || "application/octet-stream",
      );
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
      );
      res.setHeader(
        "Cache-Control",
        relative.startsWith("assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      );
      res.end(method === "HEAD" ? undefined : readFileSync(file));
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error instanceof z.ZodError) {
        json({ error: error.issues[0]?.message || "Invalid input." }, 422);
      } else if (error instanceof HttpError)
        json({ error: error.message }, error.status);
      else if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "23505"
      )
        json(
          {
            error:
              "This account or warehouse already exists. Reload and try again.",
          },
          409,
        );
      else {
        console.error(error);
        json({ error: "Something went wrong. Please try again." }, 500);
      }
    }
  };
  const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
    try {
      await ready;
      await db.withConnection(() => handler(req, res));
    } catch {
      if (!res.headersSent) {
        res.writeHead(503, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify({ error: "Database unavailable. Try again shortly." }),
        );
      } else res.end();
    }
  };
  const server = createServer(handleRequest);
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  server.keepAliveTimeout = 5000;
  return { server, handler: handleRequest, ready, close: () => db.close() };
}
if (
  !process.versions.electron &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const { port, host, databasePath } = runtimeConfig();
  const { server, close } = createApplication(databasePath);
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    const timer = setTimeout(() => {
      server.closeAllConnections();
    }, 10000);
    timer.unref();
    server.close(() => {
      clearTimeout(timer);
      close();
    });
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  server.listen(port, host, () =>
    console.log(`Warehouse API listening on ${host}:${port}`),
  );
}
