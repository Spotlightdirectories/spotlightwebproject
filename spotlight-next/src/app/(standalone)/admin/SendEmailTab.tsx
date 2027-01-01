"use client";

// ===============================================================
// src/app/(standalone)/admin/SendEmailTab.tsx
//
// Super admin only. Send one message to a GROUP (founders, partners, ...).
//   1. Pick a group (each button shows how many people will get it)
//   2. Pick a style (plain, announcement, celebration, offer, notice, flier, invitation)
//   3. Write the subject and paste the message
//   4. "Send me a test" (goes only to the logged-in super admin)
//   5. "Send to <group>" -> one more confirmation -> sent
// The server refuses a real send unless exactly this message was tested first,
// and refuses to send the same message to the same group twice in 24 hours.
// Vendors who switched off Email Notifications are already left out.
// Every send is kept in "Recent sends" with its full content.
// ===============================================================

import { Fragment, useCallback, useEffect, useState } from "react";
import { adminSupabase, type AdminRole } from "@/lib/adminSupabase";

type Counts = Record<string, number>;
type StyleKey = "plain" | "announcement" | "celebration" | "offer" | "notice" | "flier" | "invitation";
type StyleData = {
  style?: StyleKey;
  label?: string;
  headline?: string;
  imageUrl?: string;
  evDate?: string;
  evTime?: string;
  evVenue?: string;
};
type Detail =
  | { message: string | null; button_label: string | null; button_url: string | null; style_data: StyleData | null }
  | "missing";
type LogRow = {
  id: string;
  created_at: string;
  sent_by_email: string | null;
  group_key: string;
  subject: string;
  is_test: boolean;
  recipient_count: number;
  sent_count: number;
  failed_count: number;
};

const GROUPS: { key: string; label: string; note: string }[] = [
  { key: "founders", label: "1KF Founders", note: "Vendors with the Founders badge" },
  { key: "all_vendors", label: "All vendors", note: "Every active vendor" },
  { key: "paid_vendors", label: "Paid vendors", note: "Standard, Enterprise and Elite" },
  { key: "free_vendors", label: "Free vendors", note: "On the Map (free) plan" },
  { key: "partners", label: "Partners", note: "Approved partners" },
  { key: "customers", label: "Customers", note: "Customer accounts" },
];
const groupLabel = (k: string) => GROUPS.find((g) => g.key === k)?.label ?? k;

const STYLES: { key: StyleKey; label: string; note: string }[] = [
  { key: "plain", label: "Plain", note: "Everyday notices" },
  { key: "announcement", label: "Announcement banner", note: "New app, new features" },
  { key: "celebration", label: "Celebration ribbon", note: "Milestones, thank-you" },
  { key: "offer", label: "Offer or reward box", note: "Promos, rewards" },
  { key: "notice", label: "Important notice", note: "Downtime, changes" },
  { key: "flier", label: "Flier or picture", note: "Adverts, greetings" },
  { key: "invitation", label: "Invitation", note: "Training, forum, meet-up" },
];
const styleLabel = (k?: string) => STYLES.find((s) => s.key === k)?.label ?? "Plain";

const field: React.CSSProperties = {
  width: "100%", padding: "8px 10px", background: "#111", color: "#fff",
  border: "1px solid #333", borderRadius: 6, fontSize: 14, fontFamily: "inherit",
};
const label: React.CSSProperties = { display: "block", fontSize: 12, fontWeight: 700, margin: "14px 0 6px", opacity: 0.85 };
const smallLabel: React.CSSProperties = { display: "block", fontSize: 12, margin: "10px 0 4px", opacity: 0.8 };

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

// Show the message the server sent back, not just "non-2xx status code".
async function serverMessage(error: unknown, fallback: string): Promise<string> {
  try {
    const ctx = (error as { context?: Response })?.context;
    if (ctx && typeof ctx.json === "function") {
      const j = await ctx.json();
      if (j?.error) return String(j.error);
    }
  } catch {
    /* ignore */
  }
  return fallback;
}

