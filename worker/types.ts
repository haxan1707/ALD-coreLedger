import type { CaseStatus, PropertyChangeStatus, UserProfile } from '../src/shared/types.ts';

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  CLIENT_SECRET_KEY?: string;
}

export interface AppVariables {
  user?: UserProfile;
  sessionTokenHash?: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: AppVariables;
};

export interface UserRow {
  id: number;
  full_name: string;
  username: string;
  password_hash: string;
  recovery_pin_hash: string | null;
  role: 'ADMIN' | 'STAFF';
  status: 'PENDING_APPROVAL' | 'ACTIVE' | 'DISABLED';
  permissions_json: string;
  created_at: string;
  updated_at: string;
}

export interface ClientRow {
  client_id: string;
  client_name: string;
  contact_number: string;
  address: string;
  remarks: string;
  external_password_enc?: string | null;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
}

export interface CaseRow {
  case_id: string;
  application_id: string;
  client_id: string;
  client_name?: string;
  reference_name: string;
  reference_mobile: string;
  seller_name: string;
  seller_cnic: string;
  seller_mobile: string;
  seller_relation: string;
  seller_address: string;
  purchaser_name: string;
  purchaser_cnic: string;
  purchaser_mobile: string;
  purchaser_relation: string;
  purchaser_address: string;
  mouza: string;
  rate_per_marla: number;
  total_land: number;
  total_property_value: number;
  seller_status: 'Filer' | 'Non-Filer';
  purchaser_status: 'Filer' | 'Non-Filer';
  seller_gain_tax: number;
  purchaser_advance_tax: number;
  stamp_duty: number;
  registration_fee: number;
  application_fee: number;
  verification_fee: number;
  other_charges: number;
  other_charges_description: string;
  original_grand_total: number;
  budgeted_optional_fees?: number | null;
  seller_gain_tax_psid: string;
  purchaser_advance_tax_psid: string;
  stamp_duty_number: string;
  case_status?: CaseStatus;
  completed_by?: string;
  completed_at?: string;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
}

export interface CasePropertyHistoryRow {
  id: number;
  case_id: string;
  change_status: PropertyChangeStatus;
  old_mouza: string;
  new_mouza: string;
  old_rate_per_marla: number;
  new_rate_per_marla: number;
  old_total_land: number;
  new_total_land: number;
  old_total_property_value: number;
  new_total_property_value: number;
  old_seller_gain_tax: number;
  new_seller_gain_tax: number;
  old_purchaser_advance_tax: number;
  new_purchaser_advance_tax: number;
  old_stamp_duty: number;
  new_stamp_duty: number;
  old_grand_total: number;
  new_grand_total: number;
  financial_impact_confirmed: number;
  reason: string;
  requested_by: string;
  requested_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
}

export interface TxRow {
  id: number;
  tx_date: string;
  direction: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  entry_type: string;
  client_id: string | null;
  client_name: string | null;
  walkin_name: string | null;
  case_id: string | null;
  application_id: string | null;
  description: string;
  other_charges_description: string | null;
  amount: number;
  paid_by: 'Client Account' | 'Office Account' | 'CEO Account' | 'Manager Account' | null;
  client_account_portion: number;
  company_account_portion: number;
  company_account_type: 'Office Account' | 'CEO Account' | 'Manager Account' | null;
  payment_method: 'Cash' | 'Bank' | 'Direct';
  account_affected: string;
  receivable_created: number;
  receivable_recovered: number;
  reference_number: string | null;
  remarks: string | null;
  payment_purpose?: 'ORIGINAL_GRAND_TOTAL' | 'ADDITIONAL_EXPENSE' | null;
  additional_charges?: number | null;
  status: 'ACTIVE' | 'CORRECTED' | 'DELETED';
  correction_details: string | null;
  parent_tx_id: number | null;
  created_by: string;
  created_at: string;
  modified_by: string | null;
  modified_at: string | null;
}
