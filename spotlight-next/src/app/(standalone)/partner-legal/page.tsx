"use client";

// ===============================================================
// src/app/(standalone)/partner-legal/page.tsx
//
// Faithful port of production's partner-legal.html + partner-legal.js
// (Cyril's request, 2026-08: port the Marketing Assets tab and the
// Brand Guide's logo exactly as production has them, and use
// production's actual tab label "Marketing Assets" rather than the
// shortened "Assets" an earlier pass used). Six tabs, hash
// deep-linking (#terms, #privacy, #assets, #brand, #calculator,
// #faq), FAQ accordion, and a click-to-calculate Earning Calculator —
// all matching production's exact content, wording, and interaction
// model (a single vendor-count + plan dropdown + Calculate button,
// not a live-updating multi-field version).
//
// One deliberate change: the calculator's total result is styled
// larger, bolder, and in the solid brand gold (not the softer
// primary-hover shade production used) — Cyril's explicit request to
// make it "prominent, gold, bold" once he saw the page live.
//
// Uses the same bespoke PartnerNavbar as /partner-program (own link
// set: Partner Program / Contact Us / Log in — no Why Spotlight?/Get
// Listed, unlike partner-program's navbar) and a much simpler
// bottom-bar-only footer, matching production's actual page (NOT the
// rich 3-column footer partner-program has).
// ===============================================================

import { useEffect, useState } from "react";
import PartnerNavbar from "@/components/PartnerNavbar";
import styles from "./partner-legal.module.css";

type Tab = "terms" | "privacy" | "assets" | "brand" | "calculator" | "faq";

const TABS: { id: Tab; label: string }[] = [
  { id: "terms", label: "Terms" },
  { id: "privacy", label: "Privacy" },
  { id: "assets", label: "Marketing Assets" },
  { id: "brand", label: "Brand Guide" },
  { id: "calculator", label: "Earning Calculator" },
  { id: "faq", label: "FAQ" },
];

const NAV_LINKS = [
  { label: "Partner Program", href: "/partner-program" },
  { label: "Contact Us", href: "/contact-us" },
];

// Matches PLAN_PRICES_KOBO in the verify-paystack-payment /
// paystack-webhook edge functions and PRICES_KOBO in
// (main)/payment/page.tsx — same real prices used everywhere else.
const YEARLY_PRICES_NAIRA: Record<string, number> = {
  standard: 26982,
  enterprise: 113400,
  elite: 201600,
};
const MONTHLY_PRICES_NAIRA: Record<string, number> = {
  standard: 2998,
  enterprise: 12600,
  elite: 22400,
};

