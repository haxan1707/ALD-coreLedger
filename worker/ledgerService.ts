import {
  computeCaseFinancials,
  computeDailyBalanceHistory,
  computeDailyBalanceSummary,
  formatCNICDisplay,
  formatMobileDisplay,
  roundMoney,
} from '../src/shared/financialEngine.ts';
import type {
  AccountBalances,
  CasePropertyHistoryEntry,
  CaseRecord,
  ClientProfile,
  DailyBalanceHistoryRow,
  LedgerTransaction,
} from '../src/shared/types.ts';
import type { CasePropertyHistoryRow, CaseRow, ClientRow, TxRow } from './types.ts';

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

export function buildCaseRecord(
  row: CaseRow,
  includeFinancials: boolean,
  caseTransactions: LedgerTransaction[] = []
): CaseRecord {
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

  const budgetedOptionalFees =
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
        );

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
      budgetedOptionalFees,
    },
    caseTransactions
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
    budgetedOptionalFees,
    financials,
  };
}

export async function mapCaseRow(
  db: D1Database,
  row: CaseRow,
  includeFinancials: boolean
): Promise<CaseRecord> {
  if (!includeFinancials) {
    return buildCaseRecord(row, false);
  }
  const { results } = await db
    .prepare(
      `SELECT * FROM transactions WHERE case_id = ? AND status != 'DELETED' ORDER BY tx_date ASC, id ASC`
    )
    .bind(row.case_id)
    .all<TxRow>();
  return buildCaseRecord(row, true, (results || []).map(mapTxRow));
}

export async function mapCaseRows(
  db: D1Database,
  rows: CaseRow[],
  includeFinancials: boolean,
  preloadedActiveTxs?: LedgerTransaction[]
): Promise<CaseRecord[]> {
  if (!includeFinancials || rows.length === 0) {
    return rows.map((r) => buildCaseRecord(r, includeFinancials));
  }
  const activeTxs = preloadedActiveTxs ?? (await getAllActiveTransactions(db));
  const txsByCase = new Map<string, LedgerTransaction[]>();
  for (const tx of activeTxs) {
    if (!tx.caseId) continue;
    const arr = txsByCase.get(tx.caseId);
    if (arr) arr.push(tx);
    else txsByCase.set(tx.caseId, [tx]);
  }
  return rows.map((r) => buildCaseRecord(r, true, txsByCase.get(r.case_id) || []));
}

