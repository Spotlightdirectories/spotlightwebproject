"use client";

// ===============================================================
// PartnerNavbar.tsx
//
// Shared bespoke navbar for the partner-facing marketing pages
// (/partner-program, /partner-legal). Production has a DIFFERENT
// navbar link set on each of these two pages (partner-program.html:
// Why Spotlight?/Get Listed/Partner Rewards/Contact Us/Log in;
// partner-legal.html: Partner Program/Contact Us/Log in only) — both
// different from the shared site Navbar used everywhere else. Rather
// than duplicating the whole component per page, this takes the
// middle link list as a prop and reuses the exact same
// Navbar.module.css classes so it's visually identical to every
// other page's header.
//
// One deliberate change from production: the login-state check reads
// the isolated partnerSupabase session, not the shared vendor/customer
// client — production's pages checked the same shared session used by
// vendors, which is exactly the cross-role session collision Cyril
// asked to fix (see src/lib/partnerSupabase.ts).
// ===============================================================

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { partnerSupabase, clearPartnerSession } from "@/lib/partnerSupabase";
import styles from "./Navbar.module.css";
import acct from "./PartnerNavAccount.module.css";

export type PartnerNavLink = { label: string; href: string; external?: boolean };

export default function PartnerNavbar({ links }: { links: PartnerNavLink[] }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  // Profile icon (2026-12-25): the partner's passport photo (or first
  // initial) with a dropdown: Partner Dashboard / Log out.
  const [dropOpen, setDropOpen] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const wrapRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    partnerSupabase.auth.getSession().then(({ data: { session } }) => setLoggedIn(!!session));
    const { data: { subscription } } = partnerSupabase.auth.onAuthStateChange((_event, session) => {
      setLoggedIn(!!session);
    });
    return () => subscription.unsubscribe();
  }, []);

  // Load the partner's own name + photo once logged in. A failure here
  // never matters: the icon just shows the initial.
  useEffect(() => {
    if (!loggedIn) {
      setPhotoUrl(null);
      setDisplayName("");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data: { user } } = await partnerSupabase.auth.getUser();
        if (!user) return;
        const { data: p } = await partnerSupabase
          .from("partners")
          .select("name, first_name, photo_path")
          .eq("user_id", user.id)
          .maybeSingle();
        if (cancelled || !p) return;
        setDisplayName(p.first_name || p.name || "");
        if (p.photo_path) {
          const { data: signed } = await partnerSupabase.storage
            .from("partner-verifications")
            .createSignedUrl(p.photo_path, 3600);
          if (!cancelled && signed?.signedUrl) setPhotoUrl(signed.signedUrl);
        }
      } catch {
        /* icon falls back to the initial */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loggedIn]);

  // Close the dropdown on an outside click
  useEffect(() => {
    if (!dropOpen) return;
    function onDoc(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setDropOpen(false);
    }
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [dropOpen]);

  async function handleLogout() {
    await partnerSupabase.auth.signOut();
    clearPartnerSession();
    window.location.reload();
  }

  return (
    <header className={styles.navbar}>
      <div className={styles.logoLeft}>
        <Link href="/" className={styles.homeLink}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/whitelogo3.png" alt="Spotlight Directories Logo" className={styles.logoImg} />
        </Link>
        <Link href="/" className={styles.homeText}>Home</Link>
      </div>

      <nav className={styles.nav}>
        <button className={styles.menuOpen} aria-label="Open menu" onClick={() => setMenuOpen(true)}>☰</button>

        <ul className={`${styles.navLinks} ${menuOpen ? styles.open : ""}`}>
          <button className={styles.menuClose} aria-label="Close menu" onClick={() => setMenuOpen(false)}>✕</button>

          {links.map((l) =>
            l.external ? (
              <li key={l.href}><a href={l.href} onClick={() => setMenuOpen(false)}>{l.label}</a></li>
            ) : (
              <li key={l.href}><Link href={l.href} onClick={() => setMenuOpen(false)}>{l.label}</Link></li>
            )
          )}

          {loggedIn ? (
            <li ref={wrapRef} className={acct.wrap}>
              <button
                type="button"
                className={acct.avatarBtn}
                aria-label="Partner account menu"
                aria-expanded={dropOpen}
                onClick={() => setDropOpen((o) => !o)}
              >
                {photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photoUrl} alt="Your profile" />
                ) : (
                  (displayName.trim().charAt(0) || "P").toUpperCase()
                )}
              </button>
              {dropOpen && (
                <div className={acct.panel}>
                  {displayName && <div className={acct.panelName}>{displayName}</div>}
                  <Link href="/partner-dashboard" onClick={() => { setDropOpen(false); setMenuOpen(false); }}>
                    <i className="fa-solid fa-gauge"></i> Partner Dashboard
                  </Link>
                  <button type="button" className={acct.logout} onClick={handleLogout}>
                    <i className="fa-solid fa-right-from-bracket"></i> Log out
                  </button>
                </div>
              )}
            </li>
          ) : (
            <li>
              <a href="#login" className={styles.navLoginBtn} onClick={() => setMenuOpen(false)}>
                Log in
              </a>
            </li>
          )}
        </ul>
      </nav>
    </header>
  );
}