const FAQS = [
  { q: "1. Who can join the Spotlight Partner Programme?", a: "Anyone 18 or older with a valid email, phone number, and Nigerian state/LGA of residence can apply. There's no cost to apply, and no minimum sales quota to maintain your account." },
  { q: "2. How do I get paid?", a: "You earn 20% of every payment a vendor you brought makes during their first 12 months, and 10% of their renewals after that, for as long as they stay subscribed and you remain their referring partner. You earn on both monthly and yearly sales, but yearly sales count toward your bonuses, so push the yearly plan. Commission is worked out on the cash the vendor actually pays: free bonus months do not change it, and a yearly plan bought during the launch offer renews at month 15, which is when your 10% is paid. You also earn ₦200 for each free vendor you register who qualifies, paid separately." },
  { q: "3. When does a commission become available to withdraw?", a: "Commissions start as 'pending' and move to 'available' automatically 7 days after the vendor's payment is confirmed. This hold protects against refunds and payment disputes. You'll see the exact unlock date next to each commission in your dashboard." },
  { q: "4. When and how are payouts processed?", a: "Commissions are processed between the 1st and 5th of each month, by bank transfer to the account you provide. The minimum payout amount is ₦10,000 — balances below that roll over to the next month. Free-vendor rewards are paid in the first week of the following month, before the 10th. We cannot release any payment until you have submitted your Tax ID and payout details." },
  { q: "5. What is the monthly bonus?", a: "You earn a flat ₦50,000 bonus when you reach 50 yearly-plan paid vendors within the same calendar month. Monthly plans do not count toward it. This is tracked automatically and shown as a progress bar on your dashboard." },
  { q: "6. What happens if a vendor refunds or cancels?", a: "Spotlight's refund window for vendors is 7 days from payment. If a vendor refunds within that window, any related pending commission is reversed before it becomes available. Commissions that have already been marked available and paid are not clawed back." },
  { q: "7. Can I close my partner account, and what happens to my commissions?", a: "Yes, anytime, from your dashboard's Account section. Closing hides your account and gives you 14 days to change your mind and restore it. After that the closure is final, and within 30 more days your personal data (contact details, date of birth, location, identity document and login) is permanently erased. Closing does not forfeit commissions already earned: available and paid commissions remain yours regardless of account status. We keep the record of your commissions and payouts, the businesses and partners you registered, and your name and referral code, because we must retain them for accounting and reporting. If a commission is still owed to you, we keep your bank details only until it is paid, then erase them." },
  { q: "8. What is the Launch Pack?", a: "When you bring 10 paid yearly vendors, Spotlight sends you 2 branded face caps and 2 branded t-shirts to wear while you promote. It is a one-time marketing pack, not a repeating reward. Any later pack is decided by Spotlight management. Only yearly plans count toward the 10." },
  { q: "9. What offers can I tell vendors about?", a: "Every vendor can start free on the On the Map plan, with no card required. Any yearly plan (Standard, Enterprise or Elite) paid on or before 31 December 2026 gets 3 extra months free, for a new purchase or a renewal. Monthly plans do not get the bonus. Always state the offer exactly as written here and never promise anything else." },
  { q: "10. How does the ₦200 free-vendor reward work?", a: "You earn ₦200 for each free vendor you register who completes full onboarding, has at least 2 products or services (each with a good-quality image and a good description), stays live for 7 days, and passes our automatic checks. A good-quality image is clear, in focus and well lit, shows the actual product or service (not a logo, screenshot or someone else's photo), and is at least 800×800 pixels. You do not wait for approval vendor by vendor: qualifying claims are approved together once a month. You can earn it for up to 50 free vendors a month. Rewards come from a monthly rewards pool: when a month's pool is used up, rewards pause until the next month and qualified claims that were not approved are not carried over. Approved rewards are paid in the first week of the following month, before the 10th." },
  { q: "11. What is a Zonal Partner?", a: "Nigeria is divided into partner zones. When you have 50 yearly-plan vendors active at the same time, you may be offered the Zonal Partner role for your zone. Spotlight contacts you first to confirm that you are ready, able and willing, and you may decline. A Zonal Partner earns 5% of the commissions earned by the partners in the zone, paid by Spotlight on top and never deducted from them, and still earns 20% on their own vendors. There is one Zonal Partner per zone." },
  { q: "12. Why do you ask for my Tax ID, and will tax be deducted?", a: "Nigerian tax rules require us to keep a Tax ID on record for people we pay, so we cannot release any payment without it. No tax will be deducted from your earnings for now. We will review this in the second quarter of 2027 and tell every partner before any change takes effect." },
];

