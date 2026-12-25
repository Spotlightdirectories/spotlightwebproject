"use client";

// ===============================================================
// src/app/(standalone)/admin/ZonalRolesTab.tsx
//
// Zonal Partner roles — super_admin and admin. A partner who reaches
// 50 active yearly-plan vendors is placed in line for their zone (the
// partner with the earliest "reached 50" date goes first). Spotlight
// then contacts them to confirm readiness, ability and willingness,
// and only after that conversation does an admin press Confirm.
// "Unassign" removes an offer or a confirmed role and needs a written
// reason. The database does all the checking (Confirm is blocked if
// the partner has dropped below 50); this screen only calls it.
// ===============================================================

import { Fragment, useCallback, useEffect, useState } from "react";
import { adminSupabase, type AdminRole } from "@/lib/adminSupabase";

type RoleRow = {
  id: string;
  zone_id: number;
  partner_id: string;
  status: string;
  reached_50_at: string | null;
  notified_at: string | null;
  confirmed_at: string | null;
  decline_reason: string | null;
  unassigned_reason: string | null;
  reason: string | null;
  ended_at: string | null;
};

type PartnerLite = { id: string; name: string | null; phone: string | null; email: string | null };
type ZoneLite = { id: number; name: string };

// One row per zone, from the read-only admin_zone_overview() function
type ZoneOverviewRow = {
  zone_id: number;
  zone_name: string;
  zone_state: string;
  lga_count: number;
  partner_count: number;
  top_partner: string | null;
  top_count: number | null;
  holder: string | null;
  holder_status: string | null;
};

const OPEN_STATUSES = ["waiting", "eligible", "active"];

function fmt(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString() : "—";
}