export default function SendEmailTab(_props: { currentRole: AdminRole }) {
  const [counts, setCounts] = useState<Counts | null>(null);
  const [log, setLog] = useState<LogRow[]>([]);
  const [group, setGroup] = useState("");
  const [style, setStyle] = useState<StyleKey>("plain");
  const [styleLabelText, setStyleLabelText] = useState("");
  const [headline, setHeadline] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [evDate, setEvDate] = useState("");
  const [evTime, setEvTime] = useState("");
  const [evVenue, setEvVenue] = useState("");
  const [uploading, setUploading] = useState(false);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [buttonLabel, setButtonLabel] = useState("");
  const [buttonUrl, setButtonUrl] = useState("");
  const [testedKey, setTestedKey] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<"" | "test" | "send">("");
  const [info, setInfo] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  // Recent sends: which row is opened, and the content of rows already opened.
  const [openId, setOpenId] = useState<string>("");
  const [details, setDetails] = useState<Record<string, Detail>>({});

  const usesHeadline = style === "announcement" || style === "celebration" || style === "offer" || style === "notice";
  const usesLabel = style === "announcement" || style === "celebration" || style === "offer" || style === "invitation";
  const usesImage = style === "flier" || style === "invitation";
  const isInvitation = style === "invitation";

  // Only the fields the chosen style really uses count as "the content".
  const contentKey = JSON.stringify([
    subject.trim(), message.trim(), buttonLabel.trim(), buttonUrl.trim(), style,
    usesLabel ? styleLabelText.trim() : "",
    usesHeadline ? headline.trim() : "",
    usesImage ? imageUrl : "",
    isInvitation ? [evDate.trim(), evTime.trim(), evVenue.trim()] : "",
  ]);
  const tested = testedKey === contentKey;
  const groupCount = group && counts ? counts[group] ?? 0 : 0;

  const load = useCallback(async () => {
    const c = await adminSupabase.rpc("admin_email_group_counts");
    if (!c.error) setCounts(c.data as Counts);
    const l = await adminSupabase.rpc("admin_email_log_list");
    if (!l.error) setLog((l.data ?? []) as LogRow[]);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Any edit cancels a pending confirmation.
  useEffect(() => {
    setConfirming(false);
  }, [contentKey, group]);

  const formProblem = (): string => {
    if (subject.trim().length < 3) return "Please write a subject.";
    if (message.trim().length < 5) return "Please write the message.";
    if (usesHeadline && !headline.trim()) return "Please write the headline for this style.";
    if (style === "flier" && !imageUrl) return "Please upload the flier picture.";
    if (isInvitation && (!styleLabelText.trim() || !evDate.trim() || !evTime.trim() || !evVenue.trim()))
      return "An invitation needs the event name, date, time and venue.";
    if ((buttonLabel.trim() && !buttonUrl.trim()) || (!buttonLabel.trim() && buttonUrl.trim()))
      return "A button needs both a label and a link (or leave both empty).";
    if (buttonUrl.trim() && !/^https:\/\//i.test(buttonUrl.trim())) return "The button link must start with https://";
    return "";
  };

  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setInfo({ kind: "err", text: "Please choose a JPG, PNG or WEBP picture." });
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setInfo({ kind: "err", text: "That picture is too large. Please keep it under 2 MB." });
      return;
    }
    setUploading(true);
    setInfo(null);
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = `${new Date().toISOString().slice(0, 10)}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await adminSupabase.storage.from("email-assets").upload(path, file, { contentType: file.type, upsert: false });
    if (error) {
      setUploading(false);
      setInfo({ kind: "err", text: "The picture could not be uploaded. Please try again." });
      return;
    }
    const { data } = adminSupabase.storage.from("email-assets").getPublicUrl(path);
    setImageUrl(data.publicUrl);
    setUploading(false);
  };

  const toggleRow = async (id: string) => {
    if (openId === id) {
      setOpenId("");
      return;
    }
    setOpenId(id);
    if (details[id]) return;
    const { data, error } = await adminSupabase.rpc("admin_email_log_detail", { p_id: id });
    setDetails((d) => ({ ...d, [id]: error || !data ? "missing" : (data as Detail) }));
  };

  // Put an old message back into the form (it still needs a fresh test before it can be sent).
  const reuse = (r: LogRow, d: Exclude<Detail, "missing">) => {
    const sd = d.style_data ?? {};
    setGroup(r.group_key);
    setSubject(r.subject);
    setMessage(d.message ?? "");
    setButtonLabel(d.button_label ?? "");
    setButtonUrl(d.button_url ?? "");
    setStyle(sd.style ?? "plain");
    setStyleLabelText(sd.label ?? "");
    setHeadline(sd.headline ?? "");
    setImageUrl(sd.imageUrl ?? "");
    setEvDate(sd.evDate ?? "");
    setEvTime(sd.evTime ?? "");
    setEvVenue(sd.evVenue ?? "");
    setTestedKey("");
    setInfo({ kind: "ok", text: "Message copied into the form. Send yourself a new test before you can send it." });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const call = async (mode: "test" | "send") => {
    const problem = formProblem();
    if (problem) return setInfo({ kind: "err", text: problem });
    if (!group) return setInfo({ kind: "err", text: "Please choose a group first." });
    setBusy(mode);
    setInfo(null);
    const { data, error } = await adminSupabase.functions.invoke("send-group-email", {
      body: {
        mode, group, subject: subject.trim(), message: message.trim(), buttonLabel: buttonLabel.trim(), buttonUrl: buttonUrl.trim(),
        style,
        label: usesLabel ? styleLabelText.trim() : "",
        headline: usesHeadline ? headline.trim() : "",
        imageUrl: usesImage ? imageUrl : "",
        evDate: isInvitation ? evDate.trim() : "",
        evTime: isInvitation ? evTime.trim() : "",
        evVenue: isInvitation ? evVenue.trim() : "",
      },
    });
    setBusy("");
    if (error || !data?.ok) {
      setInfo({ kind: "err", text: await serverMessage(error, data?.error || "Something went wrong. Nothing was sent.") });
      return;
    }
    if (mode === "test") {
      setTestedKey(contentKey);
      setInfo({ kind: "ok", text: `Test sent to ${data.to}. Open it, check how it looks, then you can send to the group.` });
    } else {
      setConfirming(false);
      setInfo({
        kind: data.failed ? "err" : "ok",
        text: `Sent to ${data.sent} of ${data.recipients} people in ${groupLabel(group)}${data.failed ? ` (${data.failed} could not be sent)` : ""}.`,
      });
      setTestedKey("");
      // Clear the form so a finished send can never be mistaken for a new draft.
      setSubject("");
      setMessage("");
      setButtonLabel("");
      setButtonUrl("");
      setGroup("");
      setStyle("plain");
      setStyleLabelText("");
      setHeadline("");
      setImageUrl("");
      setEvDate("");
      setEvTime("");
      setEvVenue("");
    }
    load();
  };

  const canSend = tested && !!group && groupCount > 0;

  return (
    <div>
      <h1 className="adm-section-heading">Send Email to Group</h1>
      <p className="adm-section-note">
        Pick a group and a style, write your message, send yourself a test, then send. Vendors who switched off Email Notifications in their settings are left
        out automatically{counts && counts.vendors_opted_out ? ` (${counts.vendors_opted_out} right now)` : ""}. Only a super admin can use this tab.
      </p>

      <label style={label}>1. Who should get it?</label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        {GROUPS.map((g) => {
          const active = group === g.key;
          return (
            <button
              key={g.key}
              type="button"
              onClick={() => setGroup(g.key)}
              style={{
                textAlign: "left", padding: "10px 14px", borderRadius: 8, cursor: "pointer", minWidth: 170,
                border: active ? "2px solid #e6c200" : "1px solid #333", background: active ? "#1f1a00" : "#111", color: "#fff",
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 14 }}>{g.label}</div>
              <div style={{ fontSize: 12, opacity: 0.75 }}>{g.note}</div>
              <div style={{ fontSize: 12, marginTop: 4, color: "#e6c200" }}>
                {counts ? `${counts[g.key] ?? 0} people` : "…"}
              </div>
            </button>
          );
        })}
      </div>

      <label style={label}>2. Style</label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        {STYLES.map((s) => {
          const active = style === s.key;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setStyle(s.key)}
              style={{
                textAlign: "left", padding: "8px 12px", borderRadius: 8, cursor: "pointer", minWidth: 150,
                border: active ? "2px solid #e6c200" : "1px solid #333", background: active ? "#1f1a00" : "#111", color: "#fff",
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 13 }}>{s.label}</div>
              <div style={{ fontSize: 11, opacity: 0.75 }}>{s.note}</div>
            </button>
          );
        })}
      </div>

      {style !== "plain" && (
        <div style={{ marginTop: 12, padding: "4px 14px 14px", border: "1px solid #333", borderRadius: 8, background: "#0c0c0c" }}>
          {usesLabel && (
            <>
              <label style={smallLabel}>
                {isInvitation ? "Event name (required), e.g. Partner training" : style === "offer" ? "Small text above (optional), e.g. 3 extra months free" : "Small text above (optional), e.g. NEW or Congratulations"}
              </label>
              <input style={field} value={styleLabelText} maxLength={60} onChange={(e) => setStyleLabelText(e.target.value)} />
            </>
          )}
          {usesHeadline && (
            <>
              <label style={smallLabel}>
                {style === "offer" ? "Big text (required), e.g. Ends 31 March 2027" : style === "notice" ? "Notice headline (required)" : "Headline (required), e.g. Our Android app is live"}
              </label>
              <input style={field} value={headline} maxLength={80} onChange={(e) => setHeadline(e.target.value)} />
            </>
          )}
          {isInvitation && (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <div style={{ flex: "1 1 200px" }}>
                <label style={smallLabel}>Date (required)</label>
                <input style={field} value={evDate} maxLength={60} placeholder="Saturday, 16 January 2027" onChange={(e) => setEvDate(e.target.value)} />
              </div>
              <div style={{ flex: "1 1 140px" }}>
                <label style={smallLabel}>Time (required)</label>
                <input style={field} value={evTime} maxLength={40} placeholder="11:00 am" onChange={(e) => setEvTime(e.target.value)} />
              </div>
              <div style={{ flex: "2 1 260px" }}>
                <label style={smallLabel}>Venue or online link (required)</label>
                <input style={field} value={evVenue} maxLength={140} placeholder="Address, or Online (link to follow)" onChange={(e) => setEvVenue(e.target.value)} />
              </div>
            </div>
          )}
          {usesImage && (
            <>
              <label style={smallLabel}>
                {style === "flier" ? "Flier or picture (required)" : "Flier or picture (optional)"} — JPG, PNG or WEBP, under 2 MB. About 1200 pixels wide looks best.
              </label>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={uploading}
                onChange={(e) => {
                  pickImage(e.target.files?.[0]);
                  e.target.value = "";
                }}
                style={{ fontSize: 13 }}
              />
              {uploading && <span style={{ fontSize: 12, marginLeft: 10, opacity: 0.8 }}>Uploading…</span>}
              {imageUrl && (
                <div style={{ marginTop: 10 }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imageUrl} alt="Picture for the email" style={{ maxWidth: 320, maxHeight: 200, borderRadius: 6, border: "1px solid #333", display: "block" }} />
                  <button type="button" className="adm-btn" style={{ marginTop: 8, background: "#333", color: "#fff", padding: "6px 12px", fontSize: 12 }} onClick={() => setImageUrl("")}>
                    Remove picture
                  </button>
                </div>
              )}
              <p style={{ fontSize: 12, opacity: 0.7, margin: "8px 0 0" }}>
                Some email apps hide pictures until the reader allows them, so put the important facts in the message too.
              </p>
            </>
          )}
        </div>
      )}

      <label style={label}>3. Subject</label>
      <input style={field} value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} placeholder="For example: Our Android app is now on Google Play" />

      <label style={label}>4. Message (paste it here)</label>
      <p style={{ fontSize: 12, opacity: 0.8, margin: "0 0 8px" }}>
        Don&apos;t type a greeting. &quot;Hello &lt;first name&gt;,&quot; is added automatically at the top. To put a person&apos;s name inside your own text, type {"{name}"} with curly brackets.
      </p>
      <textarea
        style={{ ...field, minHeight: 200, resize: "vertical" }}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder={"Leave a blank line between paragraphs.\nWrite {name} where you want each person's name.\nWeb links (https://...) become clickable."}
      />

      <label style={label}>5. Button (optional)</label>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <input style={{ ...field, flex: "1 1 200px", width: "auto" }} value={buttonLabel} maxLength={60} onChange={(e) => setButtonLabel(e.target.value)} placeholder={isInvitation ? "Button text, e.g. Reserve my seat" : "Button text, e.g. Get the app"} />
        <input style={{ ...field, flex: "2 1 300px", width: "auto" }} value={buttonUrl} onChange={(e) => setButtonUrl(e.target.value)} placeholder="Button link, starting with https://" />
      </div>
      {isInvitation && (
        <p style={{ fontSize: 12, opacity: 0.7, margin: "8px 0 0" }}>
          Tip: for replies on WhatsApp use a link like https://wa.me/2349067137868?text=I%20will%20attend
        </p>
      )}

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 22, alignItems: "center" }}>
        <button type="button" className="adm-btn" style={{ background: "#e6c200", color: "#000", padding: "10px 18px", fontSize: 13 }} disabled={busy !== "" || uploading} onClick={() => call("test")}>
          {busy === "test" ? "Sending test…" : "Send me a test"}
        </button>

        {!confirming ? (
          <button
            type="button"
            className="adm-btn adm-approve-btn"
            style={{ padding: "10px 18px", fontSize: 13, opacity: canSend ? 1 : 0.4, cursor: canSend ? "pointer" : "not-allowed" }}
            disabled={busy !== "" || !canSend}
            onClick={() => setConfirming(true)}
          >
            {group ? `Send to ${groupLabel(group)}` : "Send to group"}
          </button>
        ) : (
          <span style={{ display: "inline-flex", gap: 10, alignItems: "center", flexWrap: "wrap", background: "#2a1a00", border: "1px solid #f59e0b", borderRadius: 8, padding: "8px 12px" }}>
            <strong style={{ fontSize: 13 }}>Send to {groupCount} {groupCount === 1 ? "person" : "people"} in {groupLabel(group)}? This cannot be undone.</strong>
            <button type="button" className="adm-btn adm-approve-btn" disabled={busy !== ""} onClick={() => call("send")}>
              {busy === "send" ? "Sending…" : "Yes, send now"}
            </button>
            <button type="button" className="adm-btn" style={{ background: "#333", color: "#fff" }} disabled={busy !== ""} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </span>
        )}
      </div>
      {!tested && <p style={{ fontSize: 12, opacity: 0.7, margin: "8px 0 0" }}>The send button unlocks after you send yourself a test of this exact message. Change anything and you need a new test.</p>}

      {info && (
        <p style={{ marginTop: 14, padding: "10px 14px", borderRadius: 8, fontSize: 13, color: info.kind === "ok" ? "#bbf7d0" : "#fecaca", background: info.kind === "ok" ? "#052e16" : "#450a0a", border: `1px solid ${info.kind === "ok" ? "#16a34a" : "#dc2626"}` }}>
          {info.text}
        </p>
      )}

      <h2 style={{ fontSize: 16, margin: "36px 0 4px" }}>Recent sends</h2>
      <p style={{ fontSize: 12, opacity: 0.7, margin: "0 0 10px" }}>Click a row to see exactly what was sent.</p>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>When</th><th>Who</th><th>Group</th><th>Subject</th><th>Type</th><th>Sent</th>
            </tr>
          </thead>
          <tbody>
            {log.length === 0 ? (
              <tr><td colSpan={6} className="adm-empty-cell">Nothing sent yet.</td></tr>
            ) : (
              log.map((r) => {
                const isOpen = openId === r.id;
                const d = details[r.id];
                const sd = d && d !== "missing" ? d.style_data ?? {} : {};
                return (
                  <Fragment key={r.id}>
                    <tr onClick={() => toggleRow(r.id)} style={{ cursor: "pointer", background: isOpen ? "rgba(230,194,0,0.12)" : undefined }}>
                      <td>{new Date(r.created_at).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" })}</td>
                      <td>{r.sent_by_email}</td>
                      <td>{groupLabel(r.group_key)}</td>
                      <td>{isOpen ? "▾ " : "▸ "}{r.subject}</td>
                      <td>{r.is_test ? "Test" : "Real send"}</td>
                      <td>{r.sent_count} of {r.recipient_count}{r.failed_count ? ` (${r.failed_count} failed)` : ""}</td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={6} style={{ background: "#111", color: "#fff", padding: 16 }}>
                          {!d ? (
                            <span style={{ opacity: 0.7 }}>Loading…</span>
                          ) : d === "missing" || !d.message ? (
                            <span style={{ opacity: 0.8 }}>The text of this one was not saved (it was sent before history was added).</span>
                          ) : (
                            <div>
                              <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 8 }}>
                                {r.is_test ? "Test sent only to " + (r.sent_by_email ?? "the admin") : `Sent to ${r.sent_count} of ${r.recipient_count} people in ${groupLabel(r.group_key)}`}
                                {" · Style: "}{styleLabel(sd.style)}
                              </div>
                              <div style={{ fontWeight: 700, marginBottom: 8 }}>{r.subject}</div>
                              {(sd.label || sd.headline) && (
                                <div style={{ fontSize: 13, marginBottom: 8, padding: "8px 12px", borderLeft: "4px solid #e6c200", background: "#1b1b1b" }}>
                                  {sd.label && <div style={{ opacity: 0.8 }}>{sd.label}</div>}
                                  {sd.headline && <div style={{ fontWeight: 700, fontSize: 15 }}>{sd.headline}</div>}
                                </div>
                              )}
                              {sd.imageUrl && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={sd.imageUrl} alt="Picture in the email" style={{ maxWidth: 320, maxHeight: 200, borderRadius: 6, border: "1px solid #333", display: "block", marginBottom: 8 }} />
                              )}
                              <div style={{ whiteSpace: "pre-wrap", fontSize: 14, lineHeight: 1.6, background: "#1b1b1b", borderRadius: 8, padding: 14 }}>{d.message}</div>
                              {sd.style === "invitation" && (
                                <div style={{ fontSize: 13, marginTop: 10 }}>
                                  Date: <strong>{sd.evDate}</strong> · Time: <strong>{sd.evTime}</strong> · Venue: <strong>{sd.evVenue}</strong>
                                </div>
                              )}
                              {d.button_label && d.button_url && (
                                <div style={{ fontSize: 13, marginTop: 10 }}>
                                  Button: <strong>{d.button_label}</strong> → <span style={{ opacity: 0.85, wordBreak: "break-all" }}>{d.button_url}</span>
                                </div>
                              )}
                              <button type="button" className="adm-btn" style={{ marginTop: 12, background: "#e6c200", color: "#000", padding: "8px 14px", fontSize: 12 }} onClick={() => reuse(r, d)}>
                                Use this message again
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
