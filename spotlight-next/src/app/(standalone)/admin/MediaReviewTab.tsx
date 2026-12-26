"use client";

// ===============================================================
// src/app/(standalone)/admin/MediaReviewTab.tsx
//
// Media Review (2026-12-26). Photos and videos that are waiting for an
// admin decision before the public can see them:
//   - every NEW video, and
//   - photos the AI check thought may be sexually explicit or
//     suggestive (this includes swimwear and similar items).
// Nothing here is public until an admin presses Approve. Target: decide
// within 24 hours. Pictures are blurred until you press "Show", so
// nobody is surprised while the list is open.
//
// Approve / Reject call the database function admin_review_media(),
// which also releases or rejects the product, service, gallery photo,
// logo, cover or video it belongs to.
// ===============================================================

import { useCallback, useEffect, useState } from "react";
import { adminSupabase, type AdminRole } from "@/lib/adminSupabase";

type Row = {
  id: string;
  kind: "image" | "video";
  category: string;
  path: string | null;
  public_url: string | null;
  reason: string | null;
  status: "pending" | "approved" | "rejected";
  reject_reason: string | null;
  created_at: string;
  decided_at: string | null;
  vendors: { name: string | null; spot_id: string | null } | { name: string | null; spot_id: string | null }[] | null;
};

const CATEGORY_LABELS: Record<string, string> = {
  product: "Product photo",
  service: "Service photo",
  gallery: "Gallery photo",
  portfolio: "Portfolio photo",
  cover: "Cover photo",
  logo: "Logo",
  video_thumbnail: "Video cover picture",
  video: "Video",
};

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Lagos",
  });

function waiting(iso: string): { text: string; late: boolean } {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return { text: h > 0 ? `${h}h ${m}m` : `${m}m`, late: mins >= 24 * 60 };
}

function vendorOf(v: Row["vendors"]): string {
  const one = Array.isArray(v) ? v[0] : v;
  if (!one) return "—";
  return `${one.name || "—"}${one.spot_id ? ` (${one.spot_id})` : ""}`;
}

