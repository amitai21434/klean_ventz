import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SECTIONS = ["customers", "jobs", "tasks", "leadsources", "invoices", "financials", "catalog", "expenses"];

// Owner-only user management: set a user's sections, deactivate/reactivate, or remove.
// Owners always have full access, can't change their own account here, and the last
// active owner can never be deactivated or removed.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: caller, error: callerErr } = await admin.auth.getUser(token);
  if (callerErr || !caller?.user) return json({ error: "Sign in required" }, 401);
  const { data: me } = await admin.from("users").select("role,active").eq("id", caller.user.id).maybeSingle();
  if (!me || me.role !== "owner" || !me.active) return json({ error: "Owner access required" }, 403);

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "");
  const id = String(body.userId || "");
  if (!id) return json({ error: "No user given" }, 400);
  if (id === caller.user.id) return json({ error: "You can't change your own account here" }, 400);
  const { data: target } = await admin.from("users").select("id,role,active").eq("id", id).maybeSingle();
  if (!target) return json({ error: "User not found" }, 404);

  const activeOwners = async () => (await admin.from("users").select("id", { count: "exact", head: true }).eq("role", "owner").eq("active", true)).count || 0;
  const pick = "id,email,role,name,active,permissions";

  // Worker (technician) or Office. Owners are never changed here.
  if (action === "setRole") {
    const role = String(body.role || "");
    if (!["technician", "office"].includes(role)) return json({ error: "Invalid role" }, 400);
    if (target.role === "owner") return json({ error: "Owners can't be changed here" }, 400);
    const { data, error } = await admin.from("users").update({ role }).eq("id", id).select(pick).single();
    if (error) return json({ error: error.message }, 500);
    return json(data);
  }
  if (action === "setPermissions") {
    if (target.role === "owner") return json({ error: "Owners always have full access" }, 400);
    const perms = Array.isArray(body.permissions) ? [...new Set(body.permissions.map(String))] : null;
    if (!perms || perms.some((p) => !SECTIONS.includes(p))) return json({ error: "Invalid sections" }, 400);
    const { data, error } = await admin.from("users").update({ permissions: perms }).eq("id", id).select(pick).single();
    if (error) return json({ error: error.message }, 500);
    return json(data);
  }
  if (action === "deactivate" || action === "reactivate") {
    const on = action === "reactivate";
    if (!on && target.role === "owner" && target.active && (await activeOwners()) <= 1) return json({ error: "The last active owner can't be deactivated" }, 400);
    // a banned login can't sign in or refresh its session; the database already refuses inactive users
    const { error: banErr } = await admin.auth.admin.updateUserById(id, { ban_duration: on ? "none" : "876000h" });
    if (banErr) return json({ error: banErr.message }, 500);
    const { data, error } = await admin.from("users").update({ active: on }).eq("id", id).select(pick).single();
    if (error) return json({ error: error.message }, 500);
    return json(data);
  }
  if (action === "remove") {
    if (target.role === "owner" && target.active && (await activeOwners()) <= 1) return json({ error: "The last active owner can't be removed" }, 400);
    // deleting the login also deletes the CRM profile; their tasks stay (author cleared), jobs keep the worker name
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) return json({ error: error.message }, 500);
    await admin.from("users").delete().eq("id", id);
    return json({ ok: true, removed: id });
  }
  return json({ error: "Unknown action" }, 400);
});
