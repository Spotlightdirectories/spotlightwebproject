"use client";

// ===============================================================
// Reported Content. Reports sent from the app (reviews, businesses,
// products, services). Nothing is changed until an admin presses a
// button. "Delete review" removes the review for good and updates the
// business rating. For businesses, products and services, review the
// item and then mark the report reviewed or dismissed.
// ===============================================================

import { useEffect, useState, useCallback } from "react";
import { adminSupabase, type AdminRole } from "@/lib/adminSupabase";

type Report = {
  id: string; target_type: "review" | "vendor" | "product" | "service"; target_id: string;
  reason: string; details: string | null; status: string; created_at: string;
  reporter_email: string | null; reporter_name: string | null;
  vendor_name: string | null; vendor_slug: string | null;
  title: string | null; review_text: string | null; review_rating: number | null; exists: boolean;
};

const REASONS: Record<string, string> = {
  offensive: "Offensive or abusive", fake_misleading: "Fake or misleading", spam: "Spam",
  illegal_unsafe: "Illegal or unsafe", other: "Other",
};
const KINDS: Record<string, string> = { review: "Review", vendor: "Business", product: "Product", service: "Service" };

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });

export default function ContentReportsTab({ currentRole }: { currentRole: AdminRole }) {
  const canAct = currentRole === "super_admin" || currentRole === "admin";
  const [status, setStatus] = useState<"open" | "all">("open");
  const [rows, setRows] = useState<Report[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    setError("");
    const { data, error } = await adminSupabase.rpc("admin_list_content_reports", { p_status: status });
    if (error) { setError(error.message); setRows([]); return; }
    setRows((data as Report[]) || []);
  }, [status]);

  useEffect(() => { load(); }, [load]);

  async function act(r: Report, action: "reviewed" | "dismissed" | "delete_review") {
    if (action === "delete_review") {
      const ok = window.confirm("Delete this review permanently?\n\nThe business rating will be updated. This cannot be undone.");
      if (!ok) return;
    }
    setBusy(r.id); setMsg("");
    const { data, error } = await adminSupabase.rpc("admin_resolve_content_report", { p_id: r.id, p_action: action });
    setBusy(null);
    if (error) { setMsg("Failed: " + error.message); return; }
    setMsg(`Done (${data}).`);
    load();
  }

  const siteLink = (r: Report) => (r.vendor_slug ? `/vendor/${r.vendor_slug}` : null);

  return (
    <div>
      <h1 className="adm-section-heading"><i className="fa-solid fa-triangle-exclamation"></i> Reported Content</h1>
      <p className="adm-section-note">
        Content that people reported in the app. For a review you can delete it. For a business, product or service, look at it first, then mark the report reviewed or dismissed.
      </p>
      <p className="adm-section-note">
        Show:{" "}
        <button disabled={status === "open"} onClick={() => setStatus("open")}>Open reports</button>{" "}
        <button disabled={status === "all"} onClick={() => setStatus("all")}>All reports</button>
      </p>
      {msg && <p className="adm-section-note"><strong>{msg}</strong></p>}
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>When</th><th>Type</th><th>What was reported</th><th>Business</th><th>Reason</th><th>Reported by</th><th>Status</th><th>Action</th></tr>
          </thead>
          <tbody>
            {rows === null && <tr><td colSpan={8} className="adm-empty-cell">Loading…</td></tr>}
            {error && <tr><td colSpan={8} className="adm-empty-cell">Failed to load: {error}</td></tr>}
            {rows && !error && rows.length === 0 && <tr><td colSpan={8} className="adm-empty-cell">No reports here.</td></tr>}
            {rows && rows.map((r) => (
              <tr key={r.id}>
                <td>{fmt(r.created_at)}</td>
                <td>{KINDS[r.target_type] || r.target_type}</td>
                <td>
                  {!r.exists ? <em>(no longer exists)</em> : r.target_type === "review" ? (
                    <>
                      <div>By {r.title || "a customer"} ({r.review_rating}/5)</div>
                      <div>{r.review_text}</div>
                    </>
                  ) : (r.title || "—")}
                </td>
                <td>
                  {r.vendor_name || "—"}
                  {siteLink(r) && <> (<a href={siteLink(r)!} target="_blank" rel="noreferrer">view</a>)</>}
                </td>
                <td>
                  {REASONS[r.reason] || r.reason}
                  {r.details && <div>“{r.details}”</div>}
                </td>
                <td>{[r.reporter_name, r.reporter_email].filter(Boolean).join(" · ") || "—"}</td>
                <td>{r.status}</td>
                <td>
                  {canAct && r.status === "open" ? (
                    <>
                      {r.target_type === "review" && r.exists && (
                        <button disabled={busy === r.id} onClick={() => act(r, "delete_review")}>Delete review</button>
                      )}{" "}
                      <button disabled={busy === r.id} onClick={() => act(r, "reviewed")}>Mark reviewed</button>{" "}
                      <button disabled={busy === r.id} onClick={() => act(r, "dismissed")}>Dismiss</button>
                    </>
                  ) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
