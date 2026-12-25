"use client";

// ===============================================================
// src/app/(standalone)/partner-dashboard/page.tsx
//
// Partner Dashboard — shell + auth guard + data loading, restructured
// (2026-08) as a sidebar + tab-per-section layout matching the admin
// dashboard exactly, per Cyril's explicit request. Production's
// actual admin/partner-dashboard.html has never had tabs — it's one
// long stacked page — and an earlier pass ported that literally, but
// Cyril specifically wanted the admin-style structure applied here
// too, so this shell now mirrors admin/page.tsx's pattern (TABS array,
// sidebar nav, one section visible at a time), with the same 8
// sections regrouped into 4 tabs: Overview (referral link + earnings
// summary + performance + monthly bonus), Earnings (breakdown +
// reward/bonus history), Downline, and Account.
//
// All the underlying data logic is unchanged from the original build:
//
// 1. NO client-side call to unlock_commissions() on load. An hourly
//    pg_cron job (unlock-commissions-job, confirmed via cron.job)
//    already flips pending -> available globally; a per-visit RPC
//    call here was pure redundant load, not a real requirement.
//
// 2. "Free Vendor" commission type dropped everywhere per Cyril's
//    confirmed decision — nothing in the schema ever writes
//    type='free_vendor', so production's display of it was always a
//    dead field.
//
// 3. Downline table: production ran one commissions query PER
//    downline partner in a loop (N+1), and that query only worked
//    because of a since-closed RLS gap. "Their Earnings" (a downline
//    partner's own total) is dropped entirely; "Your Override
//    Earnings" is computed from the CURRENT partner's own
//    already-fetched commissions (type='override', grouped by
//    source_partner_id) — correct under RLS and one query instead
//    of N.
//
// 4. Close/Restore account go through the close_partner_account() /
//    restore_partner_account() SECURITY DEFINER RPCs instead of raw
//    client .update() calls — `partners` has no UPDATE policy for a
//    plain authenticated user at all.
//
// 5. Known, deliberately deferred gap (per Cyril: "note those gaps to
//    be fixed at the end"): close_partner_account() does NOT detach
//    the closing partner's referred vendors/downline partners, because
//    the pre-existing prevent_referral_update trigger blocks any
//    change to referred_by_partner_id/referred_by once set. Same root
//    cause blocks hard, forced closure once scheduled_deletion_at has
//    passed — this page detects that case read-only and shows a
//    "closed" screen + signs the partner out.
// ===============================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { partnerSupabase, getPartnerSession, setPartnerSession, clearPartnerSession } from "@/lib/partnerSupabase";
import type { PartnerRow, CommissionRow, PartnerProgress, BoardRow, ZonePartnerRow, ZoneVendorRow } from "./types";
import OverviewTab from "./OverviewTab";
import EarningsTab from "./EarningsTab";
import BoardTab from "./BoardTab";
import ZoneTab from "./ZoneTab";
import TaxIdBanner from "./TaxIdBanner";
import AccountTab from "./AccountTab";
import NotificationBell, { PARTNER_TARGET_TAB } from "@/components/NotificationBell";

// 2026-12 (new Partner Programme): the old Downline tab (5% override on
// referred partners) is replaced by the private Partners Board, and a
// "My Zone" tab appears only for a confirmed zonal partner.
type TabKey = "overview" | "earnings" | "board" | "zone" | "account";

const TABS: { key: TabKey; label: string; icon: string }[] = [
  { key: "overview", label: "Overview", icon: "fa-solid fa-gauge" },
  { key: "earnings", label: "Earnings", icon: "fa-solid fa-sack-dollar" },
  { key: "board", label: "Partners Board", icon: "fa-solid fa-users" },
  { key: "zone", label: "My Zone", icon: "fa-solid fa-map-location-dot" },
  { key: "account", label: "Account", icon: "fa-solid fa-user-gear" },
];