export default function PartnerLegalPage() {
  const [tab, setTab] = useState<Tab>("terms");
  const [faqOpen, setFaqOpen] = useState<number | null>(null);

  const [calcPlan, setCalcPlan] = useState<"standard" | "enterprise" | "elite">("standard");
  const [calcCycle, setCalcCycle] = useState<"monthly" | "yearly">("yearly");
  const [newVendors, setNewVendors] = useState(5);
  const [renewals, setRenewals] = useState(5);
  const [otherPayments, setOtherPayments] = useState(0);
  const [freeVendors, setFreeVendors] = useState(0);

  const calcPrice = calcCycle === "yearly" ? YEARLY_PRICES_NAIRA[calcPlan] : MONTHLY_PRICES_NAIRA[calcPlan];
  const firstPaymentCommission = Math.round(calcPrice * 0.2 * newVendors);
  // Later monthly payments (still 20% in a vendor's first 12 months) only exist on monthly plans;
  // a yearly vendor pays once a year, so this line is hidden and ignored for yearly.
  const otherPaymentsEffective = calcCycle === "monthly" ? otherPayments : 0;
  const otherPaymentsCommission = Math.round(calcPrice * 0.2 * otherPaymentsEffective);
  const renewalCommission = Math.round(calcPrice * 0.1 * renewals);
  const freeVendorReward = Math.min(freeVendors, 50) * 200;
  const yearlyCommissionCount = calcCycle === "yearly" ? newVendors + renewals : 0;
  const bonusesEarned = Math.floor(yearlyCommissionCount / 50);
  const bonusProgress = yearlyCommissionCount % 50;
  const estimatedTotal =
    firstPaymentCommission + otherPaymentsCommission + renewalCommission + freeVendorReward + bonusesEarned * 50000;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash.replace("#", "");
    if (TABS.some((t) => t.id === hash)) setTab(hash as Tab);
  }, []);

  function switchTab(id: Tab) {
    setTab(id);
    if (typeof window !== "undefined") window.history.replaceState(null, "", `#${id}`);
  }

  return (
    <>
      <PartnerNavbar links={NAV_LINKS} />
      <main className={styles.page}>
        <section className={styles.plSection}>
          <div className={styles.plContainer}>

            <div className={styles.plTabs}>
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`${styles.plTab} ${tab === t.id ? styles.active : ""}`}
                  onClick={() => switchTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* TERMS */}
            {tab === "terms" && (
              <div className={`${styles.plTabContent} ${styles.active}`}>
                <h2>Program Terms &amp; Conditions</h2>

                <div className={styles.plBlock}>
                  <h3>1. Commission Structure</h3>
                  <ul>
                    <li>20% commission on every payment a vendor you brought makes in their first 12 months, on both monthly and yearly plans</li>
                    <li>10% commission on that vendor&apos;s renewals after their first 12 months. A yearly plan bought during the launch offer includes 3 free months, so its first renewal falls at month 15 and is paid at 10%</li>
                    <li>Commission is worked out on the cash the vendor actually pays. Free bonus months do not change it</li>
                    <li>Yearly sales count toward your bonuses; monthly plans do not</li>
                    <li>₦50,000 bonus upon reaching 50 yearly-plan paid vendors in a calendar month</li>
                    <li>Launch Pack: when you bring 10 paid yearly vendors, Spotlight sends you 2 branded face caps and 2 branded t-shirts, once only. Any later pack is decided by Spotlight management</li>
                    <li>Commissions and the free-vendor reward are paid separately; one does not reduce the other</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>2. Free-Vendor Reward</h3>
                  <ul>
                    <li>₦200 for each free vendor you register who qualifies</li>
                    <li>A free vendor qualifies when they have completed full onboarding, have at least 2 products or services (each with a good-quality image and a good description), stay live for 7 days after onboarding, and pass Spotlight&apos;s automatic checks against duplicate, fake or self-owned listings</li>
                    <li>A good-quality image is clear, in focus and well lit, shows the actual product or service (not a logo, screenshot or someone else&apos;s photo), and is at least 800×800 pixels</li>
                    <li>Qualifying claims are approved together by Spotlight management once a month, so you never have to wait for a vendor-by-vendor approval</li>
                    <li>A maximum of 50 free vendors per partner per month</li>
                    <li>Free-vendor rewards come from a monthly rewards pool set by Spotlight. They are approved first come, first served. When a month&apos;s pool is used up, rewards are paused until the next month, and qualified claims that were not approved are not carried over</li>
                    <li>Approved rewards are paid in the first week of the following month, before the 10th</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>3. Zonal Partner</h3>
                  <ul>
                    <li>Nigeria is divided into partner zones. When you have 50 yearly-plan vendors active at the same time, you may be offered the role of Zonal Partner for your zone. There is no deadline, and each zone is reviewed every 6 months</li>
                    <li>Spotlight will contact you to confirm that you are ready, able and willing to take up the role. The role starts only when Spotlight confirms it, and you may decline</li>
                    <li>A Zonal Partner earns 5% of the commissions earned by the partners in their zone. Spotlight pays this on top; it is never deducted from any partner&apos;s own earnings</li>
                    <li>Your own vendors still earn you 20% as normal</li>
                    <li>There is one Zonal Partner per zone. If the role becomes free, it is offered to the next partner in that zone who reached 50 earliest. Zone boundaries may be adjusted for a valid reason, and affected partners will be informed</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>4. Refund Policy</h3>
                  <ul>
                    <li>Refunds allowed within 7 days</li>
                    <li>No refunds after 7 days</li>
                    <li>Vendor consent is captured during onboarding</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>5. Commission Eligibility</h3>
                  <ul>
                    <li>Commissions become available 7 days after a payment is confirmed</li>
                    <li>Refunded transactions cancel commissions</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>6. Partner Responsibility</h3>
                  <ul>
                    <li>Partners must communicate the refund policy clearly</li>
                    <li>Misrepresentation may lead to suspension</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>7. Payout Policy</h3>
                  <ul>
                    <li>Commissions are processed between the 1st and 5th of each month. The minimum payout is ₦10,000</li>
                    <li>Free-vendor rewards are paid in the first week of the following month, before the 10th</li>
                    <li>No payment can be released until you have submitted your Tax ID and payout details</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>8. Fraud &amp; Abuse</h3>
                  <ul>
                    <li>No fake or duplicate vendors</li>
                    <li>No self-referrals, and no registering a business you own or are connected to as a free vendor</li>
                    <li>Violations may lead to suspension and loss of earnings</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>9. Identity, Tax &amp; Payment Compliance</h3>
                  <ul>
                    <li>A valid ID (NIN) is required before payout</li>
                    <li>A valid Tax ID is required before any payment is made to you. Nigerian tax rules require us to keep it on record for people we pay</li>
                    <li>No tax will be deducted from your earnings for now. Spotlight will review this in the second quarter of 2027 and tell every partner before any change takes effect</li>
                    <li>Account name must match payment details</li>
                    <li>Spotlight may suspend accounts with inconsistencies</li>
                  </ul>
                </div>
              </div>
            )}

            {/* PRIVACY */}
            {tab === "privacy" && (
              <div className={`${styles.plTabContent} ${styles.active}`}>
                <h2>Privacy Policy (Partners)</h2>

                <div className={styles.plBlock}>
                  <h3>1. Introduction</h3>
                  <p>Spotlight Digital Services Ltd respects your privacy and is committed to protecting your personal information. This policy applies only to partners using the platform.</p>
                  <p>Spotlight Digital Services Ltd is registered with the Nigeria Data Protection Commission (NDPC) as a Data Controller under the Nigeria Data Protection Act, 2023 &mdash; Registration No. <strong>NDPC/DCP/14269</strong> (valid 21/08/2026 to 21/08/2027). You can verify this registration and lodge any data protection complaints directly with NDPC at <a href="https://ndpc.gov.ng" target="_blank" rel="noopener noreferrer">ndpc.gov.ng</a>.</p>
                </div>

                <div className={styles.plBlock}>
                  <h3>2. Information We Collect</h3>
                  <ul>
                    <li>Full name, email address, and phone number</li>
                    <li>Referral activity and earnings data</li>
                    <li>Partner ID and account information</li>
                    <li>Government-issued ID (e.g. NIN) for verification</li>
                    <li>Tax ID, kept on record because we must have it before paying you</li>
                    <li>A passport-style photo, shown (with your first name and the first letter of your last name) only to other approved partners on the private Partners Board</li>
                    <li>Bank account details for payouts</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>3. How We Use Your Information</h3>
                  <ul>
                    <li>Manage your partner account</li>
                    <li>Track referrals and calculate commissions</li>
                    <li>Process payouts</li>
                    <li>Prevent fraud and verify identity</li>
                    <li>Improve platform performance</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>4. Verification &amp; Fraud Prevention</h3>
                  <p>We may use your data to verify your identity, detect fraudulent activity, and enforce compliance with our terms.</p>
                </div>

                <div className={styles.plBlock}>
                  <h3>5. Data Sharing</h3>
                  <ul>
                    <li>Financial institutions for partner payouts</li>
                    <li>Service providers supporting platform operations</li>
                    <li>Authorities when required by law</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>6. Data Security</h3>
                  <p>We implement appropriate measures to protect your data from unauthorized access or misuse.</p>
                </div>

                <div className={styles.plBlock}>
                  <h3>7. Data Retention</h3>
                  <p>We retain data only as long as necessary to operate the partner program and comply with legal obligations.</p>
                </div>

                <div className={styles.plBlock}>
                  <h3>8. Your Rights</h3>
                  <ul>
                    <li>Access your personal data</li>
                    <li>Request corrections</li>
                    <li>Request deletion (subject to the accounting and reporting records we must keep)</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>9. Updates</h3>
                  <p>We may update this policy from time to time. Continued use of the platform means acceptance of updates.</p>
                </div>

                <div className={styles.plBlock}>
                  <h3>10. Contact</h3>
                  <p>Contact us through our official support channels for any privacy-related concerns.</p>
                </div>
              </div>
            )}

            {/* MARKETING ASSETS */}
            {tab === "assets" && (
              <div className={`${styles.plTabContent} ${styles.active}`}>
                <h2>Marketing Assets</h2>

                <div className={styles.plBlock}>
                  <h3>1. Referral Link</h3>
                  <p>Each partner is assigned a unique referral link used to track all vendor registrations. Commissions are only recorded when vendors sign up through your link.</p>
                </div>

                <div className={styles.plBlock}>
                  <h3>2. WhatsApp Message Templates</h3>

                  <p><strong>Template 1 — Direct Offer</strong></p>
                  <p>Hello 👋<br />I help businesses get listed on Spotlight — a platform that connects customers to trusted service providers.<br />You can register here:<br />[PASTE YOUR REFERRAL LINK]</p>

                  <p><strong>Template 2 — Casual Outreach</strong></p>
                  <p>Hi, I came across your business and wanted to share an opportunity to get more customers.<br />Spotlight helps promote businesses like yours.<br />Register here:<br />[PASTE YOUR REFERRAL LINK]</p>

                  <p><strong>Template 3 — Follow-Up</strong></p>
                  <p>Just checking in 😊<br />Have you had a chance to register your business on Spotlight?<br />Let me know if you need help getting started.</p>
                </div>

                <div className={styles.plBlock}>
                  <h3>3. Simple Sales Script</h3>
                  <ul>
                    <li>Introduce yourself: &quot;I help businesses get more visibility on Spotlight.&quot;</li>
                    <li>Explain value: &quot;Customers can find and contact your business easily.&quot;</li>
                    <li>Create urgency: &quot;Early listings get better visibility.&quot;</li>
                    <li>Close: &quot;Let me help you register now.&quot;</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>4. Vendor Onboarding Guide</h3>
                  <ul>
                    <li>Share your referral link</li>
                    <li>Guide the vendor through registration</li>
                    <li>Explain the 7-day refund policy for paid vendors</li>
                    <li>Stay available to assist</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>5. Helping a Vendor Take a Good Photo</h3>
                  <p>A free vendor only counts once they have at least 2 products or services, each with a good-quality image. Help them get it right the first time, on the spot:</p>
                  <ul>
                    <li>Use natural daylight, near a window or outside. Avoid dark rooms and harsh flash</li>
                    <li>Use a plain, tidy background, such as a clean table or wall</li>
                    <li>Wipe the phone camera lens first</li>
                    <li>Hold the phone steady with both hands and tap the screen to focus before you shoot</li>
                    <li>Fill the frame with the product or service. Take a photo of the real item, not a logo, a screenshot or someone else&apos;s picture</li>
                    <li>Turn off filters and do not add text or watermarks</li>
                    <li>Use a photo at least 800×800 pixels, saved as JPG or PNG (most phone photos already are)</li>
                    <li>Write a short, honest description of at least a couple of sentences about what it is and why customers will like it</li>
                  </ul>
                </div>
              </div>
            )}

            {/* BRAND GUIDE */}
            {tab === "brand" && (
              <div className={`${styles.plTabContent} ${styles.active}`}>
                <h2>Brand Guide</h2>

                <div className={styles.plBlock}>
                  <h3>1. Logo</h3>
                  <p>Always use the official Spotlight Directories logo below. Don&apos;t recolor, stretch, distort, or add effects to it.</p>
                  <div className={styles.plLogoPreview}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/images/whitelogo3.png" alt="Spotlight Directories Logo" />
                  </div>
                </div>

                <div className={styles.plBlock}>
                  <h3>2. Brand Colors</h3>
                  <div className={styles.plSwatchRow}>
                    <div className={styles.plSwatch}>
                      <div className={styles.plSwatchColor} style={{ background: "#000000" }} />
                      <span>Black — #000000</span>
                    </div>
                    <div className={styles.plSwatch}>
                      <div className={styles.plSwatchColor} style={{ background: "#e6c200" }} />
                      <span>Gold — #e6c200</span>
                    </div>
                  </div>
                </div>

                <div className={styles.plBlock}>
                  <h3>3. How to Talk About Spotlight</h3>
                  <p>Be honest and helpful, not pushy. Spotlight helps real businesses get discovered by real customers — lead with that, not hype.</p>
                </div>

                <div className={styles.plBlock}>
                  <h3>4. Do&apos;s and Don&apos;ts</h3>
                  <ul>
                    <li><strong>Do</strong> mention only features that are actually live today</li>
                    <li><strong>Do</strong> quote the real commission structure from the Terms tab</li>
                    <li><strong>Don&apos;t</strong> promise features that don&apos;t exist yet (e.g. delivery arrangement, scheduling tools)</li>
                    <li><strong>Don&apos;t</strong> spam vendors with repeated messages</li>
                    <li><strong>Don&apos;t</strong> misrepresent how commissions or the monthly bonus are calculated</li>
                    <li><strong>Do</strong> state the offers exactly as written: a free start on the On the Map plan, and 3 months free on any yearly plan paid on or before 31 December 2026</li>
                  </ul>
                </div>

                <div className={styles.plBlock}>
                  <h3>5. Branded Caps &amp; T-Shirts</h3>
                  <p>Partners who bring 10 paid yearly vendors receive 2 branded Spotlight face caps and 2 branded t-shirts, once only. Wear them when you meet vendors and keep them clean and presentable, so people recognise Spotlight. Don&apos;t alter the logo on them, and don&apos;t sell them. Any later pack is decided by Spotlight management.</p>
                </div>
              </div>
            )}

            {/* EARNING CALCULATOR */}
            {tab === "calculator" && (
              <div className={`${styles.plTabContent} ${styles.active}`}>
                <h2>Earning Calculator</h2>
                <p className={styles.plCalcIntro}>See what your monthly earnings could realistically look like, based on the real commission structure — nothing invented. Updates automatically as you change the numbers below.</p>

                <div className={styles.plCalcGrid}>
                  <div className={styles.plCalcInputs}>
                    <label htmlFor="calc-plan">Vendor Plan</label>
                    <select id="calc-plan" className={styles.plInput} value={calcPlan} onChange={(e) => setCalcPlan(e.target.value as typeof calcPlan)}>
                      <option value="standard">Standard</option>
                      <option value="enterprise">Enterprise</option>
                      <option value="elite">Elite</option>
                    </select>

                    <label htmlFor="calc-cycle">Billing Cycle</label>
                    <select id="calc-cycle" className={styles.plInput} value={calcCycle} onChange={(e) => setCalcCycle(e.target.value as typeof calcCycle)}>
                      <option value="yearly">Yearly</option>
                      <option value="monthly">Monthly</option>
                    </select>

                    <label htmlFor="calc-new">New vendors referred this month</label>
                    <input
                      id="calc-new"
                      type="number"
                      min={0}
                      className={styles.plInput}
                      value={newVendors}
                      onChange={(e) => setNewVendors(Math.max(0, Number(e.target.value)))}
                    />

                    {calcCycle === "monthly" && (
                      <>
                        <label htmlFor="calc-other">Later monthly payments this month from vendors still in their first 12 months</label>
                        <input
                          id="calc-other"
                          type="number"
                          min={0}
                          className={styles.plInput}
                          value={otherPayments}
                          onChange={(e) => setOtherPayments(Math.max(0, Number(e.target.value)))}
                        />
                      </>
                    )}

                    <label htmlFor="calc-renewals">Renewals this month from vendors past their first 12 months</label>
                    <input
                      id="calc-renewals"
                      type="number"
                      min={0}
                      className={styles.plInput}
                      value={renewals}
                      onChange={(e) => setRenewals(Math.max(0, Number(e.target.value)))}
                    />

                    <label htmlFor="calc-free">Qualified free vendors this month (up to 50)</label>
                    <input
                      id="calc-free"
                      type="number"
                      min={0}
                      className={styles.plInput}
                      value={freeVendors}
                      onChange={(e) => setFreeVendors(Math.max(0, Number(e.target.value)))}
                    />
                  </div>

                  <div className={styles.plCalcResultsBox}>
                    <div className={styles.plCalcRow}>
                      <span>Plan price ({calcCycle})</span>
                      <strong>₦{calcPrice.toLocaleString()}</strong>
                    </div>
                    <div className={styles.plCalcRow}>
                      <span>First-payment commissions (20%)</span>
                      <strong>₦{firstPaymentCommission.toLocaleString()}</strong>
                    </div>
                    {calcCycle === "monthly" && (
                      <div className={styles.plCalcRow}>
                        <span>Later monthly payments in first year (20%)</span>
                        <strong>₦{otherPaymentsCommission.toLocaleString()}</strong>
                      </div>
                    )}
                    <div className={styles.plCalcRow}>
                      <span>Renewal commissions (10%)</span>
                      <strong>₦{renewalCommission.toLocaleString()}</strong>
                    </div>
                    <div className={styles.plCalcRow}>
                      <span>Free-vendor rewards (₦200 each)</span>
                      <strong>₦{freeVendorReward.toLocaleString()}</strong>
                    </div>
                    {calcCycle === "yearly" && (
                      <div className={styles.plCalcRow}>
                        <span>Monthly bonuses earned (₦50,000 per 50 yearly-plan vendors)</span>
                        <strong>{bonusesEarned} (₦{(bonusesEarned * 50000).toLocaleString()}) — {bonusProgress}/50 toward next</strong>
                      </div>
                    )}
                    <div className={`${styles.plCalcRow} ${styles.plCalcTotal}`}>
                      <span>Estimated total this month</span>
                      <strong>₦{estimatedTotal.toLocaleString()}</strong>
                    </div>
                    <p className={styles.plCalcNote}>
                      <i className="fa-solid fa-clock"></i>
                      All commissions become available 7 days after each payment is confirmed. Free-vendor rewards are paid in the first week of the following month, while monthly rewards are open. Doesn&apos;t include the 5% Zonal Partner earnings, which only apply if you are confirmed as a Zonal Partner.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* FAQ */}
            {tab === "faq" && (
              <div className={`${styles.plTabContent} ${styles.active}`}>
                <h2>Partner FAQ</h2>
                <div className={styles.plFaq}>
                  {FAQS.map((faq, i) => (
                    <div key={i} className={`${styles.plFaqItem} ${faqOpen === i ? styles.active : ""}`}>
                      <button type="button" className={styles.plFaqQuestion} onClick={() => setFaqOpen(faqOpen === i ? null : i)}>
                        {faq.q}
                        <span className={styles.plFaqIcon}>{faqOpen === i ? "−" : "+"}</span>
                      </button>
                      <div className={styles.plFaqAnswer}><p>{faq.a}</p></div>
                    </div>
                  ))}
                </div>
              </div>
            )}

          </div>
        </section>
      </main>

      <footer className={styles.hfooter}>
        <div className={`${styles.hcontainer} ${styles.hfooterBottom}`}>
          <p>&copy; 2026 Spotlight Digital Services Ltd. All Rights Reserved.</p>
          <p className={styles.hfooterCompliance}>
            NDPC Registered (Reg. No. NDPC/DCP/14269) &middot;{" "}
            <a href="https://ndpc.gov.ng" target="_blank" rel="noopener noreferrer">
              Verify with NDPC
            </a>
          </p>
          <div className={styles.hfooterLegal}>
            <a href="/partner-program">Partner Page</a>
            <a href="/terms">Terms</a>
            <a href="/privacy">Privacy</a>
          </div>
        </div>
      </footer>
    </>
  );
}
