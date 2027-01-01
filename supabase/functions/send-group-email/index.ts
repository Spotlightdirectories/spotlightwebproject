import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Super-admin tool: send one message to a GROUP (founders, partners, ...).
//  - mode "test": sends the email ONLY to the logged-in super admin (subject starts with [TEST]).
//  - mode "send": sends to the whole group, but only if the same content was tested by this admin
//    in the last 3 hours, and never twice (same content + same group) within 24 hours.
// Vendors who switched off Email Notifications are already left out by the database function.
// Every send and test is logged WITH its full content (message, button, style) so it can be viewed later.
//
// STYLES: plain, announcement, celebration, offer, notice, flier, invitation.
// Styles are built from plain coloured blocks (work in every email app) plus an optional picture
// uploaded to the public "email-assets" bucket (only our own bucket URLs are accepted).

const FROM = "Spotlight Directories <updates@mail.spotlightdirectories.com>";
const REPLY_TO = "support@spotlightdirectories.com";
const GROUPS = ["all_vendors", "founders", "paid_vendors", "free_vendors", "partners", "customers"];
const VENDOR_GROUPS = ["all_vendors", "founders", "paid_vendors", "free_vendors"];
const STYLES = ["plain", "announcement", "celebration", "offer", "notice", "flier", "invitation"] as const;
type Style = typeof STYLES[number];
type StyleData = { style: Style; label: string; headline: string; imageUrl: string; evDate: string; evTime: string; evVenue: string };
const MAX_RECIPIENTS = 300;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function esc(v: unknown): string {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// For the TEST email only: greet the admin by the first part of their login email (cyril.agobe@... -> Cyril).
function nameFromEmail(email: string): string {
  const first = String(email ?? "").split("@")[0].split(/[._\-+0-9]/)[0];
  return first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : "there";
}

// Read + check the style fields. Fields a style does not use are emptied.
function parseStyle(body: Record<string, unknown>, supabaseUrl: string): { error?: string; sd?: StyleData } {
  const style = String(body?.style ?? "plain") as Style;
  if (!STYLES.includes(style)) return { error: "Unknown style." };
  const clean = (v: unknown, max: number) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
  const sd: StyleData = {
    style,
    label: clean(body?.label, 60),
    headline: clean(body?.headline, 80),
    imageUrl: String(body?.imageUrl ?? "").trim(),
    evDate: clean(body?.evDate, 60),
    evTime: clean(body?.evTime, 40),
    evVenue: clean(body?.evVenue, 140),
  };
  if (!["announcement", "celebration", "offer", "notice"].includes(style)) sd.headline = "";
  if (!["announcement", "celebration", "offer", "invitation"].includes(style)) sd.label = "";
  if (!["flier", "invitation"].includes(style)) sd.imageUrl = "";
  if (style !== "invitation") { sd.evDate = ""; sd.evTime = ""; sd.evVenue = ""; }

  if (["announcement", "celebration", "offer", "notice"].includes(style) && !sd.headline) return { error: "Please write the headline for this style." };
  if (style === "flier" && !sd.imageUrl) return { error: "Please upload the flier picture." };
  if (style === "invitation" && (!sd.label || !sd.evDate || !sd.evTime || !sd.evVenue)) {
    return { error: "An invitation needs the event name, date, time and venue." };
  }
  if (sd.imageUrl) {
    const prefix = `${supabaseUrl}/storage/v1/object/public/email-assets/`;
    if (!sd.imageUrl.startsWith(prefix) || !/^[A-Za-z0-9_\-./]+$/.test(sd.imageUrl.slice(prefix.length))) {
      return { error: "The picture must be one uploaded through this tool." };
    }
  }
  return { sd };
}

// message text -> paragraphs. {name} is replaced per person. Web links become clickable.
function messageToHtml(message: string, name: string): string {
  const safeName = esc(name || "there");
  return esc(message)
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const withName = p.replace(/\{name\}/gi, safeName);
      const linked = withName.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#0f172a;font-weight:700;">$1</a>');
      return `<p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:#334155;">${linked.replace(/\n/g, "<br>")}</p>`;
    })
    .join("");
}