export default function PartnerDashboardPage() {
  const router = useRouter();

  const [checked, setChecked] = useState(false);
  const [partner, setPartner] = useState<PartnerRow | null>(null);
  const [closedOut, setClosedOut] = useState(false);
  const [commissions, setCommissions] = useState<CommissionRow[]>([]);
  const [isActive, setIsActive] = useState(false);
  const [progress, setProgress] = useState<PartnerProgress | null>(null);
  const [board, setBoard] = useState<BoardRow[]>([]);
  const [rewardsStatus, setRewardsStatus] = useState<"open" | "paused" | null>(null);
  const [zonePartners, setZonePartners] = useState<ZonePartnerRow[]>([]);
  const [zoneVendors, setZoneVendors] = useState<ZoneVendorRow[]>([]);
  const [loadError, setLoadError] = useState("");

  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Reward history filters (owned here so they persist across tab switches)
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [expanded, setExpanded] = useState(false);
  // Profile icon in the header (2026-12-25): own passport photo + dropdown
  const [ownPhotoUrl, setOwnPhotoUrl] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  // ---------------------------------------------------------------
  // LOAD
  // ---------------------------------------------------------------
  const load = useCallback(async () => {
    const cached = getPartnerSession();
    if (!cached) {
      router.replace("/partner-program#login");
      return;
    }

    const { data: { user }, error: authError } = await partnerSupabase.auth.getUser();
    if (authError || !user) {
      clearPartnerSession();
      router.replace("/partner-program#login");
      return;
    }

    const { data: p, error: partnerError } = await partnerSupabase
      .from("partners")
      .select("id, name, email, referral_code, account_status, scheduled_deletion_at, created_at, tin_submitted_at")
      .eq("user_id", user.id)
      .maybeSingle();

    if (partnerError || !p) {
      await partnerSupabase.auth.signOut();
      clearPartnerSession();
      router.replace("/partner-program#login");
      return;
    }

    // Hard-expiration check — read-only. If the 14-day window has
    // passed, this page cannot itself finalize the closure (no RPC
    // exists for it yet), so it signs the partner out and shows a
    // clear message instead of pretending the dashboard still works.
    if (p.scheduled_deletion_at && new Date() >= new Date(p.scheduled_deletion_at)) {
      await partnerSupabase.auth.signOut();
      clearPartnerSession();
      setClosedOut(true);
      setChecked(true);
      return;
    }

    setPartner(p as PartnerRow);

    // Own passport photo for the header icon. A failure just leaves the
    // initial letter showing.
    try {
      const { data: photoRow } = await partnerSupabase
        .from("partners")
        .select("photo_path")
        .eq("id", p.id)
        .maybeSingle();
      if (photoRow?.photo_path) {
        const { data: signed } = await partnerSupabase.storage
          .from("partner-verifications")
          .createSignedUrl(photoRow.photo_path, 3600);
        setOwnPhotoUrl(signed?.signedUrl || null);
      }
    } catch {
      /* ignore */
    }
    setPartnerSession({
      user_id: user.id,
      partner_id: p.id,
      name: p.name || "",
      email: p.email || "",
      referral_code: p.referral_code,
    });

    const { data: commissionData, error: commissionError } = await partnerSupabase
      .from("commissions")
      .select("id, amount, status, type, created_at, available_at, source_partner_id, vendor_id, vendors(name, plan_tier), vendor_payments(plan, billing_type)")
      .eq("partner_id", p.id)
      .order("created_at", { ascending: false });

    if (commissionError) {
      setLoadError(commissionError.message);
    } else {
      setCommissions((commissionData || []) as unknown as CommissionRow[]);
    }

    // "Active" = this partner added a vendor in the last 30 days.
    const { data: vendorRows } = await partnerSupabase
      .from("vendors")
      .select("id, referred_by_partner_id, created_at")
      .eq("referred_by_partner_id", p.id);

    let ownActive = false;
    const now = new Date();
    (vendorRows || []).forEach((v: { created_at: string }) => {
      const days = (now.getTime() - new Date(v.created_at).getTime()) / (1000 * 60 * 60 * 24);
      if (days <= 30) ownActive = true;
    });
    setIsActive(ownActive);

    // New Partner Programme data. Each call is separate so one failure
    // never blocks the rest of the dashboard.
    const { data: progressData } = await partnerSupabase.rpc("my_partner_progress").maybeSingle();
    const prog = (progressData || null) as PartnerProgress | null;
    setProgress(prog);

    const { data: statusData } = await partnerSupabase.rpc("rewards_status");
    setRewardsStatus(statusData === "open" || statusData === "paused" ? statusData : null);

    const { data: boardData } = await partnerSupabase.rpc("partners_board");
    const boardRows = (boardData || []) as BoardRow[];
    const photoPaths = boardRows.map((r) => r.photo_path).filter((x): x is string => !!x);
    if (photoPaths.length > 0) {
      const { data: signed } = await partnerSupabase.storage
        .from("partner-verifications")
        .createSignedUrls(photoPaths, 3600);
      const urlByPath: Record<string, string> = {};
      (signed || []).forEach((s) => {
        if (s.path && s.signedUrl) urlByPath[s.path] = s.signedUrl;
      });
      boardRows.forEach((r) => {
        r.photoUrl = r.photo_path ? urlByPath[r.photo_path] || null : null;
      });
    }
    setBoard(boardRows);

    if (prog?.role_status === "active") {
      const { data: zp } = await partnerSupabase.rpc("zone_partners");
      const { data: zv } = await partnerSupabase.rpc("zone_vendors");
      setZonePartners((zp || []) as ZonePartnerRow[]);
      setZoneVendors((zv || []) as ZoneVendorRow[]);
    } else {
      setZonePartners([]);
      setZoneVendors([]);
    }

    setChecked(true);
  }, [router]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!profileOpen) return;
    function onDoc(e: MouseEvent) {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    }
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [profileOpen]);

  async function handleLogout() {
    await partnerSupabase.auth.signOut();
    clearPartnerSession();
    router.replace("/partner-program#login");
  }

  async function handleClose() {
    const ok = confirm(
      "Are you sure you want to close your account?\n\n" +
        "You have 14 days to change your mind and restore your account. After that the closure is final, and within 30 more days your personal data is permanently erased: contact details, date of birth, location, identity document and login.\n\n" +
        "We keep the record of your commissions and payouts, and of the businesses and partners you registered, together with your name and referral code, because we must retain them for accounting and reporting. If any commission is still owed to you, we keep your bank details only until it is paid, then erase them.\n\n" +
        "Closing does not cancel or refund any active vendor subscriptions, and does not affect commissions you've already earned (available or paid). Vendors and partners already linked to your account remain linked."
    );
    if (!ok) return;

    const { error } = await partnerSupabase.rpc("close_partner_account");
    if (error) {
      alert(`Failed to close account: ${error.message}`);
      return;
    }
    alert("Your account has been scheduled for closure. You have 14 days to restore it. After that, your personal data is permanently erased within 30 days.");
    load();
  }

  async function handleRestore() {
    const ok = confirm("Do you want to restore your account?");
    if (!ok) return;

    const { error } = await partnerSupabase.rpc("restore_partner_account");
    if (error) {
      alert(`Failed to restore account: ${error.message}`);
      return;
    }
    alert("Your account has been restored.");
    load();
  }

  // Zonal role: a partner who has reached 50 yearly vendors may decline
  // the offer, and a confirmed zonal partner may resign. Both need a
  // written reason (the database refuses anything under 5 characters).
  async function handleDeclineZonal() {
    const reason = prompt("Please tell us why you are not taking up the Zonal Partner role (at least 5 characters):");
    if (!reason) return;
    const { error } = await partnerSupabase.rpc("partner_decline_zonal_role", { p_reason: reason.trim() });
    if (error) {
      alert(`Could not record your decision: ${error.message}`);
      return;
    }
    alert("Thank you. Your decision has been recorded.");
    load();
  }

  async function handleResignZonal() {
    const ok = confirm("Are you sure you want to resign as Zonal Partner? The role will be offered to the next partner in your zone.");
    if (!ok) return;
    const reason = prompt("Please tell us why you are resigning (at least 5 characters):");
    if (!reason) return;
    const { error } = await partnerSupabase.rpc("partner_resign_zonal_role", { p_reason: reason.trim() });
    if (error) {
      alert(`Could not record your resignation: ${error.message}`);
      return;
    }
    alert("Your resignation has been recorded.");
    setActiveTab("overview");
    load();
  }

  // ---------------------------------------------------------------
  // DERIVED TOTALS — computed once here, passed down to whichever
  // tab needs them.
  // ---------------------------------------------------------------
  const derived = useMemo(() => {
    let pending = 0, available = 0, paid = 0, total = 0;
    let vendorTotal = 0, zonalTotal = 0, bonusTotal = 0;
    const paidVendorIds = new Set<string>();

    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();
    let monthlyQualified = 0;
    let monthlyBonusEarned = 0;

    commissions.forEach((c) => {
      const amount = Number(c.amount) / 100;
      total += amount;
      if (c.status === "pending") pending += amount;
      if (c.status === "available") available += amount;
      if (c.status === "paid") paid += amount;

      if (c.type === "vendor") vendorTotal += amount;
      if (c.type === "zonal") zonalTotal += amount;
      if (c.type === "bonus") bonusTotal += amount;

      if (c.type === "vendor" && c.vendor_id) paidVendorIds.add(c.vendor_id);

      const created = new Date(c.created_at);
      const isCurrentMonth = created.getMonth() === currentMonth && created.getFullYear() === currentYear;
      if (isCurrentMonth) {
        const isYearly = c.vendor_payments?.billing_type === "yearly";
        if (c.type === "vendor" && isYearly) monthlyQualified++;
        if (c.type === "bonus") monthlyBonusEarned += amount;
      }
    });

    const bonusProgress = monthlyQualified % 50;

    return {
      pending, available, paid, total,
      vendorTotal, zonalTotal, bonusTotal,
      paidVendorCount: paidVendorIds.size,
      monthlyQualified, monthlyBonusEarned, bonusProgress,
    };
  }, [commissions]);

  // The Zone tab only exists for a confirmed zonal partner.
  const isZonalActive = progress?.role_status === "active";
  const visibleTabs = TABS.filter((t) => t.key !== "zone" || isZonalActive);

  const accountStatus = (() => {
    if (partner?.scheduled_deletion_at) return "Closing";
    if (partner?.account_status === "closed") return "Closed";
    if (isActive) return "Active";
    // A partner who joined within the last 30 days has had no time to add
    // a vendor yet, so show "New" instead of a discouraging "Inactive".
    const joinedDays = partner?.created_at
      ? (Date.now() - new Date(partner.created_at).getTime()) / (1000 * 60 * 60 * 24)
      : Infinity;
    return joinedDays <= 30 ? "New" : "Inactive";
  })();

  const daysRemaining = partner?.scheduled_deletion_at
    ? Math.max(0, Math.ceil((new Date(partner.scheduled_deletion_at).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
    : null;

  function downloadCSV() {
    const filtered = commissions.filter((c) => c.status !== "pending");
    if (filtered.length === 0) {
      alert("No available or paid records to export.");
      return;
    }
    const sorted = [...filtered].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    let balance = 0;
    const rows = sorted.map((c) => {
      const amount = Number(c.amount) / 100;
      let credit = 0, debit = 0, description = "";
      if (c.status === "available") {
        credit = amount;
        balance += amount;
        description = c.type === "bonus" ? "Monthly Bonus" : `${c.type} earning`;
      }
      if (c.status === "paid") {
        debit = amount;
        balance -= amount;
        description = "Payout";
      }
      return {
        Date: new Date(c.created_at).toLocaleDateString(),
        Description: description,
        Credit: credit ? credit.toFixed(2) : "",
        Debit: debit ? debit.toFixed(2) : "",
        Balance: balance.toFixed(2),
      };
    });

    const csvContent = [Object.keys(rows[0]).join(","), ...rows.map((r) => Object.values(r).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "statement.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!checked) return null;

  if (closedOut) {
    return (
      <div className="pd-shell">
        <div className="pd-content">
          <div className="pd-section" style={{ textAlign: "center" }}>
            <h2 className="pd-section-heading">Account Closed</h2>
            <p>Your partner account has reached the end of its 14-day closure window. The closure is final and your personal data will be permanently erased within 30 days. We keep only commission and payout records, referral records, and your name and referral code, as required for accounting and reporting.</p>
            <p>Contact support@spotlightdirectories.com if you believe this is a mistake.</p>
          </div>
        </div>
      </div>
    );
  }

  if (!partner) return null;

  return (
    <div className="pd-shell">
      <div className="pd-header-bar">
        <div className="pd-header-left">
          <button className="pd-mobile-menu-btn" onClick={() => setMobileSidebarOpen(true)} aria-label="Open menu">
            <i className="fa-solid fa-bars"></i>
          </button>
          <img src="/images/spotlightlogo-512.png" className="pd-logo" alt="Spotlight" />
          <span className="pd-title">Partner Dashboard</span>
        </div>
        <div className="pd-header-right">
          <NotificationBell
            client={partnerSupabase}
            onNavigate={(item) => {
              const tab = PARTNER_TARGET_TAB[item.target || ""];
              if (tab) { setActiveTab(tab as TabKey); return true; }
              return false;
            }}
          />
          <div className="pd-profile" ref={profileRef}>
            <button
              type="button"
              className="pd-avatar-btn"
              aria-label="Partner account menu"
              aria-expanded={profileOpen}
              onClick={() => setProfileOpen((o) => !o)}
            >
              {ownPhotoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ownPhotoUrl} alt="Your profile" />
              ) : (
                ((partner.name || partner.email || "P").trim().charAt(0) || "P").toUpperCase()
              )}
            </button>
            {profileOpen && (
              <div className="pd-profile-panel">
                <div className="pd-profile-name">{partner.name || partner.email}</div>
                <button
                  type="button"
                  className="pd-profile-item"
                  onClick={() => { setActiveTab("overview"); setProfileOpen(false); }}
                >
                  <i className="fa-solid fa-gauge"></i> Partner Dashboard
                </button>
                <button type="button" className="pd-profile-item pd-profile-logout" onClick={handleLogout}>
                  <i className="fa-solid fa-right-from-bracket"></i> Log out
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {partner.scheduled_deletion_at && (
        <div className="pd-closing-notice" style={{ margin: "16px 24px 0" }}>
          <p style={{ margin: 0 }}>Your account is scheduled for closure in {daysRemaining} day(s). Restore it before then to keep it. After that the closure is final, and your personal data is permanently erased within 30 days.</p>
          <button className="pd-restore-btn" onClick={handleRestore}>Restore Account</button>
        </div>
      )}

      {loadError && (
        <div className="pd-closing-notice" style={{ margin: "16px 24px 0" }}>
          <p style={{ margin: 0 }}>Some data couldn&apos;t be loaded: {loadError}</p>
        </div>
      )}

      {!partner.tin_submitted_at && <TaxIdBanner onSaved={load} />}

      {progress?.role_status === "eligible" && (
        <div className="pd-closing-notice" style={{ margin: "16px 24px 0" }}>
          <p style={{ margin: "0 0 8px" }}>
            <strong>Congratulations — you have reached 50 yearly-plan vendors!</strong> You are next in line to become
            the Zonal Partner for {progress.zone_name || "your zone"}. Spotlight will contact you to confirm that you are
            ready, able and willing to take up the role. If you would rather not, you can decline below.
          </p>
          <button className="pd-restore-btn" onClick={handleDeclineZonal}>Decline the role</button>
        </div>
      )}

      <div className="pd-body">
        <aside className={`pd-sidebar${mobileSidebarOpen ? " active" : ""}`}>
          {visibleTabs.map((t) => (
            <button
              key={t.key}
              className={`pd-nav-item${activeTab === t.key ? " active" : ""}`}
              onClick={() => { setActiveTab(t.key); setMobileSidebarOpen(false); }}
            >
              <i className={t.icon}></i>
              {t.label}
            </button>
          ))}
        </aside>

        {mobileSidebarOpen && (
          <div className="pd-mobile-overlay active" onClick={() => setMobileSidebarOpen(false)}></div>
        )}

        <main className="pd-content">
          {activeTab === "overview" && (
            <OverviewTab
              referralCode={partner.referral_code}
              pending={derived.pending}
              available={derived.available}
              paid={derived.paid}
              total={derived.total}
              paidVendorCount={derived.paidVendorCount}
              yearlyActive={progress?.yearly_active ?? 0}
              yearlyTarget={progress?.target ?? 50}
              zoneName={progress?.zone_name ?? null}
              rewardsStatus={rewardsStatus}
              monthlyQualified={derived.monthlyQualified}
              bonusProgress={derived.bonusProgress}
              monthlyBonusEarned={derived.monthlyBonusEarned}
            />
          )}

          {activeTab === "earnings" && (
            <EarningsTab
              vendorTotal={derived.vendorTotal}
              zonalTotal={derived.zonalTotal}
              bonusTotal={derived.bonusTotal}
              commissions={commissions}
              search={search}
              setSearch={setSearch}
              typeFilter={typeFilter}
              setTypeFilter={setTypeFilter}
              statusFilter={statusFilter}
              setStatusFilter={setStatusFilter}
              expanded={expanded}
              setExpanded={setExpanded}
              onDownloadCSV={downloadCSV}
            />
          )}

          {activeTab === "board" && <BoardTab rows={board} rewardsStatus={rewardsStatus} />}

          {activeTab === "zone" && isZonalActive && (
            <ZoneTab
              zoneName={progress?.zone_name ?? null}
              partners={zonePartners}
              vendors={zoneVendors}
              onResign={handleResignZonal}
            />
          )}

          {activeTab === "account" && (
            <AccountTab partner={partner} accountStatus={accountStatus} onClose={handleClose} />
          )}
        </main>
      </div>
    </div>
  );
}
