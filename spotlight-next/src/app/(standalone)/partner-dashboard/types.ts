// Shared types for the Partner Dashboard shell + its tab components.

export type PartnerRow = {
  id: string;
  name: string | null;
  email: string | null;
  referral_code: string | null;
  account_status: string | null;
  scheduled_deletion_at: string | null;
  created_at: string;
  tin_submitted_at: string | null; // Tax ID (column keeps its older internal name)
};

export type CommissionRow = {
  id: string;
  amount: number;
  status: "pending" | "available" | "paid" | string;
  type: "vendor" | "zonal" | "bonus" | string;
  created_at: string;
  available_at: string | null;
  source_partner_id: string | null;
  vendor_id: string | null;
  vendors: { name: string | null; plan_tier: string | null } | null;
  vendor_payments: { plan: string | null; billing_type: string | null } | null;
};

// my_partner_progress() — progress toward 50 yearly vendors and the
// partner's own zonal-role state (waiting / eligible / active / ...).
export type PartnerProgress = {
  yearly_active: number;
  target: number;
  zone_id: number | null;
  zone_name: string | null;
  role_status: string | null;
  role_id: string | null;
};

// partners_board() — private page for approved partners. Never holds
// phone, email, address, NIN, bank or Tax ID.
export type BoardRow = {
  display_name: string;
  photo_path: string | null;
  state: string | null;
  free_vendors: number;
  paid_vendors: number;
  yearly_active: number;
  target: number;
  photoUrl?: string | null; // signed URL, added client-side
};

// zone_partners() / zone_vendors() — only returned to a confirmed zonal partner.
export type ZonePartnerRow = {
  partner_id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  joined_at: string | null;
  is_active: boolean;
  vendors_brought: number;
  yearly_active: number;
  last_vendor_added: string | null;
};

export type ZoneVendorRow = {
  partner_id: string;
  partner_name: string | null;
  vendor_id: string;
  business_name: string | null;
  owner_name: string | null;
  email: string | null;
  whatsapp: string | null;
  telephone: string | null;
  started_at: string | null;
  is_active: boolean;
  plan_tier: string | null;
  subscription_status: string | null;
};