// The coloured band / picture shown between the black header and the greeting.
function topBlock(sd: StyleData): string {
  const h = esc(sd.headline);
  const l = esc(sd.label);
  switch (sd.style) {
    case "announcement":
      return `<tr><td style="background:#e6c200;padding:26px 40px;text-align:center;">${l ? `<div style="font-size:11px;font-weight:700;letter-spacing:2px;color:#000000;text-transform:uppercase;margin-bottom:4px;">${l}</div>` : ""}<div style="font-size:26px;line-height:1.25;font-weight:700;color:#000000;">${h}</div></td></tr>`;
    case "celebration":
      return `<tr><td style="background:#000000;border-top:5px solid #e6c200;border-bottom:5px solid #e6c200;padding:26px 40px;text-align:center;">${l ? `<div style="font-size:12px;letter-spacing:3px;color:#ffffff;text-transform:uppercase;margin-bottom:6px;">&#9733; ${l} &#9733;</div>` : ""}<div style="font-size:28px;line-height:1.25;font-weight:700;color:#e6c200;">${h}</div></td></tr>`;
    case "notice":
      return `<tr><td style="background:#fef3c7;border-left:6px solid #d97706;padding:18px 40px;"><div style="font-size:17px;line-height:1.4;font-weight:700;color:#92400e;">${h}</div></td></tr>`;
    case "flier":
    case "invitation":
      return sd.imageUrl
        ? `<tr><td style="padding:0;line-height:0;font-size:0;"><img src="${esc(sd.imageUrl)}" alt="${esc(sd.headline || sd.label || "Spotlight Directories")}" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;" /></td></tr>`
        : "";
    default:
      return "";
  }
}

// Boxes inside the white body area.
function offerBox(sd: StyleData): string {
  if (sd.style !== "offer") return "";
  return `<div style="border:2px dashed #e6c200;background:#fffbea;border-radius:10px;padding:20px 16px;text-align:center;margin:0 0 20px;">${sd.label ? `<div style="font-size:12px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#7a5f00;margin-bottom:6px;">${esc(sd.label)}</div>` : ""}<div style="font-size:26px;line-height:1.25;font-weight:700;color:#000000;">${esc(sd.headline)}</div></div>`;
}
function eventBox(sd: StyleData): string {
  if (sd.style !== "invitation") return "";
  const row = (k: string, v: string) =>
    `<tr><td style="padding:4px 14px 4px 0;font-size:14px;color:#64748b;vertical-align:top;">${k}</td><td style="padding:4px 0;font-size:15px;font-weight:700;color:#0f172a;">${esc(v)}</td></tr>`;
  return `<div style="border:1px solid #e5e7eb;border-left:5px solid #e6c200;background:#fafaf8;border-radius:8px;padding:16px 18px;margin:0 0 16px;"><div style="font-size:13px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#000000;margin-bottom:8px;">${esc(sd.label)}</div><table cellpadding="0" cellspacing="0" border="0">${row("Date", sd.evDate)}${row("Time", sd.evTime)}${row("Venue", sd.evVenue)}</table></div>`;
}

