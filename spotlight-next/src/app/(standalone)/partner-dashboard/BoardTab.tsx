"use client";

// ===============================================================
// BoardTab.tsx — the private Partners Board. Only approved, signed-in
// partners can load this (the database function refuses anyone else).
// Shows first name + last initial, photo, state, vendors onboarded
// (free / paid) and progress toward 50 yearly-plan vendors. It never
// shows contact details, bank details, NIN, Tax ID, or any budget
// amount — only whether monthly rewards are open or paused.
// ===============================================================

import { useMemo, useState } from "react";
import type { BoardRow } from "./types";

type Props = {
  rows: BoardRow[];
  rewardsStatus: "open" | "paused" | null;
};

export default function BoardTab({ rows, rewardsStatus }: Props) {
  const [search, setSearch] = useState("");

  const visible = useMemo(() => {
    const term = search.toLowerCase().trim();
    return [...rows]
      .filter((r) => !term || r.display_name.toLowerCase().includes(term) || (r.state || "").toLowerCase().includes(term))
      .sort((a, b) => b.paid_vendors + b.free_vendors - (a.paid_vendors + a.free_vendors));
  }, [rows, search]);

  return (
    <div className="pd-section">
      <h2 className="pd-section-heading">Partners Board</h2>
      <p className="pd-section-note">
        A private board for approved Spotlight partners. It shows each partner&apos;s first name, the first letter of
        their last name, their state, and the vendors they have onboarded. It is never shown to the public.
      </p>

      {rewardsStatus && (
        <p style={{ marginBottom: 16 }}>
          <strong>Free-vendor rewards this month:</strong>{" "}
          <span
            style={{
              padding: "2px 10px",
              borderRadius: 999,
              fontWeight: 600,
              background: rewardsStatus === "open" ? "#dcfce7" : "#fef3c7",
              color: rewardsStatus === "open" ? "#166534" : "#92400e",
            }}
          >
            {rewardsStatus === "open" ? "Open" : "Paused until next month"}
          </span>
        </p>
      )}

      <div className="pd-controls-row">
        <input
          type="text"
          className="pd-search"
          placeholder="Search by name or state..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {visible.length === 0 ? (
        <p className="pd-empty-cell">No partners to show yet.</p>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 14 }}>
          {visible.map((r, i) => {
            const pct = r.target > 0 ? Math.min(100, (r.yearly_active / r.target) * 100) : 0;
            const initial = (r.display_name || "?").trim().charAt(0).toUpperCase();
            return (
              <div
                key={`${r.display_name}-${i}`}
                style={{
                  border: "1px solid var(--color-border, #e5e7eb)",
                  borderRadius: 10,
                  padding: 14,
                  background: "var(--color-surface, #fff)",
                }}
              >
                <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 10 }}>
                  {r.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={r.photoUrl}
                      alt={r.display_name}
                      style={{ width: 52, height: 52, borderRadius: "50%", objectFit: "cover" }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 52,
                        height: 52,
                        borderRadius: "50%",
                        background: "var(--color-surface-alt, #f1f5f9)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontWeight: 700,
                        fontSize: 20,
                      }}
                    >
                      {initial}
                    </div>
                  )}
                  <div>
                    <div style={{ fontWeight: 600 }}>{r.display_name}</div>
                    <div style={{ fontSize: 13, color: "var(--color-text-muted, #64748b)" }}>{r.state || "—"}</div>
                  </div>
                </div>
                <div style={{ fontSize: 13, marginBottom: 8 }}>
                  Free vendors: <strong>{r.free_vendors}</strong> · Paid vendors: <strong>{r.paid_vendors}</strong>
                </div>
                <div style={{ fontSize: 12, marginBottom: 4 }}>
                  Yearly-plan vendors: {r.yearly_active} / {r.target}
                </div>
                <div className="pd-progress-track">
                  <div className="pd-progress-fill" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
