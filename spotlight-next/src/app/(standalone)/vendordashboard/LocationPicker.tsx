"use client";

// "Available at" picker for a product or service.
// Shown only when the business has at least one extra branch.
//   value === null  -> available at every location (default)
//   value === [...] -> only the listed locations: 0 = head office, any other number = that branch's id
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type BranchRow = { id: number; branch_name: string | null; state: string | null; lga: string | null };

export default function LocationPicker({
  vendorId,
  vendorName,
  value,
  onChange,
}: {
  vendorId: string;
  vendorName: string;
  value: number[] | null;
  onChange: (next: number[] | null) => void;
}) {
  const [branches, setBranches] = useState<BranchRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("branches")
        .select("id, branch_name, state, lga")
        .eq("vendor_id", vendorId)
        .order("id", { ascending: true });
      if (!cancelled) setBranches((data as BranchRow[]) || []);
    })();
    return () => {
      cancelled = true;
    };
  }, [vendorId]);

  if (branches.length === 0) return null;

  const everywhere = value === null;
  const selected = value || [];

  function toggle(id: number) {
    const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
    onChange(next);
  }

  const rowStyle = { display: "flex", alignItems: "center", gap: 8, margin: "6px 0", cursor: "pointer" } as const;

  return (
    <div style={{ margin: "16px 0" }}>
      <label className="vd-label">Available at</label>
      <label style={rowStyle}>
        <input type="radio" name="item-locations" checked={everywhere} onChange={() => onChange(null)} />
        <span>All my locations</span>
      </label>
      <label style={rowStyle}>
        <input type="radio" name="item-locations" checked={!everywhere} onChange={() => onChange(value ?? [])} />
        <span>Only some locations</span>
      </label>

      {!everywhere && (
        <div style={{ margin: "6px 0 0 26px" }}>
          <label style={rowStyle}>
            <input type="checkbox" checked={selected.includes(0)} onChange={() => toggle(0)} />
            <span>{vendorName} (head office)</span>
          </label>
          {branches.map((b) => (
            <label key={b.id} style={rowStyle}>
              <input type="checkbox" checked={selected.includes(b.id)} onChange={() => toggle(b.id)} />
              <span>
                {b.branch_name || "Branch"}
                {b.lga || b.state ? ` — ${[b.lga, b.state].filter(Boolean).join(", ")}` : ""}
              </span>
            </label>
          ))}
        </div>
      )}
      <p className="vd-product-image-hint">
        Customers searching in a place will only see this where it is available.
      </p>
    </div>
  );
}
