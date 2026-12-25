"use client";

// ===============================================================
// src/app/(standalone)/admin/FreeVendorClaimsTab.tsx
//
// Free-Vendor Claims — finance roles (super_admin, admin,
// finance_admin). The ₦200 reward for each free vendor a partner
// registers who completes onboarding, passes the automatic checks and
// stays live for 7 days.
//
// Monthly routine (the money rules live in the database, this screen
// only calls them):
//   1. "Open this month" — sets that month's budget (from the private
//      setting). Partners only ever see "open" or "paused", never this
//      amount. Nothing can be approved until the month is open.
//   2. "Approve qualified claims" — approves, first come first served,
//      up to 50 per partner and 90% of the budget. Claims that do not
//      fit are NOT carried over to the next month.
//   3. In the first week of the next month, "Mark paid" for each
//      partner after paying them. It is blocked if the partner has not
//      submitted a Tax ID.
// ===============================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import { adminSupabase, type AdminRole } from "@/lib/adminSupabase";

type ClaimRow = {
  id: string;
  vendor_id: string;
  partner_id: string;
  status: string;
  reject_reason: string | null;
  qualified_at: string | null;
  amount_kobo: number;
};

type PartnerLite = { id: string; name: string | null; tin_submitted_at: string | null };

function currentMonthValue() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export default function FreeVendorClaimsTab({ currentRole }: { currentRole: AdminRole }) {
  void currentRole;

  const [month, setMonth] = useState(currentMonthValue());
  const [claims, setClaims] = useState<ClaimRow[] | null>(null);
  const [partners, setPartners] = useState<Record<string, PartnerLite>>({});
  const [vendorNames, setVendorNames] = useState<Record<string, string>>({});
  const [tranche, setTranche] = useState<{ id: string; budget_kobo: number } | null>(null);
  const [checkingCount, setCheckingCount] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);

  const monthStart = `${month}-01`;

  const load = useCallback(async () => {
    setLoadError("");
    const start = new Date(`${month}-01T00:00:00`);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);

    const { data, error } = await adminSupabase
      .from("free_vendor_claims")
      .select("id, vendor_id, partner_id, status, reject_reason, qualified_at, amount_kobo")
      .gte("qualified_at", start.toISOString())
      .lt("qualified_at", end.toISOString())
      .order("qualified_at", { ascending: true })
      .returns<ClaimRow[]>();

    if (error) {
      setLoadError(error.message);
      setClaims([]);
      return;
    }
    const list = data || [];

    const partnerIds = Array.from(new Set(list.map((c) => c.partner_id)));
    if (partnerIds.length > 0) {
      const { data: pData } = await adminSupabase
        .from("partners")
        .select("id, name, tin_submitted_at")
        .in("id", partnerIds)
        .returns<PartnerLite[]>();
      const map: Record<string, PartnerLite> = {};
      (pData || []).forEach((p) => (map[p.id] = p));
      setPartners(map);
    }

    const vendorIds = Array.from(new Set(list.map((c) => c.vendor_id)));
    if (vendorIds.length > 0) {
      const { data: vData } = await adminSupabase
        .from("vendors")
        .select("id, name")
        .in("id", vendorIds)
        .returns<{ id: string; name: string | null }[]>();
      const vmap: Record<string, string> = {};
      (vData || []).forEach((v) => (vmap[v.id] = v.name || "—"));
      setVendorNames(vmap);
    }

    const { data: tData } = await adminSupabase
      .from("campaign_tranches")
      .select("id, budget_kobo")
      .eq("month", monthStart)
      .maybeSingle();
    setTranche((tData as { id: string; budget_kobo: number } | null) || null);

    const { count } = await adminSupabase
      .from("free_vendor_claims")
      .select("id", { count: "exact", head: true })
      .eq("status", "checking");
    setCheckingCount(count || 0);

    setClaims(list);
  }, [month, monthStart]);

  useEffect(() => {
    load();
  }, [load]);

  async function openMonth() {
    if (!confirm(`Open ${month} for free-vendor rewards? Partners will see "open" until the budget is used up.`)) return;
    setBusy(true);
    const { error } = await adminSupabase.rpc("admin_open_tranche", { p_month: monthStart });
    setBusy(false);
    if (error) {
      alert("Could not open the month: " + error.message);
      return;
    }
    load();
  }

  async function approveAll() {
    if (!confirm("Approve this month's qualified claims, first come first served within the limits?")) return;
    setBusy(true);
    const { data, error } = await adminSupabase.rpc("admin_approve_free_vendor_claims", { p_month: monthStart });
    setBusy(false);
    if (error) {
      alert("Could not approve: " + error.message);
      return;
    }
    alert(`${data ?? 0} claim(s) approved.`);
    load();
  }

  async function markPaid(partnerId: string, name: string) {
    if (!confirm(`Mark ${name}'s approved claims for ${month} as paid? Only do this after you have paid them.`)) return;
    setBusy(true);
    const { data, error } = await adminSupabase.rpc("admin_mark_free_vendor_claims_paid", {
      p_partner: partnerId,
      p_month: monthStart,
    });
    setBusy(false);
    if (error) {
      alert("Could not mark as paid: " + error.message);
      return;
    }
    alert(`${data ?? 0} claim(s) marked as paid.`);
    load();
  }

  const byPartner = useMemo(() => {
    const map: Record<string, { qualified: number; approved: number; paid: number }> = {};
    (claims || []).forEach((c) => {
      if (!map[c.partner_id]) map[c.partner_id] = { qualified: 0, approved: 0, paid: 0 };
      if (c.status === "qualified") map[c.partner_id].qualified++;
      if (c.status === "approved") map[c.partner_id].approved++;
      if (c.status === "paid") map[c.partner_id].paid++;
    });
    return map;
  }, [claims]);

  const qualifiedTotal = (claims || []).filter((c) => c.status === "qualified").length;

  return (
    <div>
      <h1 className="adm-section-heading">Free-Vendor Claims</h1>

      <div className="adm-review-history-controls" style={{ alignItems: "center" }}>
        <label>
          Month:{" "}
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="adm-history-search" />
        </label>
        {tranche ? (
          <span>
            <strong>Open.</strong> Budget: ₦{(tranche.budget_kobo / 100).toLocaleString()} (private — partners only see
            &quot;open&quot; or &quot;paused&quot;)
          </span>
        ) : (
          <button className="adm-btn adm-approve-btn" disabled={busy} onClick={openMonth}>
            Open this month
          </button>
        )}
        {tranche && qualifiedTotal > 0 && (
          <button className="adm-btn adm-approve-btn" disabled={busy} onClick={approveAll}>
            Approve qualified claims ({qualifiedTotal})
          </button>
        )}
      </div>
      <p style={{ margin: "8px 0 16px", fontSize: 13 }}>
        {checkingCount} claim(s) are still being checked or waiting out the 7-day period (they appear here once they
        qualify).
      </p>

      <h2 className="adm-section-heading">By partner</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>Partner</th><th>Qualified</th><th>Approved (unpaid)</th><th>Paid</th><th>Tax ID</th><th>Action</th></tr>
          </thead>
          <tbody>
            {claims === null && <tr><td colSpan={6} className="adm-empty-cell">Loading…</td></tr>}
            {claims !== null && loadError && <tr><td colSpan={6} className="adm-empty-cell">{loadError}</td></tr>}
            {claims !== null && !loadError && Object.keys(byPartner).length === 0 && (
              <tr><td colSpan={6} className="adm-empty-cell">✓ No qualified claims for this month.</td></tr>
            )}
            {Object.entries(byPartner).map(([pid, c]) => {
              const p = partners[pid];
              const hasTax = !!p?.tin_submitted_at;
              return (
                <tr key={pid}>
                  <td>{p?.name || "—"}</td>
                  <td>{c.qualified}</td>
                  <td>{c.approved}</td>
                  <td>{c.paid}</td>
                  <td>{hasTax ? "On file" : "Missing — cannot be paid"}</td>
                  <td>
                    {c.approved > 0 ? (
                      <button
                        className="adm-btn adm-approve-btn"
                        disabled={busy || !hasTax}
                        onClick={() => markPaid(pid, p?.name || "this partner")}
                      >
                        Mark paid
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h2 className="adm-section-heading" style={{ marginTop: 32 }}>All claims this month</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>Vendor</th><th>Partner</th><th>Qualified</th><th>Amount</th><th>Status</th></tr>
          </thead>
          <tbody>
            {(claims || []).length === 0 && <tr><td colSpan={5} className="adm-empty-cell">Nothing to show.</td></tr>}
            {(claims || []).map((c) => (
              <tr key={c.id}>
                <td>{vendorNames[c.vendor_id] || "—"}</td>
                <td>{partners[c.partner_id]?.name || "—"}</td>
                <td>{c.qualified_at ? new Date(c.qualified_at).toLocaleDateString() : "—"}</td>
                <td>₦{(c.amount_kobo / 100).toLocaleString()}</td>
                <td>{c.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
