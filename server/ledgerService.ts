import { db } from './db.ts';
import {
  computeCaseFinancials,
  computeDailyBalanceSummary,
  computeDailyGainHistory,
  formatCNICDisplay,
  formatMobileDisplay,
  roundMoney,
} from '../src/shared/financialEngine.ts';
import type {
  AccountBalances,
  CasePropertyHistoryEntry,
  CaseRecord,
  CaseStatus,
  ClientProfile,
  DailyGainHistoryRow,
  LedgerTransaction,
  PropertyChangeStatus,
} from '../src/shared/types.ts';

interface CaseRow {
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

interface CasePropertyHistoryRow {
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

interface TxRow {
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

export function mapTxRow(row: TxRow): LedgerTransaction {
  return {
    id: row.id,
    txDate: row.tx_date,
    direction: row.direction,
    entryType: row.entry_type,
    clientId: row.client_id,
    clientName: row.client_name,
    walkinName: row.walkin_name || null,
    caseId: row.case_id,
    applicationId: row.application_id,
    description: row.description,
    otherChargesDescription: row.other_charges_description,
    amount: roundMoney(row.amount),
    paidBy: row.paid_by,
    clientAccountPortion: roundMoney(row.client_account_portion),
    companyAccountPortion: roundMoney(row.company_account_portion),
    companyAccountType: row.company_account_type,
    paymentMethod: row.payment_method,
    accountAffected: row.account_affected,
    receivableCreated: roundMoney(row.receivable_created),
    receivableRecovered: roundMoney(row.receivable_recovered),
    referenceNumber: row.reference_number,
    remarks: row.remarks,
    paymentPurpose: row.payment_purpose || null,
    additionalCharges: roundMoney(row.additional_charges || 0),
    status: row.status,
    correctionDetails: row.correction_details,
    parentTxId: row.parent_tx_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
    modifiedBy: row.modified_by,
    modifiedAt: row.modified_at,
  };
}

export function mapCaseRow(row: CaseRow, includeFinancials: boolean): CaseRecord {
  const base: CaseRecord = {
    caseId: row.case_id,
    applicationId: row.application_id,
    clientId: row.client_id,
    clientName: row.client_name || '',
    referenceName: row.reference_name || '',
    referenceMobile: row.reference_mobile ? formatMobileDisplay(row.reference_mobile) : '',
    sellerName: row.seller_name || '',
    sellerCnic: row.seller_cnic ? formatCNICDisplay(row.seller_cnic) : '',
    sellerMobile: row.seller_mobile ? formatMobileDisplay(row.seller_mobile) : '',
    sellerRelation: row.seller_relation || '',
    sellerAddress: row.seller_address || '',
    purchaserName: row.purchaser_name || '',
    purchaserCnic: row.purchaser_cnic ? formatCNICDisplay(row.purchaser_cnic) : '',
    purchaserMobile: row.purchaser_mobile ? formatMobileDisplay(row.purchaser_mobile) : '',
    purchaserRelation: row.purchaser_relation || '',
    purchaserAddress: row.purchaser_address || '',
    mouza: row.mouza,
    ratePerMarla: roundMoney(row.rate_per_marla),
    totalLand: roundMoney(row.total_land),
    totalPropertyValue: roundMoney(row.total_property_value),
    sellerStatus: row.seller_status,
    purchaserStatus: row.purchaser_status,
    otherChargesDescription: row.other_charges_description || '',
    sellerGainTaxPsid: row.seller_gain_tax_psid || '',
    purchaserAdvanceTaxPsid: row.purchaser_advance_tax_psid || '',
    stampDutyNumber: row.stamp_duty_number || '',
    caseStatus: row.case_status === 'COMPLETED' ? 'COMPLETED' : 'OPEN',
    completedBy: row.completed_by || '',
    completedAt: row.completed_at || '',
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };

  if (!includeFinancials) {
    return base;
  }

  const txRows = db
    .prepare(
      `SELECT * FROM transactions WHERE case_id = ? AND status != 'DELETED' ORDER BY tx_date ASC, id ASC`
    )
    .all(row.case_id) as TxRow[];
  const txs = txRows.map(mapTxRow);

  const financials = computeCaseFinancials(
    {
      sellerGainTax: row.seller_gain_tax,
      purchaserAdvanceTax: row.purchaser_advance_tax,
      stampDuty: row.stamp_duty,
      registrationFee: row.registration_fee,
      applicationFee: row.application_fee,
      verificationFee: row.verification_fee,
      otherCharges: row.other_charges,
      originalGrandTotal: row.original_grand_total,
      budgetedOptionalFees:
        row.budgeted_optional_fees != null
          ? roundMoney(row.budgeted_optional_fees)
          : roundMoney(
              Math.max(
                0,
                row.original_grand_total -
                  row.seller_gain_tax -
                  row.purchaser_advance_tax -
                  row.stamp_duty
              )
            ),
    },
    txs
  );

  return {
    ...base,
    sellerGainTax: roundMoney(row.seller_gain_tax),
    purchaserAdvanceTax: roundMoney(row.purchaser_advance_tax),
    stampDuty: roundMoney(row.stamp_duty),
    registrationFee: roundMoney(row.registration_fee),
    applicationFee: roundMoney(row.application_fee),
    verificationFee: roundMoney(row.verification_fee),
    otherCharges: roundMoney(row.other_charges),
    originalGrandTotal: roundMoney(row.original_grand_total),
    budgetedOptionalFees:
      row.budgeted_optional_fees != null
        ? roundMoney(row.budgeted_optional_fees)
        : roundMoney(
            Math.max(
              0,
              row.original_grand_total -
                row.seller_gain_tax -
                row.purchaser_advance_tax -
                row.stamp_duty
            )
          ),
    financials,
  };
}

export function getCasePropertyHistory(caseId: string): CasePropertyHistoryEntry[] {
  const rows = db
    .prepare(`SELECT * FROM case_property_history WHERE case_id = ? ORDER BY id DESC`)
    .all(caseId) as CasePropertyHistoryRow[];
  return rows.map((r) => ({
    id: r.id,
    caseId: r.case_id,
    changeStatus: r.change_status,
    oldMouza: r.old_mouza,
    newMouza: r.new_mouza,
    oldRatePerMarla: roundMoney(r.old_rate_per_marla),
    newRatePerMarla: roundMoney(r.new_rate_per_marla),
    oldTotalLand: roundMoney(r.old_total_land),
    newTotalLand: roundMoney(r.new_total_land),
    oldTotalPropertyValue: roundMoney(r.old_total_property_value),
    newTotalPropertyValue: roundMoney(r.new_total_property_value),
    oldSellerGainTax: roundMoney(r.old_seller_gain_tax),
    newSellerGainTax: roundMoney(r.new_seller_gain_tax),
    oldPurchaserAdvanceTax: roundMoney(r.old_purchaser_advance_tax),
    newPurchaserAdvanceTax: roundMoney(r.new_purchaser_advance_tax),
    oldStampDuty: roundMoney(r.old_stamp_duty),
    newStampDuty: roundMoney(r.new_stamp_duty),
    oldGrandTotal: roundMoney(r.old_grand_total),
    newGrandTotal: roundMoney(r.new_grand_total),
    financialImpactConfirmed: Boolean(r.financial_impact_confirmed),
    reason: r.reason || '',
    requestedBy: r.requested_by,
    requestedAt: r.requested_at,
    reviewedBy: r.reviewed_by || null,
    reviewedAt: r.reviewed_at || null,
  }));
}

export function getAllActiveTransactions(): LedgerTransaction[] {
  const rows = db
    .prepare(
      `SELECT t.*, c.other_charges_description AS case_other_desc
       FROM transactions t
       LEFT JOIN cases c ON t.case_id = c.case_id
       WHERE t.status != 'DELETED'
       ORDER BY t.tx_date ASC, t.id ASC`
    )
    .all() as (TxRow & { case_other_desc?: string | null })[];
  return rows.map((r) => ({
    ...mapTxRow(r),
    otherChargesDescription:
      r.other_charges_description ||
      (r.entry_type === 'Other Charges' || r.entry_type === 'Client Payment'
        ? r.case_other_desc || null
        : null),
  }));
}

export function getAllTransactions(includeDeleted = true): LedgerTransaction[] {
  const sql = includeDeleted
    ? `SELECT t.*, c.other_charges_description AS case_other_desc
       FROM transactions t
       LEFT JOIN cases c ON t.case_id = c.case_id
       ORDER BY t.tx_date DESC, t.id DESC`
    : `SELECT t.*, c.other_charges_description AS case_other_desc
       FROM transactions t
       LEFT JOIN cases c ON t.case_id = c.case_id
       WHERE t.status != 'DELETED'
       ORDER BY t.tx_date DESC, t.id DESC`;
  const rows = db.prepare(sql).all() as (TxRow & { case_other_desc?: string | null })[];
  return rows.map((r) => ({
    ...mapTxRow(r),
    otherChargesDescription:
      r.other_charges_description ||
      (r.entry_type === 'Other Charges' || r.entry_type === 'Client Payment'
        ? r.case_other_desc || null
        : null),
  }));
}

export function computeGlobalAccountBalances(asOfDate?: string): AccountBalances {
  const txs = getAllActiveTransactions().filter((t) => !asOfDate || t.txDate <= asOfDate);
  const effectiveDate = asOfDate || '9999-12-31';
  const daily = computeDailyBalanceSummary(effectiveDate, txs);

  let ceoPayable = 0;
  let managerPayable = 0;
  let companyLevelIncome = 0;
  let companyLevelExpenses = 0;

  for (const tx of txs) {
    const amt = roundMoney(tx.amount);
    if (tx.direction === 'INCOME') {
      if (tx.entryType === 'CEO Funds Received') {
        ceoPayable = roundMoney(ceoPayable + amt);
      } else if (tx.entryType === 'Manager Funds Received') {
        managerPayable = roundMoney(managerPayable + amt);
      } else if (
        tx.entryType === 'Walking Client Income' ||
        tx.entryType === 'Filer Fee Received' ||
        tx.entryType === 'Other Company Income'
      ) {
        companyLevelIncome = roundMoney(companyLevelIncome + amt);
      }
    } else if (tx.direction === 'EXPENSE') {
      if (tx.entryType === 'CEO Repayment') {
        ceoPayable = roundMoney(Math.max(0, ceoPayable - amt));
      } else if (tx.entryType === 'Manager Repayment') {
        managerPayable = roundMoney(Math.max(0, managerPayable - amt));
      } else {
        if (tx.paidBy === 'CEO Account') {
          ceoPayable = roundMoney(ceoPayable + amt);
        } else if (tx.paidBy === 'Manager Account') {
          managerPayable = roundMoney(managerPayable + amt);
        } else if (tx.companyAccountType === 'CEO Account' && tx.companyAccountPortion > 0) {
          ceoPayable = roundMoney(ceoPayable + roundMoney(tx.companyAccountPortion));
        } else if (tx.companyAccountType === 'Manager Account' && tx.companyAccountPortion > 0) {
          managerPayable = roundMoney(managerPayable + roundMoney(tx.companyAccountPortion));
        }

        if (
          tx.entryType === 'Office Expense' ||
          tx.entryType === 'Other Expense' ||
          tx.entryType === 'Filer Fee'
        ) {
          companyLevelExpenses = roundMoney(companyLevelExpenses + amt);
        }
      }
    }
  }

  const caseRows = db
    .prepare(
      `SELECT c.*, cl.client_name FROM cases c LEFT JOIN clients cl ON c.client_id = cl.client_id`
    )
    .all() as CaseRow[];

  let totalClientOutstanding = 0;
  let aggregateCaseProfit = 0;

  for (const c of caseRows) {
    const caseTxs = txs.filter((t) => t.caseId === c.case_id);
    const fin = computeCaseFinancials(
      {
        sellerGainTax: c.seller_gain_tax,
        purchaserAdvanceTax: c.purchaser_advance_tax,
        stampDuty: c.stamp_duty,
        registrationFee: c.registration_fee,
        applicationFee: c.application_fee,
        verificationFee: c.verification_fee,
        otherCharges: c.other_charges,
        originalGrandTotal: c.original_grand_total,
        budgetedOptionalFees:
          c.budgeted_optional_fees != null
            ? roundMoney(c.budgeted_optional_fees)
            : roundMoney(
                Math.max(
                  0,
                  c.original_grand_total -
                    c.seller_gain_tax -
                    c.purchaser_advance_tax -
                    c.stamp_duty
                )
              ),
      },
      caseTxs
    );
    if (fin.clientBalance > 0) {
      totalClientOutstanding = roundMoney(totalClientOutstanding + fin.clientBalance);
    }
    aggregateCaseProfit = roundMoney(aggregateCaseProfit + fin.companyProfit);
  }

  const aggregateCompanyProfit = roundMoney(
    Math.max(0, aggregateCaseProfit + companyLevelIncome - companyLevelExpenses)
  );

  return {
    officeCash: daily.cashClosing,
    officeBank: daily.bankClosing,
    ceoPayable,
    managerPayable,
    totalClientOutstanding,
    aggregateCaseProfit,
    aggregateCompanyProfit,
  };
}

/**
 * Keeps case transaction labels clean and deterministic whenever entries are recorded,
 * corrected, or soft-deleted.
 */
export function recomputeAndValidateCaseLedger(caseId: string): void {
  const caseRow = db.prepare('SELECT * FROM cases WHERE case_id = ?').get(caseId) as
    | CaseRow
    | undefined;
  if (!caseRow) {
    throw new Error(`Case ${caseId} not found.`);
  }

  const txs = db
    .prepare(
      `SELECT * FROM transactions WHERE case_id = ? AND status != 'DELETED' ORDER BY tx_date ASC, id ASC`
    )
    .all(caseId) as TxRow[];

  const updateStmt = db.prepare(
    `UPDATE transactions
     SET client_account_portion = 0,
         company_account_portion = ?,
         company_account_type = ?,
         receivable_created = 0,
         receivable_recovered = 0,
         account_affected = ?
     WHERE id = ?`
  );

  for (const row of txs) {
    const amt = roundMoney(row.amount);
    if (row.direction === 'INCOME' && row.entry_type === 'Client Payment') {
      const accLabel = `Office ${row.payment_method}`;
      updateStmt.run(0, null, accLabel, row.id);
    } else if (row.direction === 'EXPENSE') {
      const paidBy =
        row.paid_by === 'CEO Account' || row.paid_by === 'Manager Account'
          ? row.paid_by
          : 'Office Account';
      const accLabel =
        paidBy === 'Office Account' ? `Office Account (${row.payment_method})` : paidBy;
      updateStmt.run(amt, paidBy, accLabel, row.id);
    }
  }
}

export function syncDailyBalancesSnapshot(): {
  days: DailyGainHistoryRow[];
  totalGainAllDays: number;
} {
  const result = computeDailyGainHistory(getAllActiveTransactions());
  const now = new Date().toISOString();

  db.prepare('DELETE FROM daily_balances').run();
  const insertStmt = db.prepare(
    `INSERT INTO daily_balances (
      tx_date, opening_balance, closing_balance, total_receipts, total_expenses, daily_net_gain,
      cash_opening, cash_closing, bank_opening, bank_closing, transaction_count, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const d of result.days) {
    insertStmt.run(
      d.date,
      d.openingBalance,
      d.closingBalance,
      d.totalReceipts,
      d.totalExpenses,
      d.dailyNetGain,
      d.cashOpening,
      d.cashClosing,
      d.bankOpening,
      d.bankClosing,
      d.transactionCount,
      now
    );
  }

  return result;
}

export function generateNextCaseId(): string {
  const year = new Date().getFullYear();
  const prefix = `CASE-${year}-`;
  const row = db
    .prepare(
      `SELECT case_id FROM cases WHERE case_id LIKE ? ORDER BY case_id DESC LIMIT 1`
    )
    .get(`${prefix}%`) as { case_id: string } | undefined;

  let nextNum = 1;
  if (row) {
    const tail = row.case_id.slice(prefix.length);
    const parsed = parseInt(tail, 10);
    if (Number.isFinite(parsed)) {
      nextNum = parsed + 1;
    }
  }
  return `${prefix}${String(nextNum).padStart(4, '0')}`;
}

export function mapClientRow(row: {
  client_id: string;
  client_name: string;
  contact_number: string;
  address: string;
  remarks: string;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
}): ClientProfile {
  return {
    clientId: row.client_id,
    clientName: row.client_name,
    contactNumber: row.contact_number,
    address: row.address,
    remarks: row.remarks || '',
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}
