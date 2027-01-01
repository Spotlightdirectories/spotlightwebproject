"use client";

// ===============================================================
// src/app/(standalone)/admin/page.tsx
//
// Admin Dashboard — MODULE 1: shell + role-based nav + logout.
//
// Restructured from production's admin-payments.html (one long page,
// all sections stacked and shown/hidden via a data-roles attribute)
// into a tabbed dashboard shell, per Cyril's explicit request
// (2026-07-31): "a proper dashboard shell with a side nav and
// separate tabs per section". Same 11 sections, same role gating,
// same underlying data model — just organized as tabs instead of
// one long scroll.
//
// Auth guard: reads admin_session from localStorage, exactly like
// production's admin-payments.js (set at /admin-login). Every
// section is present here as a stub — they get built out one at a
// time in follow-up work, same pattern used for the vendor dashboard.
// ===============================================================

import { Fragment, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { adminSupabase, getAdminSession, clearAdminSession, type AdminRole, type AdminSession } from "@/lib/adminSupabase";

import StaffTab from "./StaffTab";
import SecurityLogTab from "./SecurityLogTab";
import SendEmailTab from "./SendEmailTab";
import RemovalReviewTab from "./RemovalReviewTab";
import ReferralRewardsTab from "./ReferralRewardsTab";
import PaymentsTab from "./PaymentsTab";
import SponsorshipsTab from "./SponsorshipsTab";
import VerificationsTab from "./VerificationsTab";
import ListingsModerationTab from "./ListingsModerationTab";
import MediaReviewTab from "./MediaReviewTab";
import PartnerApprovalsTab from "./PartnerApprovalsTab";
import PartnerHistoryTab from "./PartnerHistoryTab";
import CommissionsTab from "./CommissionsTab";
import ZonalRolesTab from "./ZonalRolesTab";
import FreeVendorClaimsTab from "./FreeVendorClaimsTab";
import PaymentHistoryTab from "./PaymentHistoryTab";
import SponsorshipHistoryTab from "./SponsorshipHistoryTab";
import VerificationHistoryTab from "./VerificationHistoryTab";
import QuoteQuestionsTab from "./QuoteQuestionsTab";
import ContentReportsTab from "./ContentReportsTab";

type TabKey =
  | "staff"
  | "securityLog"
  | "removalReview"
  | "referralRewards"
  | "payments"
  | "sponsorships"
  | "verifications"
  | "listingsModeration"
  | "mediaReview"
  | "partnerApprovals"
  | "partnerHistory"
  | "commissions"
  | "zonalRoles"
  | "freeVendorClaims"
  | "paymentHistory"
  | "sponsorshipHistory"
  | "verificationHistory"
  | "quoteQuestions"
  | "contentReports"
  | "sendEmail";

type TabGroup = "Vendors" | "Payments" | "Partners" | "Communication" | "Staff & Security";

type TabDef = {
  key: TabKey;
  label: string;
  group: TabGroup;
  icon: string;
  roles: AdminRole[];
  Component: (props: { currentRole: AdminRole }) => React.ReactElement;
};

// Order + role gating ported 1:1 from admin-payments.html's
// data-roles attributes.
const TABS: TabDef[] = [
  // ---- Vendors ----
  { key: "verifications", label: "Verification Requests", group: "Vendors", icon: "fa-solid fa-certificate", roles: ["super_admin", "admin", "verification_admin"], Component: VerificationsTab },
  { key: "verificationHistory", label: "Verification History", group: "Vendors", icon: "fa-solid fa-clock-rotate-left", roles: ["super_admin", "admin", "verification_admin"], Component: VerificationHistoryTab },
  { key: "listingsModeration", label: "Wording Review", group: "Vendors", icon: "fa-solid fa-flag", roles: ["super_admin", "admin"], Component: ListingsModerationTab },
  { key: "mediaReview", label: "Media Review", group: "Vendors", icon: "fa-solid fa-photo-film", roles: ["super_admin", "admin"], Component: MediaReviewTab },
  { key: "contentReports", label: "Reported Content", group: "Vendors", icon: "fa-solid fa-triangle-exclamation", roles: ["super_admin", "admin"], Component: ContentReportsTab },
  { key: "removalReview", label: "Removal Review", group: "Vendors", icon: "fa-solid fa-user-slash", roles: ["super_admin", "admin"], Component: RemovalReviewTab },
  { key: "quoteQuestions", label: "Quote Questions", group: "Vendors", icon: "fa-solid fa-file-invoice-dollar", roles: ["super_admin", "admin"], Component: QuoteQuestionsTab },
  // ---- Payments ----
  { key: "payments", label: "Payment Approvals", group: "Payments", icon: "fa-solid fa-money-check-dollar", roles: ["super_admin", "admin", "finance_admin"], Component: PaymentsTab },
  { key: "paymentHistory", label: "Payment History", group: "Payments", icon: "fa-solid fa-clock-rotate-left", roles: ["super_admin", "admin", "finance_admin"], Component: PaymentHistoryTab },
  { key: "sponsorships", label: "Sponsorship Approvals", group: "Payments", icon: "fa-solid fa-bullhorn", roles: ["super_admin", "admin", "finance_admin"], Component: SponsorshipsTab },
  { key: "sponsorshipHistory", label: "Sponsorship History", group: "Payments", icon: "fa-solid fa-clock-rotate-left", roles: ["super_admin", "admin", "finance_admin"], Component: SponsorshipHistoryTab },
  { key: "freeVendorClaims", label: "Free-Vendor Claims", group: "Payments", icon: "fa-solid fa-store", roles: ["super_admin", "admin", "finance_admin"], Component: FreeVendorClaimsTab },
  // ---- Partners ----
  { key: "partnerApprovals", label: "Partner Applications", group: "Partners", icon: "fa-solid fa-handshake", roles: ["super_admin", "admin"], Component: PartnerApprovalsTab },
  { key: "partnerHistory", label: "Partner History", group: "Partners", icon: "fa-solid fa-clock-rotate-left", roles: ["super_admin", "admin"], Component: PartnerHistoryTab },
  { key: "zonalRoles", label: "Zonal Partners", group: "Partners", icon: "fa-solid fa-map-location-dot", roles: ["super_admin", "admin"], Component: ZonalRolesTab },
  { key: "commissions", label: "Commissions", group: "Partners", icon: "fa-solid fa-sack-dollar", roles: ["super_admin", "admin", "finance_admin"], Component: CommissionsTab },
  { key: "referralRewards", label: "Referral Rewards", group: "Partners", icon: "fa-solid fa-gift", roles: ["super_admin", "admin"], Component: ReferralRewardsTab },
  // ---- Communication ----
  { key: "sendEmail", label: "Send Email to Group", group: "Communication", icon: "fa-solid fa-paper-plane", roles: ["super_admin"], Component: SendEmailTab },
  // ---- Staff & Security ----
  { key: "staff", label: "Staff Management", group: "Staff & Security", icon: "fa-solid fa-shield-halved", roles: ["super_admin"], Component: StaffTab },
  { key: "securityLog", label: "Security Log", group: "Staff & Security", icon: "fa-solid fa-shield-halved", roles: ["super_admin"], Component: SecurityLogTab },
];

const ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  finance_admin: "Finance Admin",
  verification_admin: "Verification Admin",
};

