import nodemailer from "npm:nodemailer@6.9.16";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const gmailUser = (Deno.env.get("GMAIL_USER") || "").trim();
  const gmailPass = (Deno.env.get("GMAIL_APP_PASSWORD") || "").replace(/\s/g, "");
  if (!gmailUser || !gmailPass) return json({ error: "Email is not configured (missing GMAIL_USER or GMAIL_APP_PASSWORD secret)" }, 500);

  const body = await req.json().catch(() => ({}));

  // Every send needs a signed-in user who has a CRM profile.
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: authData, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !authData?.user) return json({ error: "Sign in required" }, 401);
  const { data: profile } = await admin.from("users").select("role,active,permissions").eq("id", authData.user.id).maybeSingle();
  if (!profile) return json({ error: "No CRM user profile for this login" }, 403);
  // customer emails go out from job booking / completion, so they need Jobs access
  if (!profile.active) return json({ error: "This account is deactivated" }, 403);
  if (profile.role !== "owner" && !(profile.permissions || []).includes("jobs")) return json({ error: "Jobs access required" }, 403);

  let to: string, subject: string, html: string | undefined, text: string | undefined, replyTo: string | undefined;
  let attachments: { filename: string; content: string; encoding: string }[] | undefined;

  if (body.test === true) {
    // Test mode: owner only, and only ever sends to the business's own inbox.
    if (profile.role !== "owner") return json({ error: "Owner access required" }, 403);
    to = gmailUser;
    subject = "Klean Ventz CRM: test email";
    text = "If you're reading this, your CRM can send email from your Gmail. It should also appear in your Sent folder.";
    html = `<p>If you're reading this, your CRM can send email from your Gmail.</p><p>It should also appear in your <b>Sent</b> folder.</p>`;
  } else {
    ({ to, subject, html, text, replyTo } = body);
    if (!to || !subject || (!html && !text)) return json({ error: "to, subject and html or text are required" }, 400);
    // Only send to the business inbox or to an email that belongs to a customer on the books,
    // so a CRM login can't be used to send arbitrary mail from the business Gmail.
    to = String(to).trim();
    if (to.toLowerCase() !== gmailUser.toLowerCase()) {
      const { data: match, error: matchErr } = await admin.from("customers").select("id").ilike("email", to.replace(/([%_\\])/g, "\\$1")).limit(1);
      if (matchErr) { console.error("send-email: customer lookup failed:", matchErr.message); return json({ error: matchErr.message }, 500); }
      if (!match || !match.length) return json({ error: "Recipient is not a customer email" }, 403);
    }
    if (replyTo && String(replyTo).toLowerCase() !== gmailUser.toLowerCase()) replyTo = undefined;
    // Optional attachments: [{ filename, content (base64) }]: the PDF receipt plus, when the job's
    // "include photos" switch is on, up to 10 job photos
    if (Array.isArray(body.attachments)) {
      attachments = body.attachments
        .filter((a: any) => a && a.filename && a.content)
        .slice(0, 11)
        .map((a: any) => ({ filename: String(a.filename), content: String(a.content), encoding: "base64" }));
    }
  }

  try {
    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: gmailUser, pass: gmailPass },
    });
    const info = await transporter.sendMail({
      from: `"Klean Ventz" <${gmailUser}>`,
      to,
      subject,
      text,
      html,
      replyTo: replyTo || gmailUser,
      attachments,
    });
    return json({ ok: true, messageId: info.messageId });
  } catch (err) {
    // Logged so failures show up in the function logs (e.g. Gmail rejecting the app password)
    console.error("send-email: SMTP send failed:", String((err as Error)?.message || err));
    return json({ error: String((err as Error)?.message || err) }, 500);
  }
});
