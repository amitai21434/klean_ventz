import nodemailer from "npm:nodemailer@6.9.16";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

// Hourly (pg_cron -> pg_net): emails a reminder ~24h before each scheduled visit,
// only when the job was booked more than 48h before the visit. One reminder per job;
// rescheduling clears reminder_sent_at (database trigger) so the new time gets one.
//
// Body options: {} = send due reminders; {dryRun:true} = list what would send;
// {previewJobId:N} = email that job's reminder to the business inbox only.
// {sampleEmail:{...}} or {sampleGz:...} = send sample emails to the business inbox only (see below).

const DEFAULT_TPL = "Hi {{firstName}},\n\nThis message is to remind you of your Dryer Vent Cleaning appointment tomorrow.\n\nWhen: {{dateLong}}, {{window}}\n\nKlean Ventz Dryer Vent Cleaning\n732-808-3637";
const SUBJECT = "Reminder: your appointment tomorrow";
const TZ: Record<string, string> = { nj: "America/New_York", mw: "America/Chicago" };
const json = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

// wall-clock date+time in a time zone -> UTC instant
function zonedToUtc(date: string, time: string, tz: string): Date {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = (time || "09:00").split(":").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi || 0);
  const offsetAt = (ms: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - ms;
  };
  let ms = guess - offsetAt(guess);
  ms = guess - offsetAt(ms);
  return new Date(ms);
}
function dateLong(ds: string) {
  const [y, m, d] = ds.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });
}
function arrivalWindow(time: string, hours: number) {
  if (!time) return "";
  const [h, m] = time.split(":").map(Number);
  const start = h * 60 + (m || 0), end = start + (Number(hours) || 2) * 60;
  const part = (mins: number) => { const hh = Math.floor(mins / 60) % 24, mm = mins % 60; return { t: (hh % 12 === 0 ? 12 : hh % 12) + ":" + String(mm).padStart(2, "0"), ap: hh < 12 ? "AM" : "PM" }; };
  const a = part(start), b = part(end);
  return a.ap === b.ap ? `${a.t} – ${b.t} ${b.ap}` : `${a.t} ${a.ap} – ${b.t} ${b.ap}`;
}
// same rules as the app: fill {{placeholders}}; drop a line whose placeholders are all empty
function applyTemplate(tpl: string, vars: Record<string, string>) {
  const val = (k: string) => (vars[k] ?? "").toString();
  return tpl.split("\n").filter((line) => {
    const keys = [...line.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
    return !keys.length || keys.some((k) => val(k).trim());
  }).join("\n").replace(/\{\{(\w+)\}\}/g, (_, k) => val(k));
}
const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  // the caller (pg_cron) must present the shared secret kept in the database vault
  const { data: secret } = await admin.rpc("reminder_cron_secret");
  if (!secret || req.headers.get("x-cron-secret") !== secret) return json({ error: "Forbidden" }, 403);
  const body = await req.json().catch(() => ({}));
  // Sample emails (built by the CRM's own code) go to the business's own inbox, never to a customer.
  // sampleGz = base64(gzip(JSON [{subject,html,text,filename,pdf}])) where pdf is base64 of the PDF with the
  // logo bytes replaced by "@@LOGO@@"; the logo is re-inserted from the live site.
  if (body.sampleEmail || body.sampleGz) {
    let samples: { subject: string; html: string; text: string; attachments: { filename: string; content: string }[] }[] = [];
    if (body.sampleEmail) samples = [body.sampleEmail];
    else {
      const gz = Uint8Array.from(atob(String(body.sampleGz)), (c) => c.charCodeAt(0));
      const raw = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
      const logoRes = await fetch("https://amitai21434.github.io/klean_ventz/assets/logo.jpg");
      const logo = new Uint8Array(await logoRes.arrayBuffer());
      const marker = new TextEncoder().encode("@@LOGO@@");
      for (const it of JSON.parse(raw)) {
        const pdf = Uint8Array.from(atob(it.pdf), (c) => c.charCodeAt(0));
        let at = -1;
        for (let i = 0; i <= pdf.length - marker.length && at < 0; i++) if (marker.every((b, k) => pdf[i + k] === b)) at = i;
        const full = at < 0 ? pdf : new Uint8Array([...pdf.slice(0, at), ...logo, ...pdf.slice(at + marker.length)]);
        let bin = ""; for (const b of full) bin += String.fromCharCode(b);
        samples.push({ subject: it.subject, html: it.html, text: it.text, attachments: [{ filename: it.filename, content: btoa(bin) }] });
      }
    }
    const user = (Deno.env.get("GMAIL_USER") || "").trim(), pass = (Deno.env.get("GMAIL_APP_PASSWORD") || "").replace(/\s+/g, "");
    const t = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
    const sent: unknown[] = [];
    for (const s of samples) {
      const atts = (s.attachments || []).map((a) => ({ filename: a.filename, content: a.content, encoding: "base64" }));
      const sums = await Promise.all((s.attachments || []).map(async (a) => {
        const bytes = Uint8Array.from(atob(a.content), (c) => c.charCodeAt(0));
        return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).map((b) => b.toString(16).padStart(2, "0")).join("");
      }));
      if (!body.dryRun) await t.sendMail({ from: `"Klean Ventz" <${user}>`, to: user, subject: `[Sample] ${String(s.subject || "")}`, text: String(s.text || ""), html: String(s.html || ""), attachments: atts });
      sent.push({ subject: s.subject, sha256: sums, sent: !body.dryRun });
    }
    return json({ ok: true, sentTo: "business inbox", sent });
  }
  const { data: settings } = await admin.from("settings").select("business_name,phone,email_tpl_reminder").eq("id", 1).maybeSingle();
  const tpl = (settings?.email_tpl_reminder || "").trim() ? settings!.email_tpl_reminder : DEFAULT_TPL;

  // candidates: scheduled jobs dated yesterday..2 days out (covers any time zone), not yet reminded
  const today = new Date();
  const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  let q = admin.from("jobs").select("id,customer_id,customer_name,date,time,duration_hours,tech_name,location,created_at,status,reminder_sent_at");
  if (body.previewJobId) q = q.eq("id", body.previewJobId);
  else q = q.eq("status", "scheduled").is("reminder_sent_at", null).gte("date", ymd(today.getTime() - 86400000)).lte("date", ymd(today.getTime() + 2 * 86400000));
  const { data: jobs, error } = await q;
  if (error) return json({ error: error.message }, 500);

  const now = Date.now();
  const H = 3600000;
  const results: unknown[] = [];
  const gmailUser = (Deno.env.get("GMAIL_USER") || "").trim();
  const gmailPass = (Deno.env.get("GMAIL_APP_PASSWORD") || "").replace(/\s/g, "");
  const transporter = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: gmailUser, pass: gmailPass } });

  for (const j of jobs || []) {
    const tz = TZ[j.location || "nj"] || TZ.nj;
    const start = zonedToUtc(j.date, j.time, tz).getTime();
    const booked = new Date(String(j.created_at).replace(" ", "T") + "Z").getTime(); // stored as UTC without zone
    const until = start - now;
    const bookedAhead = start - booked;
    const due = until > 22 * H && until <= 24 * H && bookedAhead > 48 * H;
    if (!body.previewJobId && !due) continue;

    const { data: c } = await admin.from("customers").select("first_name,last_name,contact_name,email,address").eq("id", j.customer_id).maybeSingle();
    const to = (c?.email || "").trim();
    const fullName = [c?.first_name, c?.last_name].filter(Boolean).join(" ") || c?.contact_name || j.customer_name || "there";
    const vars: Record<string, string> = {
      firstName: (c?.first_name || "").trim() || (c?.contact_name || "").trim() || fullName,
      customerName: fullName, date: j.date, dateLong: dateLong(j.date), time: j.time || "",
      window: arrivalWindow(j.time, j.duration_hours), address: c?.address || "", techName: j.tech_name || "",
      businessName: settings?.business_name || "Klean Ventz", phone: settings?.phone || "",
    };
    const text = applyTemplate(tpl, vars);
    const recipient = body.previewJobId ? gmailUser : to;
    const row: Record<string, unknown> = { jobId: j.id, hoursUntil: +(until / H).toFixed(1), bookedHoursAhead: +(bookedAhead / H).toFixed(1), hasEmail: !!to };
    if (body.dryRun || !recipient) { results.push({ ...row, wouldSend: !!recipient, text }); continue; }
    try {
      await transporter.sendMail({
        from: `"Klean Ventz" <${gmailUser}>`, to: recipient, replyTo: gmailUser,
        subject: body.previewJobId ? `[Preview] ${SUBJECT}` : SUBJECT, text,
        html: `<div style="font-family:Arial,sans-serif;line-height:1.5;color:#101828"><p>${escHtml(text).replace(/\n/g, "<br>")}</p></div>`,
      });
      if (!body.previewJobId) await admin.from("jobs").update({ reminder_sent_at: new Date().toISOString() }).eq("id", j.id);
      results.push({ ...row, sent: true });
    } catch (err) {
      console.error("send-reminders: send failed for job", j.id, String((err as Error)?.message || err));
      results.push({ ...row, sent: false, error: String((err as Error)?.message || err) });
    }
  }
  return json({ ok: true, checked: (jobs || []).length, results });
});