export default function AdminDashboardPage() {
  const router = useRouter();

  const [session, setSession] = useState<AdminSession | null>(null);
  const [checked, setChecked] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  // Red-badge counts (2026-12-26): items waiting for an admin decision.
  const [counts, setCounts] = useState<Record<string, number>>({});
  // Which sidebar groups are open (click a group heading to open/close it).
  const [openGroups, setOpenGroups] = useState<string[]>([]);

  // ---------------------------------------------------------------
  // AUTH GUARD — same as production: no valid admin_session in
  // localStorage means straight back to /admin-login.
  // ---------------------------------------------------------------
  useEffect(() => {
    const s = getAdminSession();
    if (!s) {
      router.replace("/admin-login");
      return;
    }
    setSession(s);
    setChecked(true);
  }, [router]);

  const visibleTabs = useMemo(() => {
    if (!session) return [];
    return TABS.filter((t) => t.roles.includes(session.role));
  }, [session]);

  // Default to the first section this role is actually allowed to see.
  useEffect(() => {
    if (visibleTabs.length > 0 && !activeTab) {
      setActiveTab(visibleTabs[0].key);
    }
  }, [visibleTabs, activeTab]);

  // The group holding the current page is always opened, so you never
  // land on a page whose group is folded away (also when the bell jumps you).
  useEffect(() => {
    if (!activeTab) return;
    const g = TABS.find((t) => t.key === activeTab)?.group;
    if (g) setOpenGroups((prev) => (prev.includes(g) ? prev : [...prev, g]));
  }, [activeTab]);

  // Counts of items waiting for an admin, per tab. One database function
  // (admin_attention_counts) answers for the signed-in role, so each admin
  // only sees numbers for tabs they can open. Refreshes every minute and
  // whenever the admin switches tab (so a badge drops after a decision).
  useEffect(() => {
    if (!session) return;
    let stop = false;
    async function loadCounts() {
      const { data, error } = await adminSupabase.rpc("admin_attention_counts");
      if (stop || error || !data) return;
      const next: Record<string, number> = {};
      Object.entries(data as Record<string, unknown>).forEach(([k, v]) => {
        next[k] = Number(v) || 0;
      });
      setCounts(next);
    }
    loadCounts();
    const t = window.setInterval(loadCounts, 60000);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, [session, activeTab]);

  async function handleLogout() {
    await adminSupabase.auth.signOut();
    clearAdminSession();
    router.replace("/admin-login");
  }

  if (!checked || !session) {
    return null;
  }

  const ActiveComponent = visibleTabs.find((t) => t.key === activeTab)?.Component;
  const groupNames = Array.from(new Set(visibleTabs.map((t) => t.group)));
  const toggleGroup = (g: string) =>
    setOpenGroups((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]));

  // Only tabs this role can open are counted, so the bell total always
  // equals the sum of the red numbers in the side menu.
  const badgeFor = (key: TabKey): number => counts[key] || 0;
  const totalWaiting = visibleTabs.reduce((sum, t) => sum + badgeFor(t.key), 0);
  const firstWaitingTab = visibleTabs.find((t) => badgeFor(t.key) > 0);
  const redBadge: React.CSSProperties = {
    background: "#dc2626",
    color: "#fff",
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 700,
    lineHeight: 1,
    padding: "3px 7px",
    minWidth: 18,
    textAlign: "center",
  };

  return (
    <div className="adm-shell" style={{ flexDirection: "column" }}>
      {/* HEADER */}
      <div className="adm-header-bar">
        <div className="adm-header-left">
          <img src="/images/spotlightlogo-512.png" className="adm-logo" alt="Spotlight" />
          <span className="adm-title">Admin Dashboard</span>
        </div>
        <div className="adm-header-right">
          {(
            <button
              type="button"
              aria-label={`${totalWaiting} item(s) waiting for review`}
              title={totalWaiting > 0 ? `${totalWaiting} item(s) waiting for your review` : "Nothing waiting for review"}
              onClick={() => {
                if (firstWaitingTab) setActiveTab(firstWaitingTab.key);
              }}
              style={{
                position: "relative",
                background: "transparent",
                border: "none",
                color: "inherit",
                cursor: "pointer",
                fontSize: 18,
                padding: "4px 8px",
              }}
            >
              <i className="fa-solid fa-bell"></i>
              {totalWaiting > 0 && (
                <span style={{ ...redBadge, position: "absolute", top: -4, right: -2 }}>{totalWaiting}</span>
              )}
            </button>
          )}
          <span className={`adm-role-badge role-${session.role}`}>{ROLE_LABELS[session.role]}</span>
          <span className="adm-name-label">{session.email}</span>
          <button className="adm-logout-btn" onClick={handleLogout}>Logout</button>
          {/* Was in adm-header-left, ahead of the logo/title, so on
              mobile it sat awkwardly at the far left overlapping the
              brand — every other mobile menu on the site (public
              Navbar, vendor dashboard) puts the hamburger at the far
              right instead (Cyril, 2026-08). Moved to the end of
              adm-header-right to match. */}
          <button
            className="adm-mobile-menu-btn"
            onClick={() => setMobileSidebarOpen(true)}
            aria-label="Open menu"
          >
            <i className="fa-solid fa-bars"></i>
          </button>
        </div>
      </div>

      <div className="adm-body">
        {/* SIDEBAR */}
        <aside className={`adm-sidebar${mobileSidebarOpen ? " active" : ""}`}>
          {groupNames.map((g, gi) => {
            const groupTabs = visibleTabs.filter((t) => t.group === g);
            const open = openGroups.includes(g);
            const groupBadge = groupTabs.reduce((sum, t) => sum + badgeFor(t.key), 0);
            return (
              <Fragment key={g}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => toggleGroup(g)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    width: "100%",
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    textAlign: "left",
                    fontFamily: "inherit",
                    fontSize: "0.68rem",
                    fontWeight: 700,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                    color: "#8a8f98",
                    padding: gi === 0 ? "4px 16px 6px" : "14px 16px 6px",
                  }}
                >
                  <span>{g}</span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    {!open && groupBadge > 0 && <span style={redBadge}>{groupBadge}</span>}
                    <i className={`fa-solid fa-chevron-${open ? "up" : "down"}`} style={{ fontSize: "0.6rem" }}></i>
                  </span>
                </button>
                {open &&
                  groupTabs.map((tab) => (
                    <button
                      key={tab.key}
                      className={`adm-nav-item${activeTab === tab.key ? " active" : ""}`}
                      onClick={() => {
                        setActiveTab(tab.key);
                        setMobileSidebarOpen(false);
                      }}
                    >
                      <i className={tab.icon}></i>
                      {tab.label}
                      {badgeFor(tab.key) > 0 && <span style={{ ...redBadge, marginLeft: 8 }}>{badgeFor(tab.key)}</span>}
                    </button>
                  ))}
              </Fragment>
            );
          })}
        </aside>

        {mobileSidebarOpen && (
          <div
            className="adm-mobile-overlay active"
            onClick={() => setMobileSidebarOpen(false)}
          ></div>
        )}

        {/* CONTENT */}
        <main className="adm-content">
          {ActiveComponent && <ActiveComponent currentRole={session.role} />}
        </main>
      </div>
    </div>
  );
}
