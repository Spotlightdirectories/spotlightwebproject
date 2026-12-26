"use client";

// ===============================================================
// src/components/NotificationBell.tsx
//
// Bell + red count + dropdown list of "what's new / what needs you".
// One shared component for vendors, customers and partners: the list
// itself is built in the database (get_my_notifications), so this file
// only shows it. Opening the bell calls mark_notifications_seen, which
// clears the count (items that still need action, e.g. an unanswered
// visit request, come back on the next page load until dealt with).
//
// - Partners sign in through their own isolated client, so the caller
//   can pass `client` (default is the normal shared client).
// - `onNavigate` lets a page handle a tap itself (e.g. the vendor
//   dashboard switches tab without reloading). Return true if handled;
//   otherwise the bell navigates to the right page.
// ===============================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase as sharedClient } from "@/lib/supabase";
import styles from "./NotificationBell.module.css";

export type NotificationItem = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  target: string | null;
  ref: string | null;
  at: string;
  unread: boolean;
  action: boolean;
};

type Payload = { unread_count: number; roles: string[]; items: NotificationItem[] };

// Vendor dashboard tab each vendor_* target opens.
export const VENDOR_TARGET_TAB: Record<string, string> = {
  vendor_visit_requests: "visitRequests",
  vendor_quote_requests: "visitRequests",
  vendor_overview: "overview",
  vendor_listings: "products",
  vendor_profile: "profile",
  vendor_verification: "verification",
  vendor_subscription: "subscription",
};

// Partner dashboard tab each partner_* target opens.
export const PARTNER_TARGET_TAB: Record<string, string> = {
  partner_earnings: "earnings",
  partner_payout: "account",
};

export function pathForNotification(item: NotificationItem): string | null {
  const t = item.target || "";
  if (t in VENDOR_TARGET_TAB) return `/vendordashboard?tab=${VENDOR_TARGET_TAB[t]}`;
  if (t === "customer_visit_requests" || t === "customer_quote_requests") return "/customer-profile";
  if (t === "vendor_page" && item.ref) return `/vendor/${item.ref}`;
  if (t in PARTNER_TARGET_TAB) return "/partner-dashboard";
  return null;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export default function NotificationBell({
  client = sharedClient,
  onNavigate,
  persistentCount,
}: {
  client?: SupabaseClient;
  onNavigate?: (item: NotificationItem) => boolean;
  // 2026-12-26: when given (vendor dashboard only), the red number is this
  // total of things still needing attention. It does NOT clear when the bell
  // is opened; it drops only as each item is dealt with. Customers and
  // partners do not pass it, so their bell works exactly as before.
  persistentCount?: number;
}) {
  const router = useRouter();
  const [signedIn, setSignedIn] = useState(false);
  const [data, setData] = useState<Payload | null>(null);
  const [badge, setBadge] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: payload, error } = await client.rpc("get_my_notifications");
      if (error || !payload) return;
      const p = payload as Payload;
      setData(p);
      setBadge(p.unread_count || 0);
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    let cancelled = false;
    client.auth.getSession().then(({ data: { session } }) => {
      if (cancelled) return;
      setSignedIn(!!session);
      if (session) load();
    });
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      setSignedIn(!!session);
      if (!session) { setData(null); setBadge(0); setOpen(false); }
    });
    return () => { cancelled = true; subscription.unsubscribe(); };
  }, [client, load]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    // Refresh, then mark as seen so the count clears.
    await load();
    if (persistentCount === undefined) setBadge(0);
    client.rpc("mark_notifications_seen").then(() => {});
  }

  function handleItem(item: NotificationItem) {
    setOpen(false);
    if (onNavigate && onNavigate(item)) return;
    const path = pathForNotification(item);
    if (path) router.push(path);
  }

  if (!signedIn) return null;

  const items = data?.items || [];
  const shownBadge = persistentCount !== undefined ? persistentCount : badge;

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        type="button"
        className={styles.bellBtn}
        aria-label={shownBadge > 0 ? `Notifications, ${shownBadge} new` : "Notifications"}
        aria-expanded={open}
        onClick={toggle}
      >
        <i className="fa-regular fa-bell"></i>
        {shownBadge > 0 && <span className={styles.badge}>{shownBadge > 9 ? "9+" : shownBadge}</span>}
      </button>

      {open && (
        <div className={styles.panel} role="dialog" aria-label="Notifications">
          <div className={styles.panelTitle}>Notifications</div>
          {loading && items.length === 0 ? (
            <div className={styles.empty}>Loading…</div>
          ) : items.length === 0 ? (
            <div className={styles.empty}>You&apos;re all caught up.</div>
          ) : (
            <ul className={styles.list}>
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`${styles.item}${item.unread ? " " + styles.itemUnread : ""}${item.action ? " " + styles.itemAction : ""}`}
                    onClick={() => handleItem(item)}
                  >
                    <span className={styles.itemTitle}>{item.title}</span>
                    {item.body && <span className={styles.itemBody}>{item.body}</span>}
                    {!item.action && <span className={styles.itemTime}>{timeAgo(item.at)}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
