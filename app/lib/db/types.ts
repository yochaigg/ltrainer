import type { AppliesTo, BookingStatus, PackStatus, SessionKind } from "../credits";

export type ClientStatus = "active" | "paused" | "lead" | "archived";
export type ProductType = "pack" | "monthly" | "drop_in";

export interface Client {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  instagram_handle: string | null;
  goals: string | null;
  injuries: string | null;
  notes: string | null;
  status: ClientStatus;
  alert_days: number;
  alerts_paused_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface Product {
  id: string;
  type: ProductType;
  name: string;
  sessions_included: number | null;
  price_cents: number;
  currency: string;
  valid_days: number;
  applies_to: AppliesTo;
  active: number;
  created_at: string;
}

export interface ClientProduct {
  id: string;
  client_id: string;
  product_id: string;
  sessions_total: number | null;
  sessions_left: number | null;
  starts_at: string;
  expires_at: string;
  status: PackStatus;
  notes: string | null;
  created_at: string;
  price_cents: number | null;
  paid_cents: number | null;
  promotion_id: string | null;
  refunded_cents: number;
  refund_reason: string | null;
  auto_renew: number;
  renewed_to_id: string | null;
  payment_status: "paid" | "due";
  paid_at: string | null;
  refunded_at: string | null;
}

export interface SessionType {
  id: string;
  name: string;
  kind: SessionKind;
  duration_min: number;
  default_capacity: number;
  color: string | null;
  active: number;
}

export interface RecurringRule {
  id: string;
  session_type_id: string;
  weekday: number;
  start_time: string;
  location: string | null;
  capacity: number;
  client_id: string | null;
  valid_from: string;
  valid_until: string | null;
  active: number;
}

export interface Session {
  id: string;
  session_type_id: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  location: string | null;
  recurring_rule_id: string | null;
  status: "scheduled" | "cancelled" | "completed";
  notes: string | null;
  created_at: string;
  cancelled_at: string | null;
}

export interface Booking {
  id: string;
  session_id: string;
  client_id: string;
  status: BookingStatus;
  client_product_id: string | null;
  unpaid: number;
  created_at: string;
  updated_at: string;
  is_trial: number;
  followup_done_at: string | null;
  followup_notes: string | null;
}

export interface WaitlistEntry {
  id: string;
  session_id: string;
  client_id: string;
  promoted: number;
  created_at: string;
}

export interface CreditEvent {
  id: string;
  client_product_id: string;
  booking_id: string | null;
  delta: number;
  reason: string;
  created_at: string;
}

export interface PromotionRow {
  id: string;
  name: string;
  code: string | null;
  kind: "percent" | "fixed";
  value: number;
  product_id: string | null;
  valid_from: string | null;
  valid_until: string | null;
  max_uses: number | null;
  uses: number;
  active: number;
  created_at: string;
}

export interface HealthDeclaration {
  id: string;
  client_id: string;
  token: string;
  status: "pending" | "signed";
  answers_json: string | null;
  signer_name: string | null;
  signer_document: string | null;
  signature_png: string | null;
  signed_at: string | null;
  sent_at: string | null;
  created_at: string;
}
