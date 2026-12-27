// upload-receipt: the only way receipt photos get into (or out of) storage.
// Every call carries the event's host code (or the master code), checked by
// the database's check_code function before anything is written.
//
// POST multipart/form-data
//   action=upload  event, code, expense, file (image/jpeg, <= 5 MB) -> {id, path}
//   action=delete  event, code, receipt                             -> {ok}
//   action=sweep   event, code   removes photos no receipt row points at -> {removed}
import { createClient } from "npm:@supabase/supabase-js@2.121.0";

const BUCKET = "receipts";
const MAX_BYTES = 5 * 1024 * 1024;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

async function listAll(prefix: string): Promise<string[]> {
  const out: string[] = [];
  const { data } = await admin.storage.from(BUCKET).list(prefix, { limit: 1000 });
  for (const f of data ?? []) {
    const p = `${prefix}/${f.name}`;
    if (f.id) out.push(p); else out.push(...await listAll(p)); // folders have no id
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  let form: FormData;
  try { form = await req.formData(); } catch { return json({ error: "bad_form" }, 400); }
  const action = String(form.get("action") ?? "upload");
  const event = String(form.get("event") ?? "");
  const code = String(form.get("code") ?? "");
  if (!/^[a-z0-9]{4,16}$/.test(event) || !code) return json({ error: "bad_request" }, 400);

  const { data: role, error: roleErr } = await admin.rpc("check_code", { p_event: event, p_code: code });
  if (roleErr) return json({ error: "check_failed" }, 500);
  if (!role) return json({ error: "not_host" }, 403);

  if (action === "upload") {
    const expense = String(form.get("expense") ?? "");
    const file = form.get("file");
    if (!(file instanceof File)) return json({ error: "no_file" }, 400);
    if (file.type !== "image/jpeg") return json({ error: "jpeg_only" }, 415);
    if (file.size > MAX_BYTES) return json({ error: "too_big" }, 413);
    const { data: exp } = await admin.from("expenses").select("id").eq("id", expense).eq("event_id", event).maybeSingle();
    if (!exp) return json({ error: "no_expense" }, 404);

    const path = `${event}/${expense}/${crypto.randomUUID()}.jpg`;
    const up = await admin.storage.from(BUCKET).upload(path, file, { contentType: "image/jpeg", upsert: false, cacheControl: "300" });
    if (up.error) return json({ error: "upload_failed" }, 500);
    const { data: row, error } = await admin.from("receipts")
      .insert({ expense_id: expense, event_id: event, path }).select("id, path").single();
    if (error) {
      await admin.storage.from(BUCKET).remove([path]);
      return json({ error: "save_failed" }, 500);
    }
    return json(row);
  }

  if (action === "delete") {
    const receipt = String(form.get("receipt") ?? "");
    const { data: row } = await admin.from("receipts").select("id, path").eq("id", receipt).eq("event_id", event).maybeSingle();
    if (!row) return json({ error: "no_receipt" }, 404);
    await admin.storage.from(BUCKET).remove([row.path]);
    await admin.from("receipts").delete().eq("id", row.id);
    return json({ ok: true });
  }

  if (action === "sweep") {
    const files = await listAll(event);
    const { data: rows } = await admin.from("receipts").select("path").eq("event_id", event);
    const keep = new Set((rows ?? []).map((r) => r.path));
    const orphans = files.filter((p) => !keep.has(p));
    if (orphans.length) await admin.storage.from(BUCKET).remove(orphans);
    return json({ removed: orphans.length });
  }

  return json({ error: "bad_action" }, 400);
});