function buildHtml(opts: { message: string; name: string; buttonLabel: string; buttonUrl: string; group: string; isTest: boolean; sd: StyleData }): string {
  const { message, name, buttonLabel, buttonUrl, group, isTest, sd } = opts;
  const preheader = esc((sd.headline || sd.label || message).replace(/\s+/g, " ").slice(0, 90));
  const button = buttonLabel && buttonUrl
    ? `<table cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;"><tr><td style="background:#000000;border-radius:10px;"><a href="${esc(buttonUrl)}" style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;">${esc(buttonLabel)}</a></td></tr></table>`
    : "";
  const optOut = VENDOR_GROUPS.includes(group)
    ? "You receive this because you are a Spotlight vendor. You can turn these emails off under Settings in your vendor dashboard."
    : "You receive this because you have a Spotlight Directories account. To stop receiving these messages, just reply to this email.";
  const testBanner = isTest
    ? `<div style="background:#fef3c7;border:1px solid #f59e0b;border-radius:8px;padding:10px 14px;margin:0 0 20px;font-size:13px;color:#92400e;"><strong>TEST:</strong> only you received this. Nobody else has been emailed.</div>`
    : "";
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>Spotlight Directories</title></head>
<body style="margin:0;padding:0;background-color:#fafaf8;font-family:Arial,sans-serif;">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</span>
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#fafaf8;padding:40px 16px;"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,0.08);">
<tr><td style="background:#000000;padding:28px 40px;text-align:left;"><span style="font-size:24px;font-weight:700;color:#e6c200;letter-spacing:-0.5px;">Spotlight</span><span style="font-size:24px;font-weight:700;color:#ffffff;letter-spacing:-0.5px;">Directories</span></td></tr>
${topBlock(sd)}
<tr><td style="padding:40px 40px 32px;">${testBanner}<p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:#334155;">Hello ${esc(name || "there")},</p>${offerBox(sd)}${messageToHtml(message, name)}${eventBox(sd)}${button}</td></tr>
<tr><td style="padding:0 40px;"><div style="height:1px;background:#e5e7eb;"></div></td></tr>
<tr><td style="padding:24px 40px;text-align:center;"><p style="margin:0 0 8px;font-size:13px;color:#94a3b8;">Spotlight Directories &mdash; Helping Nigerian businesses get found.</p><p style="margin:0 0 8px;font-size:12px;color:#94a3b8;">${optOut}</p><p style="margin:0;font-size:12px;color:#94a3b8;">&copy; ${new Date().getFullYear()} Spotlight Digital Services Ltd. &middot; <a href="https://spotlightdirectories.com" style="color:#94a3b8;text-decoration:underline;">spotlightdirectories.com</a></p></td></tr>
</table></td></tr></table></body></html>`;
}

// Exported only so the layout can be checked offline; Deno.serve below is skipped when not running on Deno.
export { buildHtml, parseStyle };

const denoRuntime = (globalThis as unknown as { Deno?: { serve: (h: (req: Request) => Promise<Response>) => void; env: { get: (k: string) => string | undefined } } }).Deno;

denoRuntime?.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
  try {
    const url = denoRuntime.env.get("SUPABASE_URL")!;
    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "");

    // 1) Who is calling? Must be a logged-in SUPER ADMIN (checked in the database, not in the browser).
    const asUser = createClient(url, denoRuntime.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
    const { data: userData } = await asUser.auth.getUser(token);
    const user = userData?.user;
    if (!user?.email) return json({ ok: false, error: "Please log in again." }, 401);
    const { data: role } = await asUser.rpc("get_my_admin_role");
    if (role !== "super_admin") return json({ ok: false, error: "Only a super admin can send group emails." }, 403);

    // 2) Validate the request.
    const body = await req.json();
    const mode = body?.mode === "send" ? "send" : body?.mode === "test" ? "test" : "";
    const group = String(body?.group ?? "");
    const subject = String(body?.subject ?? "").replace(/[\r\n]+/g, " ").trim();
    const message = String(body?.message ?? "").trim();
    const buttonLabel = String(body?.buttonLabel ?? "").trim();
    const buttonUrl = String(body?.buttonUrl ?? "").trim();
    if (!mode) return json({ ok: false, error: "Unknown mode." }, 400);
    if (!GROUPS.includes(group)) return json({ ok: false, error: "Unknown group." }, 400);
    if (subject.length < 3 || subject.length > 150) return json({ ok: false, error: "Subject must be 3 to 150 characters." }, 400);
    if (message.length < 5 || message.length > 20000) return json({ ok: false, error: "Message must be 5 to 20,000 characters." }, 400);
    if ((buttonLabel && !buttonUrl) || (!buttonLabel && buttonUrl)) return json({ ok: false, error: "Give the button both a label and a link, or leave both empty." }, 400);
    if (buttonUrl && !/^https:\/\/[^\s]+$/i.test(buttonUrl)) return json({ ok: false, error: "The button link must start with https://" }, 400);
    if (buttonLabel.length > 60) return json({ ok: false, error: "Button label is too long." }, 400);
    const parsed = parseStyle(body, url);
    if (parsed.error || !parsed.sd) return json({ ok: false, error: parsed.error ?? "Invalid style." }, 400);
    const sd = parsed.sd;

    const admin = createClient(url, denoRuntime.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const contentHash = await sha256(JSON.stringify([subject, message, buttonLabel, buttonUrl, sd]));
    const resendKey = denoRuntime.env.get("RESEND_API_KEY")!;
    const content = { message, button_label: buttonLabel || null, button_url: buttonUrl || null, style_data: sd };

    const sendBatch = async (items: Array<Record<string, unknown>>) => {
      const r = await fetch("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${resendKey}` },
        body: JSON.stringify(items),
      });
      if (!r.ok) console.error("send-group-email: Resend error", r.status, await r.text());
      return r.ok;
    };

    // 3a) TEST: only to the admin who is logged in.
    if (mode === "test") {
      const ok = await sendBatch([{
        from: FROM, to: user.email, reply_to: REPLY_TO, subject: `[TEST] ${subject}`,
        html: buildHtml({ message, name: nameFromEmail(user.email), buttonLabel, buttonUrl, group, isTest: true, sd }),
      }]);
      await admin.from("group_email_log").insert({
        sent_by: user.id, sent_by_email: user.email, group_key: group, subject, content_hash: contentHash,
        is_test: true, recipient_count: 1, sent_count: ok ? 1 : 0, failed_count: ok ? 0 : 1, ...content,
      });
      return json(ok ? { ok: true, mode, sent: 1, to: user.email } : { ok: false, error: "The test email could not be sent." }, ok ? 200 : 502);
    }

    // 3b) REAL SEND: needs a matching test first, and never twice.
    const since3h = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
    const { data: tested } = await admin.from("group_email_log").select("id")
      .eq("sent_by", user.id).eq("is_test", true).eq("content_hash", contentHash).eq("sent_count", 1).gte("created_at", since3h).limit(1);
    if (!tested || tested.length === 0) {
      return json({ ok: false, error: "Send yourself a test of exactly this message first (it must be within the last 3 hours and unchanged)." }, 409);
    }
    const since24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { data: already } = await admin.from("group_email_log").select("id")
      .eq("is_test", false).eq("content_hash", contentHash).eq("group_key", group).gte("created_at", since24h).limit(1);
    if (already && already.length > 0) {
      return json({ ok: false, error: "This exact message was already sent to this group in the last 24 hours." }, 409);
    }

    const { data: rows, error: rcptErr } = await admin.rpc("email_group_recipients", { p_group: group });
    if (rcptErr) { console.error(rcptErr); return json({ ok: false, error: "Could not load the group." }, 500); }
    const seen = new Set<string>();
    const recipients: Array<{ email: string; name: string }> = [];
    for (const r of (rows ?? []) as Array<{ email: string; name: string }>) {
      const key = String(r.email).trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      recipients.push({ email: String(r.email).trim(), name: r.name ?? "" });
    }
    if (recipients.length === 0) return json({ ok: false, error: "This group has nobody to email." }, 400);
    if (recipients.length > MAX_RECIPIENTS) return json({ ok: false, error: `Too many recipients (${recipients.length}). The limit is ${MAX_RECIPIENTS} per send.` }, 400);

    // Record the send BEFORE sending, so a double-click can never send twice.
    const { data: logRow } = await admin.from("group_email_log").insert({
      sent_by: user.id, sent_by_email: user.email, group_key: group, subject, content_hash: contentHash,
      is_test: false, recipient_count: recipients.length, sent_count: 0, failed_count: 0, ...content,
    }).select("id").single();

    let sent = 0;
    let failed = 0;
    for (let i = 0; i < recipients.length; i += 100) {
      const chunk = recipients.slice(i, i + 100);
      const ok = await sendBatch(chunk.map((r) => ({
        from: FROM, to: r.email, reply_to: REPLY_TO, subject,
        html: buildHtml({ message, name: r.name, buttonLabel, buttonUrl, group, isTest: false, sd }),
      })));
      if (ok) sent += chunk.length; else failed += chunk.length;
      if (i + 100 < recipients.length) await sleep(700);
    }
    if (logRow?.id) await admin.from("group_email_log").update({ sent_count: sent, failed_count: failed }).eq("id", logRow.id);
    return json({ ok: true, mode, recipients: recipients.length, sent, failed });
  } catch (err) {
    console.error("send-group-email error:", err);
    return json({ ok: false, error: "Something went wrong. Nothing more was sent." }, 500);
  }
});
