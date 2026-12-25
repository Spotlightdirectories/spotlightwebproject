"use client";

// ===============================================================
// ZoneTab.tsx — shown ONLY to a confirmed zonal partner. Lists the
// partners in their own zone (full name, phone, email, joined, active
// or inactive, vendors) and those partners' vendors (business name,
// owner full name, contact, start date, active or inactive). The data
// comes from database functions that refuse everyone else, so hiding
// this tab is only a convenience — it is not what protects the data.
// ===============================================================

import type { ZonePartnerRow, ZoneVendorRow } from "./types";

type Props = {
  zoneName: string | null;
  partners: ZonePartnerRow[];
  vendors: ZoneVendorRow[];
  onResign: () => void;
};

function fmtDate(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString() : "—";
}

export default function ZoneTab({ zoneName, partners, vendors, onResign }: Props) {
  return (
    <>
      <div className="pd-section">
        <h2 className="pd-section-heading">My Zone{zoneName ? ` — ${zoneName}` : ""}</h2>
        <p className="pd-section-note">
          You are the confirmed Zonal Partner for this zone. You earn 5% of the commissions earned by the partners in
          your zone, paid by Spotlight on top — nothing is deducted from them. Please keep their details private and use
          them only to support them.
        </p>
        <button className="pd-btn" onClick={onResign}>Resign as Zonal Partner</button>
      </div>

      <div className="pd-section">
        <h2 className="pd-section-heading">Partners in my zone</h2>
        <div className="pd-table-wrap">
          <table className="pd-table">
            <thead>
              <tr>
                <th>Name</th><th>Phone</th><th>Email</th><th>Joined</th><th>Status</th><th>Vendors</th><th>Yearly (of 50)</th>
              </tr>
            </thead>
            <tbody>
              {partners.length === 0 ? (
                <tr><td colSpan={7} className="pd-empty-cell">No other partners in your zone yet.</td></tr>
              ) : (
                partners.map((p) => (
                  <tr key={p.partner_id}>
                    <td>{p.full_name || "—"}</td>
                    <td>{p.phone || "—"}</td>
                    <td>{p.email || "—"}</td>
                    <td>{fmtDate(p.joined_at)}</td>
                    <td>{p.is_active ? "Active" : "Inactive"}</td>
                    <td>{p.vendors_brought}</td>
                    <td>{p.yearly_active}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="pd-section">
        <h2 className="pd-section-heading">Vendors brought by partners in my zone</h2>
        <div className="pd-table-wrap">
          <table className="pd-table">
            <thead>
              <tr>
                <th>Business</th><th>Owner</th><th>Partner</th><th>Email</th><th>WhatsApp</th><th>Phone</th><th>Started</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {vendors.length === 0 ? (
                <tr><td colSpan={8} className="pd-empty-cell">No vendors yet.</td></tr>
              ) : (
                vendors.map((v) => (
                  <tr key={v.vendor_id}>
                    <td>{v.business_name || "—"}</td>
                    <td>{v.owner_name || "—"}</td>
                    <td>{v.partner_name || "—"}</td>
                    <td>{v.email || "—"}</td>
                    <td>{v.whatsapp || "—"}</td>
                    <td>{v.telephone || "—"}</td>
                    <td>{fmtDate(v.started_at)}</td>
                    <td>{v.is_active ? "Active" : "Inactive"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
