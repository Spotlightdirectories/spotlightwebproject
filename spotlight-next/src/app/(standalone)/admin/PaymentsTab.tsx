"use client";

// ===============================================================
// src/app/(standalone)/admin/PaymentsTab.tsx
//
// Pending Payments — finance roles (super_admin, admin, finance_admin).
// Faithful port of the "LOAD PAYMENTS" / approvePayment / rejectPayment
// sections of admin-payments.js.
//
// Approve: confirms the transfer, activates the vendor's subscription
// (sets plan/billing/expiry, generates a SPOT ID for first-time paid
// vendors), and emails them via EmailTemplates.paymentApproved.
// Reject: prompts for a reason, marks the vendor's subscription as
// failed, and emails them via EmailTemplates.paymentRejected.
//
// Receipts live in the private "payment-receipts" bucket — viewed via
// a short-lived (60 min) signed URL rather than a public link.
// ===============================================================

import { useCallback, useEffect, useState } from "react";
import { adminSupabase, getAdminSession, type AdminRole } from "@/lib/adminSupabase";
import { EmailTemplates } from "@/lib/emailTemplates";
import { viewSignedUrl } from "@/lib/adminSignedUrl";

type PaymentRow = {
  id: string;
  vendor_id: string;
  plan: string | null;
  billing_type: string | null;
  status: string | null;
  created_at: string | null;
  transfer_proof_url: string | null;
  vendors: { id: string; name: string | null; email: string | null } | null;
};

type RefundRow = {
  id: string; vendor_id: string; plan: string | null; billing_type: string | null; amount: string | null;
  created_at: string | null; approved_at: string | null;
  vendors: { name: string | null } | null;
};

