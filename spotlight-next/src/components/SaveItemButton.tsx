"use client";

// Heart "Save / Saved" button for a product or a service (same saved
// list the mobile app uses: customer_saved_items). Not logged in ->
// sent to customer login and brought back here afterwards.

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

export default function SaveItemButton({ kind, itemId }: { kind: "product" | "service"; itemId: string }) {
  const col = kind === "product" ? "product_id" : "service_id";
  const router = useRouter();
  const pathname = usePathname();
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [hasSession, setHasSession] = useState(false);
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) { if (!cancelled) { setHasSession(false); setReady(true); } return; }
        if (!cancelled) setHasSession(true);
        const { data: c } = await supabase.from("customers").select("id").eq("auth_user_id", session.user.id).maybeSingle();
        if (cancelled) return;
        if (!c) { setReady(true); return; }
        setCustomerId(c.id);
        const { data: row } = await supabase.from("customer_saved_items").select("id").eq("customer_id", c.id).eq(col, itemId).maybeSingle();
        if (cancelled) return;
        setSaved(!!row);
        setReady(true);
      } catch {
        if (!cancelled) setReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [itemId, col]);

  async function toggle() {
    if (busy || !ready) return;
    if (!hasSession) {
      router.push(`/customer-login?next=${encodeURIComponent(pathname || "/")}`);
      return;
    }
    if (!customerId) {
      window.alert("Please log in with a customer account to save items.");
      return;
    }
    setBusy(true);
    const was = saved;
    setSaved(!was);
    let failed = false;
    if (was) {
      const { error } = await supabase.from("customer_saved_items").delete().eq("customer_id", customerId).eq(col, itemId);
      failed = !!error;
    } else {
      const { error } = await supabase.from("customer_saved_items").insert({ customer_id: customerId, [col]: itemId });
      failed = !!error && error.code !== "23505";
    }
    if (failed) { setSaved(was); window.alert("Couldn't update. Please check your connection and try again."); }
    setBusy(false);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      style={{ display: "inline-flex", alignItems: "center", gap: 8, margin: "10px 0", padding: "8px 16px", borderRadius: 8, border: "1px solid var(--color-border, #333)", background: "transparent", color: "inherit", fontSize: 14, fontWeight: 600, cursor: "pointer" }}
    >
      <i className={saved ? "fa-solid fa-heart" : "fa-regular fa-heart"} style={saved ? { color: "var(--color-primary, #ffb400)" } : undefined}></i>
      <span>{saved ? "Saved" : "Save"}</span>
    </button>
  );
}