export default function ZonalRolesTab({ currentRole }: { currentRole: AdminRole }) {
  void currentRole;

  const [roles, setRoles] = useState<RoleRow[] | null>(null);
  const [partners, setPartners] = useState<Record<string, PartnerLite>>({});
  const [zones, setZones] = useState<Record<number, string>>({});
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [zoneRows, setZoneRows] = useState<ZoneOverviewRow[] | null>(null);
  const [zoneError, setZoneError] = useState("");
  const [zoneSearch, setZoneSearch] = useState("");
  const [openStates, setOpenStates] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    const { data: roleData, error } = await adminSupabase
      .from("partner_zone_roles")
      .select("id, zone_id, partner_id, status, reached_50_at, notified_at, confirmed_at, decline_reason, unassigned_reason, reason, ended_at")
      .order("reached_50_at", { ascending: true })
      .returns<RoleRow[]>();

    if (error) {
      setLoadError(error.message);
      setRoles([]);
      return;
    }
    const list = roleData || [];

    const partnerIds = Array.from(new Set(list.map((r) => r.partner_id)));
    if (partnerIds.length > 0) {
      const { data: pData } = await adminSupabase
        .from("partners")
        .select("id, name, phone, email")
        .in("id", partnerIds)
        .returns<PartnerLite[]>();
      const map: Record<string, PartnerLite> = {};
      (pData || []).forEach((p) => (map[p.id] = p));
      setPartners(map);
    }

    const { data: zData } = await adminSupabase.from("partner_zones").select("id, name").returns<ZoneLite[]>();
    const zmap: Record<number, string> = {};
    (zData || []).forEach((z) => (zmap[z.id] = z.name));
    setZones(zmap);

    setRoles(list);

    // All zones overview (read-only). A failure here only affects the
    // "All zones" table below; the rest of the screen still works.
    const { data: zoData, error: zoError } = await adminSupabase.rpc("admin_zone_overview");
    if (zoError) {
      setZoneError(zoError.message);
      setZoneRows([]);
    } else {
      setZoneError("");
      setZoneRows((zoData || []) as ZoneOverviewRow[]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function confirmRole(role: RoleRow) {
    const p = partners[role.partner_id];
    if (
      !confirm(
        `Confirm ${p?.name || "this partner"} as Zonal Partner for ${zones[role.zone_id] || "the zone"}?\n\n` +
          "Only do this after Spotlight has spoken to them and they have confirmed they are ready, able and willing."
      )
    )
      return;
    setBusyId(role.id);
    const { error } = await adminSupabase.rpc("admin_confirm_zonal_role", { p_role: role.id });
    setBusyId(null);
    if (error) {
      alert("Could not confirm: " + error.message);
      return;
    }
    load();
  }

  async function unassignRole(role: RoleRow) {
    const reason = prompt("Reason for unassigning (required, at least 5 characters):");
    if (!reason) return;
    setBusyId(role.id);
    const { error } = await adminSupabase.rpc("admin_unassign_zonal_role", { p_role: role.id, p_reason: reason.trim() });
    setBusyId(null);
    if (error) {
      alert("Could not unassign: " + error.message);
      return;
    }
    load();
  }

  const zoneList = (zoneRows || []).filter((z) => {
    const q = zoneSearch.trim().toLowerCase();
    return !q || z.zone_name.toLowerCase().includes(q) || (z.zone_state || "").toLowerCase().includes(q);
  });
  const zonesHeld = (zoneRows || []).filter((z) => z.holder_status === "active").length;

  // Zones grouped by state (in the order the function returns them,
  // which is already by state then zone name).
  const stateGroups: { state: string; zones: ZoneOverviewRow[] }[] = [];
  zoneList.forEach((z) => {
    const last = stateGroups[stateGroups.length - 1];
    if (last && last.state === z.zone_state) last.zones.push(z);
    else stateGroups.push({ state: z.zone_state, zones: [z] });
  });
  const searching = zoneSearch.trim().length > 0;

  function toggleState(state: string) {
    setOpenStates((prev) => {
      const next = new Set(prev);
      if (next.has(state)) next.delete(state);
      else next.add(state);
      return next;
    });
  }

  function holderLabel(z: ZoneOverviewRow) {
    if (!z.holder_status) return "Open";
    if (z.holder_status === "active") return `Zonal Partner: ${z.holder}`;
    if (z.holder_status === "eligible") return `Eligible: ${z.holder} (awaiting your Confirm)`;
    return `Waiting in line: ${z.holder}`;
  }

  const open = (roles || []).filter((r) => OPEN_STATUSES.includes(r.status));
  const closed = (roles || []).filter((r) => !OPEN_STATUSES.includes(r.status)).slice(-30).reverse();

  return (
    <div>
      <h1 className="adm-section-heading">Zonal Partners</h1>
      <p style={{ marginBottom: 12 }}>
        <strong>Eligible</strong> = reached 50 active yearly-plan vendors and is next in line. Spotlight should contact
        them first; press <strong>Confirm</strong> only once they have agreed. <strong>Unassign</strong> needs a reason.
        An &quot;email pending&quot; note means the congratulation email has not been sent yet.
      </p>

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>Zone</th><th>Partner</th><th>Contact</th><th>Status</th><th>Reached 50</th><th>Email</th><th>Action</th></tr>
          </thead>
          <tbody>
            {roles === null && <tr><td colSpan={7} className="adm-empty-cell">Loading…</td></tr>}
            {roles !== null && loadError && <tr><td colSpan={7} className="adm-empty-cell">{loadError}</td></tr>}
            {roles !== null && !loadError && open.length === 0 && (
              <tr><td colSpan={7} className="adm-empty-cell">✓ No partner has reached 50 yet.</td></tr>
            )}
            {open.map((r) => {
              const p = partners[r.partner_id];
              return (
                <tr key={r.id}>
                  <td>{zones[r.zone_id] || r.zone_id}</td>
                  <td>{p?.name || "—"}</td>
                  <td style={{ fontSize: 13 }}>{p?.phone || "—"}<br />{p?.email || "—"}</td>
                  <td>{r.status}</td>
                  <td>{fmt(r.reached_50_at)}</td>
                  <td>{r.status === "eligible" ? (r.notified_at ? `Sent ${fmt(r.notified_at)}` : "Email pending") : "—"}</td>
                  <td>
                    {r.status === "eligible" && (
                      <button className="adm-btn adm-approve-btn" disabled={busyId === r.id} onClick={() => confirmRole(r)}>
                        Confirm
                      </button>
                    )}{" "}
                    {(r.status === "eligible" || r.status === "active") && (
                      <button className="adm-btn adm-reject-btn" disabled={busyId === r.id} onClick={() => unassignRole(r)}>
                        Unassign
                      </button>
                    )}
                    {r.status === "waiting" && "Waiting in line"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h1 className="adm-section-heading" style={{ marginTop: 32 }}>Recent decisions</h1>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>Zone</th><th>Partner</th><th>Outcome</th><th>Reason</th><th>Ended</th></tr>
          </thead>
          <tbody>
            {closed.length === 0 && <tr><td colSpan={5} className="adm-empty-cell">Nothing yet.</td></tr>}
            {closed.map((r) => (
              <tr key={r.id}>
                <td>{zones[r.zone_id] || r.zone_id}</td>
                <td>{partners[r.partner_id]?.name || "—"}</td>
                <td>{r.status}</td>
                <td style={{ maxWidth: 320, whiteSpace: "pre-wrap" }}>{r.decline_reason || r.unassigned_reason || r.reason || "—"}</td>
                <td>{fmt(r.ended_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h1 className="adm-section-heading" style={{ marginTop: 32 }}>All zones</h1>
      <p style={{ marginBottom: 12 }}>
        {zoneRows === null
          ? "Loading…"
          : `${zonesHeld} of ${zoneRows.length} zones have a confirmed Zonal Partner. "Leading partner" is the partner in that zone with the most active yearly-plan vendors (50 needed).`}
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <input
          type="text"
          className="adm-search"
          placeholder="Search by zone or state…"
          value={zoneSearch}
          onChange={(e) => setZoneSearch(e.target.value)}
          style={{ maxWidth: 360, width: "100%" }}
        />
        <button className="adm-btn" onClick={() => setOpenStates(new Set(stateGroups.map((g) => g.state)))}>
          Expand all
        </button>
        <button className="adm-btn" onClick={() => setOpenStates(new Set())}>
          Collapse all
        </button>
      </div>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>Zone</th><th>Areas (LGAs)</th><th>Partners</th><th>Leading partner</th><th>Zonal Partner</th></tr>
          </thead>
          <tbody>
            {zoneRows === null && <tr><td colSpan={5} className="adm-empty-cell">Loading…</td></tr>}
            {zoneRows !== null && zoneError && <tr><td colSpan={5} className="adm-empty-cell">{zoneError}</td></tr>}
            {zoneRows !== null && !zoneError && stateGroups.length === 0 && (
              <tr><td colSpan={5} className="adm-empty-cell">No zones match.</td></tr>
            )}
            {stateGroups.map((g) => {
              const isOpen = searching || openStates.has(g.state);
              const held = g.zones.filter((z) => z.holder_status === "active").length;
              const openCount = g.zones.filter((z) => !z.holder_status).length;
              return (
                <Fragment key={g.state}>
                  <tr
                    onClick={() => toggleState(g.state)}
                    style={{ cursor: "pointer", fontWeight: 600, background: "rgba(128,128,128,0.12)" }}
                  >
                    <td colSpan={5}>
                      {isOpen ? "▼" : "▶"} {g.state} — {g.zones.length} {g.zones.length === 1 ? "zone" : "zones"} · {held} held · {openCount} open
                    </td>
                  </tr>
                  {isOpen &&
                    g.zones.map((z) => (
                      <tr key={z.zone_id}>
                        <td style={{ paddingLeft: 28 }}>{z.zone_name}</td>
                        <td>{z.lga_count}</td>
                        <td>{z.partner_count}</td>
                        <td>{z.top_partner ? `${z.top_partner} — ${z.top_count ?? 0} / 50` : "—"}</td>
                        <td>{holderLabel(z)}</td>
                      </tr>
                    ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