export default function PaymentsTab({ currentRole }: { currentRole: AdminRole }) {
  void currentRole;

  const [payments, setPayments] = useState<PaymentRow[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [processingId, setProcessingId] = useState<string | null>(null);

  const loadPayments = useCallback(async () => {
    const { data, error } = await adminSupabase
      .from("vendor_payments")
      .select("id, vendor_id, plan, billing_type, status, created_at, transfer_proof_url, vendors ( id, name, email )")
      .eq("payment_method", "bank")
      .eq("status", "pending")
      .returns<PaymentRow[]>();

    if (error) {
      setLoadError(error.message);
      setPayments([]);
      return;
    }
    setPayments(data || []);
  }, []);

  // Confirmed payments still inside the 7-day refund window
  const [refundable, setRefundable] = useState<RefundRow[] | null>(null);
  const [refundingId, setRefundingId] = useState<string | null>(null);

  const loadRefundable = useCallback(async () => {
    const { data } = await adminSupabase
      .from("vendor_payments")
      .select("id, vendor_id, plan, billing_type, amount, created_at, approved_at, vendors ( name )")
      .eq("status", "confirmed")
      .order("created_at", { ascending: false })
      .limit(50)
      .returns<RefundRow[]>();
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    setRefundable((data || []).filter((r) => new Date(r.approved_at || r.created_at || 0).getTime() >= cutoff));
  }, []);

  useEffect(() => {
    loadPayments();
    loadRefundable();
  }, [loadPayments, loadRefundable]);

  async function refundPayment(r: RefundRow) {
    const ok = confirm(
      `Refund ${r.vendors?.name || "this vendor"}'s ${r.plan || ""} ${r.billing_type || ""} payment?\n\n` +
      "The vendor goes back to the plan they had before this payment (with its unused time), or to the free plan if they had none. " +
      "Any commission for this payment that is still pending is cancelled.\n\n" +
      "This does NOT send any money. You must return the money to the vendor yourself."
    );
    if (!ok) return;
    setRefundingId(r.id);
    const { data, error } = await (adminSupabase as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: { result: string; plan_now?: string; commissions_cancelled?: number; commissions_not_cancelled?: number } | null; error: { message: string } | null }>;
    }).rpc("admin_refund_payment", { p_payment_id: r.id });
    setRefundingId(null);
    if (error || !data) { alert("Refund failed: " + (error?.message || "no answer")); return; }
    const msgs: Record<string, string> = {
      reverted_to_previous_plan: `Done. The vendor is back on their previous plan (${data.plan_now}).`,
      moved_to_free: "Done. The vendor had no earlier paid plan, so they are now on the free plan.",
      refund_window_closed: "Not refunded: the 7-day refund window has closed.",
      not_latest_payment: "Not refunded: this is not the vendor's most recent payment.",
      not_confirmed: "Not refunded: this payment is not confirmed.",
      not_found: "Payment not found.",
    };
    let m = msgs[data.result] || data.result;
    if ((data.commissions_not_cancelled || 0) > 0) m += `\n\nNote: ${data.commissions_not_cancelled} commission(s) for this payment were already available or paid and were NOT cancelled. Please handle them with the partner.`;
    if (data.result === "reverted_to_previous_plan" || data.result === "moved_to_free") m += "\n\nRemember to send the money back to the vendor.";
    alert(m);
    loadRefundable();
  }

  async function approvePayment(paymentId: string) {
    if (!confirm("Approve this payment?")) return;
    setProcessingId(paymentId);

    const { data: payment, error } = await adminSupabase
      .from("vendor_payments")
      .select("id, vendor_id, plan, billing_type, status, created_at, vendors ( id, name, email )")
      .eq("id", paymentId)
      .single()
      .returns<PaymentRow>();

    if (error || !payment) {
      alert("Payment not found.");
      setProcessingId(null);
      return;
    }

    if (payment.status !== "pending") {
      alert("This payment is already processed.");
      setProcessingId(null);
      return;
    }

    const session = getAdminSession();
    const now = new Date().toISOString();

    // 1. Update the payment record
    const { error: updateError } = await adminSupabase
      .from("vendor_payments")
      .update({
        status: "confirmed",
        reviewed_at: now,
        approved_at: now,
        rejected_at: null,
        rejection_reason: null,
        reviewed_by: session?.user_id || null,
      })
      .eq("id", paymentId);

    if (updateError) {
      console.error("VendorPayment update failed:", updateError);
      alert("Failed to update payment record.");
      setProcessingId(null);
      return;
    }

    // 2. Activate the vendor's subscription
    const plainExpiry =
      payment.billing_type === "monthly"
        ? new Date(new Date(now).setMonth(new Date(now).getMonth() + 1))
        : new Date(new Date(now).setFullYear(new Date(now).getFullYear() + 1));

    // Shared expiry rule in the database (adds the 3-month launch bonus to
    // yearly plans paid up to 31 Dec 2026). Falls back to the plain period
    // so an approval is never blocked.
    let expiry = plainExpiry;
    try {
      const { data: ruleExpiry } = await (adminSupabase as unknown as {
        rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: string | null }>;
      }).rpc("compute_plan_expiry", {
        p_vendor_id: payment.vendor_id,
        p_billing: payment.billing_type,
        p_paid_at: now,
        p_payment_id: paymentId,
        // Payment date = when the vendor submitted the transfer, so a transfer made
        // on or before 31 Dec 2026 still gets the bonus even if approved in January.
        p_eligible_at: payment.created_at,
      });
      if (ruleExpiry) expiry = new Date(ruleExpiry);
    } catch (err) {
      console.error("compute_plan_expiry failed, using plain expiry:", err);
    }
    // Ask the database whether the launch bonus applies (a renewal that starts later than
    // today would otherwise look like a bonus).
    let bonusApplied = false;
    try {
      const { data: bonusFlag } = await (adminSupabase as unknown as {
        rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: boolean | null }>;
      }).rpc("plan_bonus_applies", {
        p_billing: payment.billing_type,
        p_paid_at: now,
        p_eligible_at: payment.created_at,
      });
      bonusApplied = bonusFlag === true;
    } catch (err) {
      console.error("plan_bonus_applies failed:", err);
    }

    // Generate a SPOT ID for paid vendors (P = Paid vendor type).
    // Non-fatal if it fails — activation still proceeds.
    let spotId: string | null = null;
    try {
      const { data: generatedSpotId } = await adminSupabase.rpc("generate_spot_id", { vendor_type: "P" });
      spotId = generatedSpotId as string | null;
    } catch (err) {
      console.error("SPOT ID generation failed:", err);
    }

    const vendorUpdate: Record<string, unknown> = {
      subscription_status: "active",
      plan_tier: payment.plan,
      billing_cycle: payment.billing_type,
      is_premium: true,
      paid_at: now,
      expires_at: expiry.toISOString(),
    };
    if (spotId) vendorUpdate.spot_id = spotId;

    await adminSupabase.from("vendors").update(vendorUpdate).eq("id", payment.vendor_id);

    // Fetch the confirmed SPOT ID from the vendor record after update
    const { data: updatedVendor } = await adminSupabase
      .from("vendors")
      .select("spot_id, name")
      .eq("id", payment.vendor_id)
      .single()
      .returns<{ spot_id: string | null; name: string | null }>();

    const confirmedSpotId = updatedVendor?.spot_id || spotId || "";
    const confirmedVendorName = updatedVendor?.name || payment.vendors?.name || "";

    // 3. Notify the vendor — non-fatal if it fails
    try {
      await fetch("https://gyvzmktavyrevfxnwsay.supabase.co/functions/v1/send-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: payment.vendors?.email,
          subject: "Payment Approved — Your Spotlight Listing is Active",
          html: EmailTemplates.paymentApproved({
            vendorName: confirmedVendorName,
            plan: payment.plan || "",
            billingType: payment.billing_type || "",
            spotId: confirmedSpotId,
            expiresAt: expiry.toISOString(),
            bonusApplied,
            loginUrl: `${window.location.origin}/login`,
          }),
        }),
      });
    } catch (err) {
      console.error("Payment approval email failed:", err);
    }

    await adminSupabase.from("vendor_payments").update({ notification_sent: true }).eq("id", paymentId);

    alert("Payment approved");
    setProcessingId(null);
    loadPayments();
  }

  async function rejectPayment(paymentId: string) {
    const reason = prompt("Reason for rejection?");
    if (!reason) return;

    setProcessingId(paymentId);

    const { data: payment, error } = await adminSupabase
      .from("vendor_payments")
      .select("id, vendor_id, status, vendors ( id, name, email )")
      .eq("id", paymentId)
      .single()
      .returns<PaymentRow>();

    if (error || !payment) {
      alert("Payment not found.");
      setProcessingId(null);
      return;
    }

    if (payment.status !== "pending") {
      alert("This payment is already processed.");
      setProcessingId(null);
      return;
    }

    const session = getAdminSession();
    const now = new Date().toISOString();

    const { error: updateError } = await adminSupabase
      .from("vendor_payments")
      .update({
        status: "rejected",
        reviewed_at: now,
        approved_at: null,
        rejected_at: now,
        rejection_reason: reason,
        reviewed_by: session?.user_id || null,
      })
      .eq("id", paymentId);

    if (updateError) {
      console.error("VendorPayment update failed:", updateError);
      alert("Failed to update payment record.");
      setProcessingId(null);
      return;
    }

    // Mark the account "failed" only if it is not currently active. A vendor who already has a
    // paid plan running (a rejected renewal or upgrade) keeps their active plan untouched.
    await adminSupabase
      .from("vendors")
      .update({ subscription_status: "failed" })
      .eq("id", payment.vendor_id)
      .neq("subscription_status", "active");

    try {
      await fetch("https://gyvzmktavyrevfxnwsay.supabase.co/functions/v1/send-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: payment.vendors?.email,
          subject: "Payment Could Not Be Verified",
          html: EmailTemplates.paymentRejected({
            vendorName: payment.vendors?.name || "",
            reason,
            paymentUrl: `${window.location.origin}/payment`,
          }),
        }),
      });
    } catch (err) {
      console.error("Payment rejection email failed:", err);
    }

    await adminSupabase.from("vendor_payments").update({ notification_sent: true }).eq("id", paymentId);

    alert("Payment rejected");
    setProcessingId(null);
    loadPayments();
  }

  return (
    <div>
      <h1 className="adm-section-heading">Pending Payments</h1>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>Vendor</th><th>Plan</th><th>Billing</th><th>Receipt</th><th>Status</th><th>Action</th></tr>
          </thead>
          <tbody>
            {payments === null && <tr><td colSpan={6} className="adm-empty-cell">Loading…</td></tr>}
            {payments !== null && loadError && (
              <tr><td colSpan={6} className="adm-empty-cell">{loadError}</td></tr>
            )}
            {payments !== null && !loadError && payments.length === 0 && (
              <tr><td colSpan={6} className="adm-empty-cell">✓ All caught up — no pending payments.</td></tr>
            )}
            {payments?.map((p) => (
              <tr key={p.id}>
                <td>{p.vendors?.name || "—"}</td>
                <td>{p.plan || "—"}</td>
                <td>{p.billing_type || "—"}</td>
                <td>
                  {p.transfer_proof_url ? (
                    <button
                      type="button"
                      className="adm-btn"
                      style={{ background: "transparent", color: "#2563eb", textDecoration: "underline", padding: 0 }}
                      onClick={() => viewSignedUrl("payment-receipts", p.transfer_proof_url)}
                    >
                      View
                    </button>
                  ) : (
                    "—"
                  )}
                </td>
                <td>{p.status || "—"}</td>
                <td>
                  <button
                    className="adm-btn adm-approve-btn"
                    disabled={processingId === p.id}
                    onClick={() => approvePayment(p.id)}
                  >
                    {processingId === p.id ? "Processing..." : "Approve"}
                  </button>{" "}
                  <button
                    className="adm-btn adm-reject-btn"
                    disabled={processingId === p.id}
                    onClick={() => rejectPayment(p.id)}
                  >
                    Reject
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h1 className="adm-section-heading" style={{ marginTop: 32 }}>Refunds (last 7 days)</h1>
      <p className="adm-section-note">
        Confirmed payments are refundable for 7 days. Refunding puts the vendor back on the plan they had before (or the free plan) and cancels any pending commission. It does not move money: return the money yourself.
      </p>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>Vendor</th><th>Plan</th><th>Billing</th><th>Amount</th><th>Paid on</th><th>Action</th></tr>
          </thead>
          <tbody>
            {refundable === null && <tr><td colSpan={6} className="adm-empty-cell">Loading…</td></tr>}
            {refundable !== null && refundable.length === 0 && (
              <tr><td colSpan={6} className="adm-empty-cell">No confirmed payments in the last 7 days.</td></tr>
            )}
            {refundable?.map((r) => (
              <tr key={r.id}>
                <td>{r.vendors?.name || "—"}</td>
                <td>{r.plan || "—"}</td>
                <td>{r.billing_type || "—"}</td>
                <td>{r.amount || "—"}</td>
                <td>{new Date(r.approved_at || r.created_at || 0).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" })}</td>
                <td>
                  <button className="adm-btn adm-reject-btn" disabled={refundingId === r.id} onClick={() => refundPayment(r)}>
                    {refundingId === r.id ? "Working…" : "Refund and revert"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
