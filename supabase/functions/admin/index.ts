/**
 * CreativeStudio website admin (site/admin.html): the owner adds, licenses and removes users here instead of the
 * SQL editor. The caller signs in with Supabase Auth (email + password) and must be in public.admins; the function
 * runs with the service role.
 *
 *   POST { action: "list" }
 *     -> { me, users: [{ id, email, created_at, last_sign_in_at, confirmed, admin,
 *                        license: { status, plan, expires_at, max_devices, devices: [{ id, name, last_seen, app_version }] } | null }] }
 *   POST { action: "create", email, password?, plan?, days?, devices? }   -> { user, password }   (a password is made
 *                                                                              when none is given; shown once)
 *   POST { action: "delete", id }                                         -> { ok }
 *   POST { action: "license", email, plan?, days?, devices?, status? }    -> { license }   (grant_license: a plan or
 *                                                                              days make it active; status suspends)
 *   POST { action: "password", id }                                       -> { password }  (a new one, shown once)
 *   POST { action: "admin", id, admin: boolean }                          -> { ok }
 *   POST { action: "device", id, device_id }                              -> { ok }        (free a device slot)
 *   errors -> { code: "unauthenticated" | "permission-denied" | "invalid-argument" | "internal", message }
 */
import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const HTTP: Record<string, number> = { "invalid-argument": 400, unauthenticated: 401, "permission-denied": 403, internal: 500 };
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

class Fail extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f-]{36}$/i;
const PLANS = ["pro", "trial"];
const STATUSES = ["active", "suspended"];

function str(v: unknown, what: string, re?: RegExp, max = 200): string {
  if (typeof v !== "string" || !v.trim() || v.length > max || (re && !re.test(v.trim()))) throw new Fail("invalid-argument", `${what} is missing or not valid.`);
  return v.trim();
}
function optInt(v: unknown, what: string, lo: number, hi: number): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Fail("invalid-argument", `${what} must be a whole number between ${lo} and ${hi}.`);
  return n;
}
function makePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(14));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

async function whoCalls(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const { data, error } = jwt ? await admin.auth.getUser(jwt) : { data: { user: null }, error: null };
  const user = data.user;
  if (error || !user) throw new Fail("unauthenticated", "Sign in first.");
  const { data: row, error: e2 } = await admin.from("admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (e2) throw new Fail("internal", e2.message);
  if (!row) throw new Fail("permission-denied", "This account is not an admin of the website.");
  return user;
}

async function allUsers() {
  const out: Array<Record<string, unknown>> = [];
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Fail("internal", error.message);
    out.push(...(data.users as Array<Record<string, unknown>>));
    if (data.users.length < 200) break;
  }
  return out;
}

function liveStatus(l: { status: string; expires_at: string | null }) {
  return ["trial", "active"].includes(l.status) && l.expires_at && new Date(l.expires_at).getTime() < Date.now() ? "expired" : l.status;
}

async function rpc(fn: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(fn, args);
  if (error) throw new Fail(error.hint && error.hint in HTTP ? error.hint : "invalid-argument", error.message);
  return data;
}

