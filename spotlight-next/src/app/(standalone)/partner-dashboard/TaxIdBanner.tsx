"use client";

// ===============================================================
// TaxIdBanner.tsx — shown on the dashboard to a partner who set up
// their account before the Tax ID rule existed. No payment can be
// released to a partner without a Tax ID, so this asks for it. Saved
// through the submit_partner_tin() database function (partners cannot
// edit their own row directly).
// ===============================================================

import { useState } from "react";
import { partnerSupabase } from "@/lib/partnerSupabase";

export default function TaxIdBanner({ onSaved }: { onSaved: () => void }) {
  const [taxId, setTaxId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setError("");
    const digits = taxId.replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 15) {
      setError("Please enter a valid Tax ID (8 to 15 digits).");
      return;
    }
    setSaving(true);
    const { error: rpcError } = await partnerSupabase.rpc("submit_partner_tin", { p_tin: taxId.trim() });
    setSaving(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    onSaved();
  }

  return (
    <div className="pd-closing-notice" style={{ margin: "16px 24px 0" }}>
      <p style={{ margin: "0 0 8px" }}>
        <strong>Please add your Tax ID.</strong> Nigerian tax rules require us to keep a Tax ID on record for people we
        pay, and we cannot release any payment without it. No tax will be deducted from your earnings for now. We will
        review this in the second quarter of 2027 and tell every partner before anything changes.
      </p>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <input
          type="text"
          inputMode="numeric"
          placeholder="Your Tax ID number"
          value={taxId}
          onChange={(e) => setTaxId(e.target.value)}
          style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid var(--color-border, #cbd5e1)" }}
        />
        <button className="pd-btn" onClick={save} disabled={saving}>{saving ? "Saving..." : "Save Tax ID"}</button>
      </div>
      {error && <p style={{ margin: "8px 0 0", color: "#b91c1c" }}>{error}</p>}
    </div>
  );
}
