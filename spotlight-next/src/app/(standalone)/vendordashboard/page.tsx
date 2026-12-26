"use client";

// ===============================================================
// src/app/(standalone)/vendordashboard/page.tsx
//
// Vendor Dashboard — MODULE 1: shell + navigation tabs + Overview
// + email verification.
//
// Faithful port of production vendordashboard.html + vendordashboard.js.
// Later modules fill in: Profile editing, Products, Services,
// Subscription/billing, Verification, Settings. Those sections are
// present here as stubs so tab switching works end to end.
// ===============================================================

import { useState, useEffect, useCallback, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useIsMobile } from "@/lib/useIsMobile";
import LaunchOfferCompact from "@/components/LaunchOfferCompact";
import ReferralCard from "./ReferralCard";
import { ONBOARDING_VIDEOS } from "@/lib/onboardingVideos";
import dynamic from "next/dynamic";
import NotificationBell, { VENDOR_TARGET_TAB } from "@/components/NotificationBell";
// Speed: each tab is its own small download, fetched only when the vendor
// first opens it (and then kept, so nothing is lost when switching tabs).
// Before, all eight tabs -- thousands of lines and ~25 database calls --
// loaded the moment the dashboard opened, which is painful on slow data.
const ProfileTab = dynamic(() => import("./ProfileTab"));
const ProductsTab = dynamic(() => import("./ProductsTab"));
const ServicesTab = dynamic(() => import("./ServicesTab"));
const PortfolioTab = dynamic(() => import("./PortfolioTab"));
const SubscriptionTab = dynamic(() => import("./SubscriptionTab"));
const VerificationTab = dynamic(() => import("./VerificationTab"));
const VisitRequestsTab = dynamic(() => import("./VisitRequestsTab"));
const SettingsTab = dynamic(() => import("./SettingsTab"));

export type Vendor = {
  id: string;
  name: string | null;
  email: string | null;
  spot_id: string | null;
  slug: string | null;
  plan_tier: string | null;
  billing_cycle: string | null;
  business_type: string | null;
  logo_url: string | null;
  email_verified: boolean | null;
  category: string | null;
  subcategory: string | null;
  address: string | null;
  description: string | null;
  whatsapp: string | null;
  telephone: string | null;
  latitude: number | null;
  longitude: number | null;
  trial_started_at: string | null;
  category_id: string | null;
  subcategory_id: string | null;
  state: string | null;
  lga: string | null;
  open_time: string | null;
  close_time: string | null;
  business_days: string | null;
  subscription_status: string | null;
  expires_at: string | null;
  verification_status: string | null;
  account_status: string | null;
  scheduled_deletion_at: string | null;
  email_notifications_enabled: boolean | null;
  lead_alerts_enabled: boolean | null;
  [key: string]: unknown;
};

type TabKey =
  | "overview"
  | "profile"
  | "products"
  | "services"
  | "portfolio"
  | "subscription"
  | "verification"
  | "visitRequests"
  | "settings";

const TAB_TITLES: Record<TabKey, string> = {
  overview: "Overview",
  profile: "Profile",
  products: "Products",
  services: "Services",
  portfolio: "Portfolio",
  subscription: "Subscription",
  verification: "Verification",
  visitRequests: "Visit & Quote Requests",
  settings: "Settings",
};

// 2026-08 addition, per Cyril: the "New Visit Request" email links here
// with ?tab=visitRequests so the vendor lands directly on that tab
// instead of the generic Overview. useSearchParams() requires a
// Suspense boundary in Next.js, hence the wrapper.
export default function VendorDashboardPage() {
  return (
    <Suspense fallback={null}>
      <VendorDashboardInner />
    </Suspense>
  );
}

function VendorDashboardInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isMobile = useIsMobile();
  const dashboardVideoUrl = isMobile ? ONBOARDING_VIDEOS.dashboardWalkthrough.mobile : ONBOARDING_VIDEOS.dashboardWalkthrough.desktop;

  const [vendor, setVendor] = useState<Vendor | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  // Tabs the vendor has opened so far. A tab (and its data loading) only
  // starts the first time it is opened, then stays mounted.
  const [visitedTabs, setVisitedTabs] = useState<Set<TabKey>>(new Set(["overview"]));
  useEffect(() => {
    setVisitedTabs((prev) => (prev.has(activeTab) ? prev : new Set(prev).add(activeTab)));
  }, [activeTab]);
  const seen = (tab: TabKey) => visitedTabs.has(tab) || activeTab === tab;
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Overview-derived state
  const [mediaCount, setMediaCount] = useState(0);
  const [socialCount, setSocialCount] = useState(0);
  const [categorizedListingCount, setCategorizedListingCount] = useState(0);

  // Email verification button state
  const [verifyState, setVerifyState] = useState<"idle" | "sending" | "sent" | "retry">("idle");

  // Trial countdown
  const [trialText, setTrialText] = useState<{ days: string; time: string; ended: boolean } | null>(null);

  // Visit Requests unread count (2026-08) — mirrors an inbox unread
  // badge: counts requests this vendor hasn't opened the tab to see
  // yet (vendor_viewed_at IS NULL). Cleared by VisitRequestsTab the
  // moment the tab becomes active, via the onViewed callback below.
  const [unreadVisits, setUnreadVisits] = useState(0);
  // Red numbers for tabs that still need the vendor (2026-12-26): rejected
  // listings/uploads, unfinished setup, plan ending soon. Worked out in the
  // database (vendor_attention_counts). Visit & Quote Requests keeps its own
  // existing number (unreadVisits above).
  const [attn, setAttn] = useState<Record<string, number>>({});

  // Dashboard walkthrough banner — dismissible, persisted via localStorage
  const [videoBannerDismissed, setVideoBannerDismissed] = useState(true);

  useEffect(() => {
    setVideoBannerDismissed(
      typeof window !== "undefined" &&
      localStorage.getItem("spotlightDashboardVideoBannerDismissed") === "true"
    );
  }, []);

  function dismissVideoBanner() {
    setVideoBannerDismissed(true);
    localStorage.setItem("spotlightDashboardVideoBannerDismissed", "true");
  }

  // ---------------------------------------------------------------
  // AUTH GUARD + FETCH VENDOR
  // ---------------------------------------------------------------
  useEffect(() => {
    async function load() {
      // getSession reads the saved login on the device (no network wait);
      // getUser asked the server every time -- one extra slow round trip.
      // The database still checks the login on every request.
      const { data: { session }, error: authError } = await supabase.auth.getSession();
      const user = session?.user || null;

      // Preserve where the vendor was actually headed (e.g. a
      // ?tab=visitRequests link from the visit-request email) through
      // the login detour, instead of dumping them on a generic
      // Overview tab with no idea why they were sent there.
      const loginRedirect = () => {
        const tab = searchParams.get("tab");
        const next = tab ? `/vendordashboard?tab=${encodeURIComponent(tab)}` : "/vendordashboard";
        router.replace(`/login?next=${encodeURIComponent(next)}`);
      };

      if (authError || !user) {
        loginRedirect();
        return;
      }

      const { data: v, error: vendorError } = await supabase
        .from("vendors")
        .select("*")
        .eq("auth_user_id", user.id)
        .maybeSingle();

      if (vendorError || !v) {
        loginRedirect();
        return;
      }

      if (!v.business_type) {
        router.replace("/business-type");
        return;
      }

      setVendor(v as Vendor);

      // Deep-link support: ?tab=visitRequests (etc.) from the
      // visit-request email opens straight to that tab instead of the
      // default Overview.
      const requestedTab = searchParams.get("tab");
      if (requestedTab && requestedTab in TAB_TITLES) {
        setActiveTab(requestedTab as TabKey);
      }

      // Show the dashboard NOW; the four checklist counts below arrive a
      // moment later instead of holding up the whole page.
      setLoading(false);

      // Media + social counts for the profile checklist. Category/subcategory
      // now lives on individual products/services (not on the vendor row
      // itself), so the checklist counts listings that have been given a
      // category instead of checking vendor.category/vendor.subcategory.
      const [{ count: mCount }, { count: sCount }, { count: pCatCount }, { count: sCatCount }] = await Promise.all([
        supabase.from("vendor_media").select("*", { count: "exact", head: true }).eq("vendor_id", v.id),
        supabase.from("vendor_social_links").select("*", { count: "exact", head: true }).eq("vendor_id", v.id),
        supabase.from("vendor_products").select("*", { count: "exact", head: true }).eq("vendor_id", v.id).not("category_id", "is", null),
        supabase.from("vendor_services").select("*", { count: "exact", head: true }).eq("vendor_id", v.id).not("category_id", "is", null),
      ]);

      setMediaCount(mCount || 0);
      setSocialCount(sCount || 0);
      setCategorizedListingCount((pCatCount || 0) + (sCatCount || 0));
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  // ---------------------------------------------------------------
  // VISIT REQUESTS — unread count for the sidebar badge
  // ---------------------------------------------------------------
  useEffect(() => {
    if (!vendor?.id) return;
    let cancelled = false;
    (async () => {
      const { count } = await supabase
        .from("visit_requests")
        .select("id", { count: "exact", head: true })
        .eq("vendor_id", vendor.id)
        .is("vendor_viewed_at", null);
      const { count: quoteCount } = await supabase
        .from("quote_requests")
        .select("id", { count: "exact", head: true })
        .eq("vendor_id", vendor.id)
        .is("vendor_viewed_at", null);
      if (!cancelled) setUnreadVisits((count || 0) + (quoteCount || 0));
    })();
    return () => { cancelled = true; };
  }, [vendor?.id]);

  // Refresh the red numbers when the dashboard opens, whenever the vendor
  // switches tab (so a number drops after they fix something), and every minute.
  useEffect(() => {
    if (!vendor?.id) return;
    let cancelled = false;
    async function loadAttn() {
      const { data, error } = await supabase.rpc("vendor_attention_counts");
      if (cancelled || error || !data) return;
      const next: Record<string, number> = {};
      Object.entries(data as Record<string, unknown>).forEach(([k, v]) => { next[k] = Number(v) || 0; });
      setAttn(next);
    }
    loadAttn();
    const t = window.setInterval(loadAttn, 60000);
    return () => { cancelled = true; window.clearInterval(t); };
  }, [vendor?.id, activeTab]);

  // ---------------------------------------------------------------
  // TRIAL COUNTDOWN (free plan only, 90 days from trial_started_at)
  // ---------------------------------------------------------------
  useEffect(() => {
    if (!vendor) return;
    if (vendor.plan_tier !== "free" || !vendor.trial_started_at) return;

    const start = new Date(vendor.trial_started_at);
    const expiry = new Date(start);
    expiry.setDate(expiry.getDate() + 90);

    function tick() {
      const now = new Date();
      const diff = expiry.getTime() - now.getTime();

      if (diff <= 0) {
        setTrialText({
          days: "Your trial has ended",
          time: "Upgrade to keep your extra products, services and gallery photos.",
          ended: true,
        });
        return false;
      }

      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
      const mins = Math.floor((diff / (1000 * 60)) % 60);
      const secs = Math.floor((diff / 1000) % 60);

      setTrialText({
        days: `${days} Days Left`,
        time: `${hours}h ${mins}m ${secs}s remaining`,
        ended: false,
      });
      return true;
    }

    tick();
    const interval = setInterval(() => {
      const stillRunning = tick();
      if (!stillRunning) clearInterval(interval);
    }, 1000);

    return () => clearInterval(interval);
  }, [vendor]);

  // ---------------------------------------------------------------
  // CLOSE DROPDOWN ON OUTSIDE CLICK
  // ---------------------------------------------------------------
  useEffect(() => {
    if (!dropdownOpen) return;
    const close = () => setDropdownOpen(false);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [dropdownOpen]);

  // ---------------------------------------------------------------
  // EMAIL VERIFICATION
  // ---------------------------------------------------------------
  const handleVerifyEmail = useCallback(async () => {
    if (!vendor) return;
    setVerifyState("sending");
    try {
      const { error } = await supabase.functions.invoke("swift-task", {
        body: { vendorId: vendor.id, email: vendor.email },
      });
      if (error) {
        setVerifyState("retry");
        return;
      }
      setVerifyState("sent");
    } catch {
      setVerifyState("retry");
    }
  }, [vendor]);

  // ---------------------------------------------------------------
  // LOGOUT
  // ---------------------------------------------------------------
  async function handleLogout() {
    await supabase.auth.signOut();
    router.replace("/login");
  }

  // ---------------------------------------------------------------
  // TAB SWITCH
  // ---------------------------------------------------------------
  function switchTab(tab: TabKey) {
    setActiveTab(tab);
    if (typeof window !== "undefined" && window.innerWidth <= 900) setMobileSidebarOpen(false);
  }

  if (loading || !vendor) {
    return (
      <div className="vd-dashboard-root" style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh" }}>
        <p style={{ color: "#64748b" }}>Loading dashboard...</p>
      </div>
    );
  }

  // ---------------------------------------------------------------
  // DERIVED OVERVIEW VALUES
  // ---------------------------------------------------------------
  const businessType = vendor.business_type;
  const showProducts = businessType === "product" || businessType === "hybrid";
  const showServices = businessType === "service" || businessType === "hybrid";
  // Same audience as Services (Cyril: "only for Service businesses or
  // hybrid") — kept as its own variable rather than reusing
  // showServices directly, since the two happen to match today but
  // represent different concepts (what you sell vs. your work history).
  const showPortfolio = businessType === "service" || businessType === "hybrid";

  const emailVerified = vendor.email_verified === true;

  const hasBasic = !!(vendor.name && vendor.email);
  const hasDetails = !!(vendor.address && vendor.description);
  const hasCategory = categorizedListingCount > 0;
  const hasContact = !!(vendor.whatsapp && vendor.telephone);
  const hasLocation = !!(vendor.latitude && vendor.longitude);
  const hasMedia = mediaCount > 0;
  const hasSocial = socialCount > 0;
  // Free plan has no links (2026-11), so the social-link step only applies to paid plans.
  const socialApplies = vendor.plan_tier !== "free";

  let score = 0;
  const total = socialApplies ? 8 : 7;
  if (hasBasic) score++;
  if (hasDetails) score++;
  if (hasCategory) score++;
  if (hasContact) score++;
  if (hasLocation) score++;
  if (emailVerified) score++;
  if (hasMedia) score++;
  if (socialApplies && hasSocial) score++;

  const percent = Math.round((score / total) * 100);
  const complete = percent === 100;

  // Where each missing item is fixed (2026-12-26). The red numbers in the
  // side menu and on the bell count each missing item once, on the tab where
  // the vendor actually fixes it; tapping a missing line goes to that place.
  const categoryTab: TabKey | null = showProducts ? "products" : showServices ? "services" : null;
  function goFix(where: "profile" | "category" | "email" | "media") {
    if (where === "profile") { switchTab("profile"); return; }
    if (where === "category") { if (categoryTab) switchTab(categoryTab); return; }
    if (where === "email") {
      switchTab("overview");
      window.setTimeout(() => document.getElementById("vdVerifyEmailRow")?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
      return;
    }
    if (vendor && vendor.slug) window.location.href = `/vendor/${vendor.slug}`;
  }
  const checklistItems: { label: string; ok: boolean; fix: "profile" | "category" | "email" | "media" }[] = [
    { label: "Business name & email", ok: hasBasic, fix: "profile" },
    { label: "Address & description", ok: hasDetails, fix: "profile" },
    { label: "At least 1 categorized product or service", ok: hasCategory, fix: "category" },
    { label: "WhatsApp & telephone", ok: hasContact, fix: "profile" },
    { label: "Business location (map)", ok: hasLocation, fix: "profile" },
    { label: "Email verified", ok: emailVerified, fix: "email" },
    { label: "Add at least 1 media", ok: hasMedia, fix: "media" },
    ...(socialApplies ? [{ label: "Add at least 1 social link", ok: hasSocial, fix: "media" as const }] : []),
  ];
  const missingOn = (where: "profile" | "category" | "email" | "media") =>
    checklistItems.filter((c) => !c.ok && c.fix === where).length;
  const numOverview = missingOn("email");
  const numMedia = missingOn("media");
  const numProfile = (attn.profile || 0) + missingOn("profile");
  const numProducts = (showProducts ? attn.products || 0 : 0) + (categoryTab === "products" ? missingOn("category") : 0);
  const numServices = (showServices ? attn.services || 0 : 0) + (categoryTab === "services" ? missingOn("category") : 0);
  const numPortfolio = showPortfolio ? attn.portfolio || 0 : 0;
  const numSubscription = attn.subscription || 0;
  const numTotal = unreadVisits + numOverview + numMedia + numProfile + numProducts + numServices + numPortfolio + numSubscription;

  const fallbackLetter = vendor.name ? vendor.name.charAt(0) : "S";

  const verifyLabel =
    verifyState === "sending" ? "Sending..." :
    verifyState === "sent" ? "Email Sent" :
    verifyState === "retry" ? "Try Again" :
    "Verify Email";

  // ?context=upgrade tells the getlisted page to fetch this vendor's
  // current plan and show upgrade/downgrade awareness on each card
  // instead of the plain anonymous pricing page — see getlisted's
  // page.tsx module comment for the full reasoning.
  const upgrade = () => { window.location.href = "/getlisted?context=upgrade"; };

  const planKey = String(vendor?.plan_tier || "").toLowerCase();
  const isPaidPlan = ["standard", "enterprise", "elite"].includes(planKey) && !!vendor?.expires_at;
  const daysLeftPlan = isPaidPlan ? Math.ceil((new Date(String(vendor?.expires_at)).getTime() - Date.now()) / 86400000) : null;
  const canRenewNow = isPaidPlan && daysLeftPlan !== null && daysLeftPlan <= 90;
  const renewUrgent = canRenewNow && daysLeftPlan !== null && daysLeftPlan <= 30;
  const planDisplayName = planKey === "free" ? "On the Map" : (vendor?.plan_tier || "—");
  const validUntilText = isPaidPlan
    ? `Valid until ${new Date(String(vendor?.expires_at)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` +
      (daysLeftPlan !== null && daysLeftPlan <= 90 ? (daysLeftPlan > 0 ? ` (${daysLeftPlan} day${daysLeftPlan === 1 ? "" : "s"} left)` : " (expired)") : "")
    : "";

  const sec = (tab: TabKey) => `vd-section${activeTab === tab ? " active" : ""}`;

  return (
    <div className="vd-dashboard-root">

      {/* SIDEBAR */}
      <aside className={`vd-sidebar${mobileSidebarOpen ? " active" : ""}`}>
        <div className="vd-sidebar-inner">
          <a href="/" className="vd-logo-link">
            <div className="vd-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/spotlightlogo-512.png" alt="Spotlight" className="vd-logo-icon" />
              <span className="vd-logo-text">Spotlight</span>
            </div>
          </a>

          <div className="vd-nav-wrapper">
            <nav className="vd-nav">
              <button className={`vd-nav-item${activeTab === "overview" ? " active" : ""}`} onClick={() => switchTab("overview")}>
                <i className="fa-regular fa-square"></i><span>Overview</span>
                {numOverview > 0 && <span className="vd-nav-badge">{numOverview}</span>}
              </button>
              <button className={`vd-nav-item${activeTab === "profile" ? " active" : ""}`} onClick={() => switchTab("profile")}>
                <i className="fa-regular fa-user"></i><span>Profile</span>
                {numProfile > 0 && <span className="vd-nav-badge">{numProfile}</span>}
              </button>
              {showProducts && (
                <button className={`vd-nav-item${activeTab === "products" ? " active" : ""}`} onClick={() => switchTab("products")}>
                  <i className="fa-solid fa-box"></i><span>Products</span>
                  {numProducts > 0 && <span className="vd-nav-badge">{numProducts}</span>}
                </button>
              )}
              {showServices && (
                <button className={`vd-nav-item${activeTab === "services" ? " active" : ""}`} onClick={() => switchTab("services")}>
                  <i className="fa-solid fa-briefcase"></i><span>Services</span>
                  {numServices > 0 && <span className="vd-nav-badge">{numServices}</span>}
                </button>
              )}
              {showPortfolio && (
                <button className={`vd-nav-item${activeTab === "portfolio" ? " active" : ""}`} onClick={() => switchTab("portfolio")}>
                  <i className="fa-solid fa-layer-group"></i><span>Portfolio</span>
                  {numPortfolio > 0 && <span className="vd-nav-badge">{numPortfolio}</span>}
                </button>
              )}
              <button
                id="mediaSidebarLink"
                className="vd-nav-item"
                onClick={() => { if (vendor.slug) window.location.href = `/vendor/${vendor.slug}`; }}
              >
                <i className="fa-regular fa-image"></i><span>Media</span>
                {numMedia > 0 && <span className="vd-nav-badge">{numMedia}</span>}
              </button>
              <button className={`vd-nav-item${activeTab === "subscription" ? " active" : ""}`} onClick={() => switchTab("subscription")}>
                <i className="fa-regular fa-credit-card"></i><span>Subscription</span>
                {numSubscription > 0 && <span className="vd-nav-badge">{numSubscription}</span>}
              </button>
              <button className={`vd-nav-item${activeTab === "verification" ? " active" : ""}`} onClick={() => switchTab("verification")}>
                <i className="fa-regular fa-circle-check"></i><span>Verification</span>
              </button>
              <button className={`vd-nav-item${activeTab === "visitRequests" ? " active" : ""}`} onClick={() => switchTab("visitRequests")}>
                <i className="fa-solid fa-shield-heart"></i><span>Visit &amp; Quote Requests</span>
                {unreadVisits > 0 && <span className="vd-nav-badge">{unreadVisits}</span>}
              </button>
              <button className="vd-nav-item" onClick={() => { window.location.href = "/insight"; }}>
                <i className="fa-solid fa-chart-line"></i><span>Business Insights</span>
              </button>
              <button className={`vd-nav-item${activeTab === "settings" ? " active" : ""}`} onClick={() => switchTab("settings")}>
                <i className="fa-solid fa-gear"></i><span>Settings</span>
              </button>
            </nav>
          </div>

          <div className="vd-plan-card">
            <p className="vd-plan-label">Current Plan</p>
            <p id="vdSidebarPlan">{planDisplayName}</p>
            {validUntilText && (
              <p style={{ fontSize: "0.75rem", margin: "2px 0 8px", color: renewUrgent ? "#d97706" : "inherit", opacity: renewUrgent ? 1 : 0.8 }}>{validUntilText}</p>
            )}
            <button className={`vd-upgrade-btn${renewUrgent ? "" : " vd-btn-calm"}`} style={renewUrgent ? { background: "#f59e0b", color: "#111", borderColor: "#f59e0b" } : undefined} onClick={upgrade}>{canRenewNow ? "Renew My Plan" : isPaidPlan ? "Change Plan" : "Upgrade"}</button>
          </div>
        </div>
      </aside>

      {/* MOBILE TOPBAR */}
      <header className="vd-mobile-topbar">
        <a href="/" className="vd-mobile-brand vd-logo-link">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/spotlightlogo-512.png" alt="Spotlight" className="vd-mobile-logo" />
          <span className="vd-mobile-brand-text">Spotlight</span>
        </a>
        <button className="vd-mobile-menu-btn" onClick={() => setMobileSidebarOpen(true)} aria-label="Open Menu">
          <i className="fa-solid fa-bars"></i>
        </button>
      </header>

      {mobileSidebarOpen && (
        <div className="vd-mobile-overlay" onClick={() => setMobileSidebarOpen(false)}></div>
      )}

      {/* MAIN */}
      <main className="vd-main">

        {/* HEADER */}
        <header className="vd-header">
          <h1 id="vdPageTitle">{TAB_TITLES[activeTab]}</h1>

          <div className="vd-header-right">
            <div className="vd-user-info">
              <span>{vendor.name || "—"}</span>
              <small>{vendor.spot_id || "—"}</small>
            </div>

            <NotificationBell
              persistentCount={numTotal}
              onNavigate={(item) => {
                const tab = VENDOR_TARGET_TAB[item.target || ""];
                if (tab && tab in TAB_TITLES) { switchTab(tab as TabKey); return true; }
                return false;
              }}
            />

            <div className="vd-profile-menu">
              <button
                className="vd-profile-btn"
                onClick={(e) => { e.stopPropagation(); setDropdownOpen(v => !v); }}
              >
                {vendor.logo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="vd-profile-avatar" src={vendor.logo_url} alt="Profile Logo" />
                ) : (
                  <span className="vd-profile-fallback">{fallbackLetter}</span>
                )}
              </button>

              <div className={`vd-dropdown${dropdownOpen ? "" : " hidden"}`} onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="vd-dropdown-item"
                  onClick={() => { setDropdownOpen(false); switchTab("settings"); }}
                >
                  Settings
                </button>
                <button
                  type="button"
                  className="vd-dropdown-item"
                  onClick={() => { setDropdownOpen(false); window.location.href = "/insight"; }}
                >
                  Business Insights
                </button>
                <button
                  type="button"
                  className="vd-dropdown-item"
                  onClick={() => { setDropdownOpen(false); window.open("/FAQ", "_blank", "noopener"); }}
                >
                  Help
                </button>
                <button
                  type="button"
                  className="vd-dropdown-item"
                  onClick={() => { setDropdownOpen(false); window.location.href = "/contact-us"; }}
                >
                  Support
                </button>
                <button type="button" className="vd-dropdown-item danger" onClick={handleLogout}>Log Out</button>
              </div>
            </div>
          </div>
        </header>

        {/* ============ OVERVIEW ============ */}
        <section className={sec("overview")}>

          {!videoBannerDismissed && (
            <div className="vd-video-banner">
              <div className="vd-video-banner-icon"><i className="fa-solid fa-circle-play"></i></div>
              <div className="vd-video-banner-text">
                <strong>New here? Watch the full dashboard walkthrough</strong>
                <span>See how to add products, get verified, and grow your listing.</span>
              </div>
              <a href={dashboardVideoUrl} target="_blank" rel="noopener noreferrer" className="vd-video-banner-btn">Watch Now</a>
              <button className="vd-video-banner-close" type="button" aria-label="Dismiss" onClick={dismissVideoBanner}>
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
          )}

          <div className="vd-overview-layout">

            {/* LEFT: STATUS */}
            <div className="vd-status-card vd-card">
              <div className="vd-status-top">
                <div
                  className="vd-status-icon"
                  style={complete
                    ? { background: "#dcfce7", color: "#166534" }
                    : { background: "#fef3c7", color: "#92400e" }}
                >✔</div>
                <div className="vd-status-main">
                  <p className="vd-card-label">Profile Status</p>
                  <h3>{complete ? "Fully Onboarded & Optimized" : "Partially Onboarded & Less Optimized"}</h3>
                  <p className="vd-status-subtext">Your business listing is {percent}% complete.</p>
                </div>
              </div>

              <ul className="vd-checklist">
                {checklistItems.map((item, i) => (
                  <li
                    key={i}
                    className={item.ok ? "vd-check-ok" : "vd-check-missing"}
                    {...(item.ok ? {} : {
                      role: "button",
                      tabIndex: 0,
                      style: { cursor: "pointer" },
                      onClick: () => goFix(item.fix),
                      onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter") goFix(item.fix); },
                    })}
                  >
                    <span>{item.ok ? "✔" : "✖"}</span>
                    <span>{item.label}</span>
                  </li>
                ))}
              </ul>

              <div className="vd-progress-bar">
                <div
                  className="vd-progress-fill"
                  style={{ width: `${percent}%`, background: complete ? "#22c55e" : "#facc15" }}
                ></div>
              </div>
            </div>

            {/* RIGHT SIDE */}
            <div className="vd-overview-right">
              <LaunchOfferCompact onUpgrade={upgrade} />
              <ReferralCard />
              <div className="vd-top-cards">

                {/* PLAN */}
                <div className="vd-card vd-plan-box">
                  <div className="vd-plan-top">
                    <div className="vd-plan-icon"><i className="fa-solid fa-bolt"></i></div>
                    <div className="vd-plan-heading">
                      <p className="vd-card-label vd-plan-label-top">Current Plan</p>
                      <h3>{planDisplayName}</h3>
                    </div>
                  </div>

                  {validUntilText && (
                    <div style={{ marginTop: 12 }}>
                      <p style={{ fontWeight: 600, color: renewUrgent ? "#d97706" : "inherit", margin: "0 0 8px" }}>{validUntilText}</p>
                      {canRenewNow && (
                        <button className="vd-trial-upgrade-btn" style={renewUrgent ? { background: "#f59e0b", color: "#111", borderColor: "#f59e0b" } : undefined} onClick={upgrade}>Renew My Plan</button>
                      )}
                    </div>
                  )}

                  {vendor.plan_tier === "free" && vendor.trial_started_at && trialText && (
                    <div className={`vd-trial-box${trialText.ended ? " vd-trial-ended" : ""}`}>
                      <p className="vd-trial-label">Free Trial</p>
                      <p className="vd-trial-days">{trialText.days}</p>
                      <p className="vd-trial-time">{trialText.time}</p>
                      <button className="vd-trial-upgrade-btn" onClick={upgrade}>Upgrade Now</button>
                    </div>
                  )}
                </div>

                {/* UPGRADE CTA */}
                <div className="vd-card vd-cta-dark">
                  <h2 className="vd-cta-title">{canRenewNow ? "Renew" : "Upgrade"}</h2>
                  <p className="vd-cta-text">{canRenewNow ? "Renew now and keep every product, service and media item visible. Time left on your plan is added to your renewal." : "Unlock access to more media, video and social links."}</p>
                  <button className="vd-upgrade-btn vd-cta-btn" style={renewUrgent ? { background: "#f59e0b", color: "#111", borderColor: "#f59e0b" } : { background: "#facc15", color: "#111", borderColor: "#facc15" }} onClick={upgrade}>{canRenewNow ? "Renew My Plan" : isPaidPlan ? "Change Plan" : "Upgrade"}</button>
                </div>
              </div>

              {/* BUSINESS QUICK INFO */}
              <div className="vd-card">
                <div className="vd-card-header"><h3>Business Quick Info</h3></div>
                <div className="vd-card-grid">
                  <div>
                    <p className="vd-label">BUSINESS NAME</p>
                    <p>{vendor.name || ""}</p>
                    <p className="vd-label">SPOT ID</p>
                    <p>{vendor.spot_id || ""}</p>
                  </div>
                  <div>
                    <p className="vd-label">REGISTERED EMAIL</p>
                    <div className="vd-email-row" id="vdVerifyEmailRow">
                      <p>{vendor.email || ""}</p>
                      {emailVerified ? (
                        <span className="vd-email-verified">Verified</span>
                      ) : (
                        <button
                          className="vd-verify-email-btn"
                          onClick={handleVerifyEmail}
                          disabled={verifyState === "sending" || verifyState === "sent"}
                        >
                          {verifyLabel}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ============ PROFILE (module 2) ============ */}
        <section className={sec("profile")}>
          {seen("profile") && (
          <ProfileTab
            vendor={vendor}
            onVendorUpdate={(patch) => setVendor((prev) => (prev ? { ...prev, ...patch } : prev))}
          />
          )}
        </section>

        {/* ============ PRODUCTS ============ */}

        {showProducts && (
          <section className={sec("products")}>
          {seen("products") && (
            <ProductsTab vendor={vendor} />
          )}
          </section>
        )}

        {/* ============ SERVICES ============ */}

        {showServices && (
          <section className={sec("services")}>
          {seen("services") && (
            <ServicesTab vendor={vendor} />
          )}
          </section>
        )}

        {/* ============ PORTFOLIO ============ */}

        {showPortfolio && (
          <section className={sec("portfolio")}>
          {seen("portfolio") && (
            <PortfolioTab vendor={vendor} />
          )}
          </section>
        )}

        {/* ============ SUBSCRIPTION (module 3) ============ */}
        <section className={sec("subscription")}>
          {seen("subscription") && (
          <SubscriptionTab vendor={vendor} />
          )}
        </section>

        {/* ============ VERIFICATION (module 4) ============ */}
        <section className={sec("verification")}>
          {seen("verification") && (
          <VerificationTab vendor={vendor} />
          )}
        </section>

        {/* ============ VISIT REQUESTS (2026-08 safety feature) ============ */}
        <section className={sec("visitRequests")}>
          {seen("visitRequests") && (
          <VisitRequestsTab vendor={vendor} active={activeTab === "visitRequests"} onViewed={() => setUnreadVisits(0)} />
          )}
        </section>

        <section className={sec("settings")}>
          {seen("settings") && (
          <SettingsTab
            vendor={vendor}
            onVendorUpdate={(patch) => setVendor((prev) => (prev ? { ...prev, ...patch } : prev))}
          />
          )}
        </section>

      </main>
    </div>
  );
}