async function userById(id: string) {
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error || !data.user) throw new Fail("invalid-argument", "No such user.");
  return data.user;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (req.method !== "POST") throw new Fail("invalid-argument", "Use POST.");
    const me = await whoCalls(req);
    const body = ((await req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;

    switch (body.action) {
      case "list": {
        const [users, lic, dev, adm] = await Promise.all([
          allUsers(),
          admin.from("licenses").select("*"),
          admin.from("license_devices").select("*"),
          admin.from("admins").select("user_id"),
        ]);
        for (const r of [lic, dev, adm]) if (r.error) throw new Fail("internal", r.error.message);
        const licenses = new Map((lic.data ?? []).map((l) => [l.user_id, l]));
        const devices = new Map<string, unknown[]>();
        for (const d of dev.data ?? []) devices.set(d.user_id, [...(devices.get(d.user_id) ?? []), { id: d.device_id, name: d.name, last_seen: d.last_seen, app_version: d.app_version }]);
        const admins = new Set((adm.data ?? []).map((a) => a.user_id));
        const rows = users.map((u) => {
          const l = licenses.get(u.id as string);
          return {
            id: u.id,
            email: u.email ?? "",
            created_at: u.created_at,
            last_sign_in_at: u.last_sign_in_at ?? null,
            confirmed: !!u.email_confirmed_at,
            admin: admins.has(u.id as string),
            license: l ? { status: liveStatus(l), plan: l.plan, expires_at: l.expires_at, max_devices: l.max_devices, devices: devices.get(u.id as string) ?? [] } : null,
          };
        });
        rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        return json({ me: { id: me.id, email: me.email }, users: rows });
      }

      case "create": {
        const email = str(body.email, "email", EMAIL).toLowerCase();
        const password = body.password ? str(body.password, "password", undefined, 72) : makePassword();
        if (password.length < 8) throw new Fail("invalid-argument", "The password needs at least 8 characters.");
        const plan = body.plan ? str(body.plan, "plan") : "pro";
        if (!PLANS.includes(plan)) throw new Fail("invalid-argument", "plan must be pro or trial.");
        const days = optInt(body.days, "days", 1, 3650);
        const devices = optInt(body.devices, "devices", 0, 50);
        const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
        if (error) throw new Fail("invalid-argument", error.message);
        if (plan !== "trial") {
          await rpc("grant_license", { p_email: email, p_plan: plan, p_days: days ?? 365, p_devices: devices ?? 1 });
        }
        return json({ user: { id: data.user.id, email }, password });
      }

      case "delete": {
        const id = str(body.id, "id", UUID);
        if (id === me.id) throw new Fail("invalid-argument", "You cannot delete your own account from here.");
        const { error } = await admin.auth.admin.deleteUser(id);
        if (error) throw new Fail("invalid-argument", error.message);
        return json({ ok: true });
      }

      case "license": {
        const email = str(body.email, "email", EMAIL).toLowerCase();
        const args: Record<string, unknown> = { p_email: email };
        if (body.plan) {
          const plan = str(body.plan, "plan");
          if (!PLANS.includes(plan)) throw new Fail("invalid-argument", "plan must be pro or trial.");
          args.p_plan = plan;
        }
        const days = optInt(body.days, "days", 1, 3650);
        const devices = optInt(body.devices, "devices", 0, 50);
        if (days !== null) args.p_days = days;
        if (devices !== null) args.p_devices = devices;
        if (body.status) {
          const status = str(body.status, "status");
          if (!STATUSES.includes(status)) throw new Fail("invalid-argument", "status must be active or suspended.");
          args.p_status = status;
        }
        if (Object.keys(args).length === 1) throw new Fail("invalid-argument", "Nothing to change.");
        const license = await rpc("grant_license", args);
        return json({ license });
      }

      case "password": {
        const id = str(body.id, "id", UUID);
        await userById(id);
        const password = makePassword();
        const { error } = await admin.auth.admin.updateUserById(id, { password });
        if (error) throw new Fail("invalid-argument", error.message);
        return json({ password });
      }

      case "admin": {
        const id = str(body.id, "id", UUID);
        if (body.admin !== true && body.admin !== false) throw new Fail("invalid-argument", "admin must be true or false.");
        if (!body.admin && id === me.id) throw new Fail("invalid-argument", "You cannot remove yourself as admin.");
        const u = await userById(id);
        const r = body.admin
          ? await admin.from("admins").upsert({ user_id: id, email: u.email ?? "" })
          : await admin.from("admins").delete().eq("user_id", id);
        if (r.error) throw new Fail("internal", r.error.message);
        return json({ ok: true });
      }

      case "device": {
        const id = str(body.id, "id", UUID);
        const device = str(body.device_id, "device_id", UUID);
        await rpc("deactivate_device", { p_user: id, p_device: device });
        return json({ ok: true });
      }

      default:
        throw new Fail("invalid-argument", "action must be list, create, delete, license, password, admin or device.");
    }
  } catch (e) {
    const f = e instanceof Fail ? e : new Fail("internal", (e as Error)?.message ?? String(e));
    if (f.code === "internal") console.error(e);
    return json({ code: f.code, message: f.message }, HTTP[f.code] ?? 500);
  }
});