export default function MediaReviewTab({ currentRole }: { currentRole: AdminRole }) {
  const canAct = currentRole === "super_admin" || currentRole === "admin";
  const [show, setShow] = useState<"pending" | "decided">("pending");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [revealed, setRevealed] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setError("");
    let q = adminSupabase
      .from("media_review")
      .select("id, kind, category, path, public_url, reason, status, reject_reason, created_at, decided_at, vendors(name, spot_id)");
    if (show === "pending") q = q.eq("status", "pending").order("created_at", { ascending: true });
    else q = q.neq("status", "pending").order("decided_at", { ascending: false }).limit(50);
    const { data, error } = await q;
    if (error) {
      setError(error.message);
      setRows([]);
      return;
    }
    setRows((data as unknown as Row[]) || []);
  }, [show]);

  useEffect(() => {
    load();
  }, [load]);

  function reveal(id: string) {
    setRevealed((prev) => new Set(prev).add(id));
  }

  async function approve(r: Row) {
    if (!window.confirm("Approve this? It will become visible to the public.")) return;
    setBusy(r.id);
    setMsg("");
    const { error } = await adminSupabase.rpc("admin_review_media", { p_id: r.id, p_approve: true, p_reason: null });
    setBusy(null);
    if (error) {
      setMsg("Failed: " + error.message);
      return;
    }
    setMsg("Approved.");
    load();
  }

  async function reject(r: Row) {
    const reason = window.prompt("Reason for rejecting? The vendor will see this, so keep it polite and clear.");
    if (!reason || !reason.trim()) return;
    setBusy(r.id);
    setMsg("");
    const { error } = await adminSupabase.rpc("admin_review_media", { p_id: r.id, p_approve: false, p_reason: reason.trim() });
    setBusy(null);
    if (error) {
      setMsg("Failed: " + error.message);
      return;
    }
    setMsg("Rejected.");
    load();
  }

  function preview(r: Row) {
    if (r.kind === "video") {
      return r.path ? (
        <video src={r.path} controls preload="metadata" style={{ width: 220, maxHeight: 180, background: "#000", borderRadius: 6 }} />
      ) : (
        "—"
      );
    }
    const src = r.public_url;
    if (!src) return "—";
    const open = revealed.has(r.id);
    return (
      <div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt="Photo waiting for review"
          style={{
            width: 160,
            height: 160,
            objectFit: "cover",
            borderRadius: 6,
            filter: open ? "none" : "blur(22px)",
            transition: "filter .15s",
          }}
        />
        {!open && (
          <div>
            <button onClick={() => reveal(r.id)}>Show</button>
          </div>
        )}
        {open && (
          <div>
            <a href={src} target="_blank" rel="noreferrer">
              Open full size
            </a>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <h1 className="adm-section-heading">
        <i className="fa-solid fa-photo-film"></i> Media Review
      </h1>
      <p className="adm-section-note">
        Photos and videos that wait for your decision before the public can see them: every new video, and photos the
        AI check thought may be explicit or suggestive (swimwear and similar items can appear here). Please decide within
        24 hours. Pictures are blurred until you press <strong>Show</strong>. This tab is for <strong>pictures and
        videos</strong> only. Items held because of their wording (regulated categories) are in the{" "}
        <strong>Pending Listings</strong> tab.
      </p>
      <p className="adm-section-note">
        Show:{" "}
        <button disabled={show === "pending"} onClick={() => setShow("pending")}>
          Waiting for decision
        </button>{" "}
        <button disabled={show === "decided"} onClick={() => setShow("decided")}>
          Recently decided
        </button>
      </p>
      {msg && (
        <p className="adm-section-note">
          <strong>{msg}</strong>
        </p>
      )}
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>Preview</th>
              <th>Vendor</th>
              <th>Type</th>
              <th>Why it is here</th>
              <th>{show === "pending" ? "Waiting" : "Decided"}</th>
              <th>{show === "pending" ? "Action" : "Result"}</th>
            </tr>
          </thead>
          <tbody>
            {rows === null && (
              <tr>
                <td colSpan={6} className="adm-empty-cell">
                  Loading…
                </td>
              </tr>
            )}
            {error && (
              <tr>
                <td colSpan={6} className="adm-empty-cell">
                  Failed to load: {error}
                </td>
              </tr>
            )}
            {rows && !error && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="adm-empty-cell">
                  {show === "pending" ? "✓ All caught up. Nothing is waiting." : "Nothing decided yet."}
                </td>
              </tr>
            )}
            {rows &&
              rows.map((r) => {
                const w = waiting(r.created_at);
                return (
                  <tr key={r.id}>
                    <td>{preview(r)}</td>
                    <td>{vendorOf(r.vendors)}</td>
                    <td>{CATEGORY_LABELS[r.category] || r.category}</td>
                    <td style={{ maxWidth: 240 }}>{r.reason || "—"}</td>
                    <td>
                      {show === "pending" ? (
                        <span style={{ color: w.late ? "#dc2626" : undefined, fontWeight: w.late ? 700 : undefined }}>
                          {w.text}
                          {w.late ? " (over 24h)" : ""}
                        </span>
                      ) : r.decided_at ? (
                        fmt(r.decided_at)
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {show === "pending" ? (
                        canAct ? (
                          <>
                            <button className="adm-btn adm-approve-btn" disabled={busy === r.id} onClick={() => approve(r)}>
                              {busy === r.id ? "Working…" : "Approve"}
                            </button>{" "}
                            <button className="adm-btn adm-reject-btn" disabled={busy === r.id} onClick={() => reject(r)}>
                              Reject
                            </button>
                          </>
                        ) : (
                          "—"
                        )
                      ) : (
                        <>
                          {r.status === "approved" ? "Approved" : "Rejected"}
                          {r.reject_reason ? ` — ${r.reject_reason}` : ""}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
