"use client";

// ===============================================================
// src/app/(standalone)/admin/SendEmailTab.tsx
//
// Super admin only. Send one message to a GROUP (founders, partners, ...).
//   1. Pick a group (each button shows how many people will get it)
//   2. Write the subject and paste the message
//   3. "Send me a test" (goes only to the logged-in super admin)
//   4. "Send to <group>" -> one more confirmation -> sent
// The server refuses a real send unless exactly this message was tested first,
// and refuses to send the same message to the same group twice in 24 hours.
// Vendors who switched off Email Notifications are already left out.
// ===============================================================

import { Fragment, useCallback, useEffect, useState } from "react";
import { adminSupabase, type AdminRole } from "@/lib/adminSupabase";

type Counts = Record<string, number>;
type Detail = { message: string | null; button_label: string | null; button_url: string | null } | "missing";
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

const field: React.CSSProperties = {
  width: "100%", padding: "8px 10px", background: "#111", color: "#fff",
  border: "1px solid #333", borderRadius: 6, fontSize: 14, fontFamily: "inherit",
};
const label: React.CSSProperties = { display: "block", fontSize: 12, fontWeight: 700, margin: "14px 0 6px", opacity: 0.85 };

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

  const contentKey = JSON.stringify([subject.trim(), message.trim(), buttonLabel.trim(), buttonUrl.trim()]);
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
    if ((buttonLabel.trim() && !buttonUrl.trim()) || (!buttonLabel.trim() && buttonUrl.trim()))
      return "A button needs both a label and a link (or leave both empty).";
    if (buttonUrl.trim() && !/^https:\/\//i.test(buttonUrl.trim())) return "The button link must start with https://";
    return "";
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
    setGroup(r.group_key);
    setSubject(r.subject);
    setMessage(d.message ?? "");
    setButtonLabel(d.button_label ?? "");
    setButtonUrl(d.button_url ?? "");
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
      body: { mode, group, subject: subject.trim(), message: message.trim(), buttonLabel: buttonLabel.trim(), buttonUrl: buttonUrl.trim() },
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
    }
    load();
  };

  return (
    <div>
      <h1 className="adm-section-heading">Send Email to Group</h1>
      <p className="adm-section-note">
        Pick a group, write your message, send yourself a test, then send. Vendors who switched off Email Notifications in their settings are left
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

      <label style={label}>2. Subject</label>
      <input style={field} value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} placeholder="For example: Our Android app is now on Google Play" />

      <label style={label}>3. Message (paste it here)</label>
      <p style={{ fontSize: 12, opacity: 0.8, margin: "0 0 8px" }}>
        Don&apos;t type a greeting. &quot;Hello &lt;first name&gt;,&quot; is added automatically at the top. To put a person&apos;s name inside your own text, type {"{name}"} with curly brackets.
      </p>
      <textarea
        style={{ ...field, minHeight: 200, resize: "vertical" }}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder={"Leave a blank line between paragraphs.\nWrite {name} where you want each person's name.\nWeb links (https://...) become clickable."}
      />

      <label style={label}>4. Button (optional)</label>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <input style={{ ...field, flex: "1 1 200px", width: "auto" }} value={buttonLabel} maxLength={60} onChange={(e) => setButtonLabel(e.target.value)} placeholder="Button text, e.g. Get the app" />
        <input style={{ ...field, flex: "2 1 300px", width: "auto" }} value={buttonUrl} onChange={(e) => setButtonUrl(e.target.value)} placeholder="Button link, starting with https://" />
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 22, alignItems: "center" }}>
        <button type="button" className="adm-btn" style={{ background: "#e6c200", color: "#000", padding: "10px 18px", fontSize: 13 }} disabled={busy !== ""} onClick={() => call("test")}>
          {busy === "test" ? "Sending test…" : "Send me a test"}
        </button>

        {!confirming ? (
          <button
            type="button"
            className="adm-btn adm-approve-btn"
            style={{ padding: "10px 18px", fontSize: 13, opacity: tested && group && groupCount > 0 ? 1 : 0.4, cursor: tested && group && groupCount > 0 ? "pointer" : "not-allowed" }}
            disabled={busy !== "" || !tested || !group || groupCount === 0}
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
                              </div>
                              <div style={{ fontWeight: 700, marginBottom: 8 }}>{r.subject}</div>
                              <div style={{ whiteSpace: "pre-wrap", fontSize: 14, lineHeight: 1.6, background: "#1b1b1b", borderRadius: 8, padding: 14 }}>{d.message}</div>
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