export async function getCasePropertyHistory(
  db: D1Database,
  caseId: string
): Promise<CasePropertyHistoryEntry[]> {
  const { results } = await db
    .prepare(`SELECT * FROM case_property_history WHERE case_id = ? ORDER BY id DESC`)
    .bind(caseId)
    .all<CasePropertyHistoryRow>();
  return (results || []).map((r) => ({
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

export async function getAllActiveTransactions(db: D1Database): Promise<LedgerTransaction[]> {
  const { results } = await db
    .prepare(
      `SELECT t.*, c.other_charges_description AS case_other_desc
       FROM transactions t
       LEFT JOIN cases c ON t.case_id = c.case_id
       WHERE t.status != 'DELETED'
       ORDER BY t.tx_date ASC, t.id ASC`
    )
    .all<TxRow & { case_other_desc?: string | null }>();
  return (results || []).map((r) => ({
    ...mapTxRow(r),
    otherChargesDescription:
      r.other_charges_description ||
      (r.entry_type === 'Other Charges' || r.entry_type === 'Client Payment'
        ? r.case_other_desc || null
        : null),
  }));
}

export async function getAllTransactions(
  db: D1Database,
  includeDeleted = true
): Promise<LedgerTransaction[]> {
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
  const { results } = await db
    .prepare(sql)
    .all<TxRow & { case_other_desc?: string | null }>();
  return (results || []).map((r) => ({
    ...mapTxRow(r),
    otherChargesDescription:
      r.other_charges_description ||
      (r.entry_type === 'Other Charges' || r.entry_type === 'Client Payment'
        ? r.case_other_desc || null
        : null),
  }));
}

export async function computeGlobalAccountBalances(
  db: D1Database,
  asOfDate?: string,
  preloadedActiveTxs?: LedgerTransaction[],
  preloadedCaseRows?: CaseRow[]
): Promise<AccountBalances> {
  const allTxs = preloadedActiveTxs ?? (await getAllActiveTransactions(db));
  const txs = allTxs.filter((t) => !asOfDate || t.txDate <= asOfDate);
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

  let caseRows = preloadedCaseRows;
  if (!caseRows) {
    const res = await db
      .prepare(
        `SELECT c.*, cl.client_name FROM cases c LEFT JOIN clients cl ON c.client_id = cl.client_id`
      )
      .all<CaseRow>();
    caseRows = res.results || [];
  }

  const txsByCase = new Map<string, LedgerTransaction[]>();
  for (const t of txs) {
    if (!t.caseId) continue;
    const arr = txsByCase.get(t.caseId);
    if (arr) arr.push(t);
    else txsByCase.set(t.caseId, [t]);
  }

  let totalClientOutstanding = 0;
  let aggregateCaseProfit = 0;

  for (const c of caseRows) {
    const caseTxs = txsByCase.get(c.case_id) || [];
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

export async function recomputeAndValidateCaseLedger(db: D1Database, caseId: string): Promise<void> {
  const caseRow = await db
    .prepare('SELECT case_id FROM cases WHERE case_id = ?')
    .bind(caseId)
    .first<{ case_id: string }>();
  if (!caseRow) {
    throw new Error(`Case ${caseId} not found.`);
  }

  const { results } = await db
    .prepare(
      `SELECT * FROM transactions WHERE case_id = ? AND status != 'DELETED' ORDER BY tx_date ASC, id ASC`
    )
    .bind(caseId)
    .all<TxRow>();

  const stmts: D1PreparedStatement[] = [];
  for (const row of results || []) {
    const amt = roundMoney(row.amount);
    if (row.direction === 'INCOME' && row.entry_type === 'Client Payment') {
      const accLabel = `Office ${row.payment_method}`;
      stmts.push(
        db
          .prepare(
            `UPDATE transactions
             SET client_account_portion = 0,
                 company_account_portion = 0,
                 company_account_type = NULL,
                 receivable_created = 0,
                 receivable_recovered = 0,
                 account_affected = ?
             WHERE id = ?`
          )
          .bind(accLabel, row.id)
      );
    } else if (row.direction === 'EXPENSE') {
      const paidBy =
        row.paid_by === 'CEO Account' || row.paid_by === 'Manager Account'
          ? row.paid_by
          : 'Office Account';
      const accLabel =
        paidBy === 'Office Account' ? `Office Account (${row.payment_method})` : paidBy;
      stmts.push(
        db
          .prepare(
            `UPDATE transactions
             SET client_account_portion = 0,
                 company_account_portion = ?,
                 company_account_type = ?,
                 receivable_created = 0,
                 receivable_recovered = 0,
                 account_affected = ?
             WHERE id = ?`
          )
          .bind(amt, paidBy, accLabel, row.id)
      );
    }
  }

  if (stmts.length > 0) {
    await db.batch(stmts);
  }
}

export async function syncDailyBalancesSnapshot(
  db: D1Database
): Promise<{
  days: DailyBalanceHistoryRow[];
  currentClosingBalance: number;
}> {
  const result = computeDailyBalanceHistory(await getAllActiveTransactions(db));
  const now = new Date().toISOString();

  const stmts: D1PreparedStatement[] = [db.prepare('DELETE FROM daily_balances')];
  for (const d of result.days) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO daily_balances (
            tx_date, opening_balance, closing_balance, total_receipts, total_expenses, daily_net_gain,
            cash_opening, cash_closing, bank_opening, bank_closing, transaction_count, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          d.date,
          d.openingBalance,
          d.closingBalance,
          d.totalReceipts,
          d.totalExpenses,
          0,
          d.cashOpening,
          d.cashClosing,
          d.bankOpening,
          d.bankClosing,
          d.transactionCount,
          now
        )
    );
  }

  await db.batch(stmts);
  return result;
}

export async function generateNextCaseId(db: D1Database): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `CASE-${year}-`;
  const row = await db
    .prepare(`SELECT case_id FROM cases WHERE case_id LIKE ? ORDER BY case_id DESC LIMIT 1`)
    .bind(`${prefix}%`)
    .first<{ case_id: string }>();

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

export function mapClientRow(
  row: ClientRow,
  decryptedExternalPassword?: string
): ClientProfile {
  return {
    clientId: row.client_id,
    clientName: row.client_name,
    contactNumber: row.contact_number,
    address: row.address,
    remarks: row.remarks || '',
    hasExternalPassword: Boolean(row.external_password_enc),
    ...(decryptedExternalPassword !== undefined
      ? { externalPassword: decryptedExternalPassword }
      : {}),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}
