"use client";

// Small "Available at: Head office, Ozoro" line for a product or service page.
// Shows nothing when the item is available at every location.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

export default function AvailableAt({ vendorId, ids }: { vendorId: string; ids?: number[] | null }) {
  const [names, setNames] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!ids || ids.length === 0) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("branches").select("id, branch_name").eq("vendor_id", vendorId);
      if (cancelled) return;
      const map: Record<number, string> = {};
      for (const b of (data as { id: number; branch_name: string | null }[]) || []) map[Number(b.id)] = b.branch_name || "Branch";
      setNames(map);
    })();
    return () => {
      cancelled = true;
    };
  }, [vendorId, ids]);

  if (!ids || ids.length === 0) return null;
  const label = ids.map((id) => (id === 0 ? "Head office" : names[id] || "Branch")).join(", ");
  return <p style={{ fontSize: "0.85rem", color: "#9ca3af", margin: "4px 0 8px" }}>Available at: {label}</p>;
}
