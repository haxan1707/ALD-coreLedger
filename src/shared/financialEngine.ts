import type {
  CaseFinancialSummary,
  CaseRecord,
  CaseValuationInput,
  CaseValuationResult,
  ClientOutstandingCaseRow,
  ClientOutstandingClientGroup,
  ClientOutstandingReport,
  DailyBalanceHistoryRow,
  DailyBalanceSummary,
  ExpenseType,
  FilerStatus,
  LedgerTransaction,
  ModuleKey,
  PermissionsMap,
} from './types.ts';

export const CNIC_REGEX = /^\d{5}-\d{7}-\d$/;
export const MOBILE_REGEX = /^03\d{2}-\d{7}$/;

export function roundMoney(value: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round((num + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function normalizeDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '');
}

export function isValidCNIC(cnic: string): boolean {
  const trimmed = String(cnic || '').trim();
  return CNIC_REGEX.test(trimmed);
}

export function isValidPakistaniMobile(mobile: string): boolean {
  const trimmed = String(mobile || '').trim();
  return MOBILE_REGEX.test(trimmed);
}

export function formatCNICInput(raw: string): string {
  const digits = normalizeDigits(raw).slice(0, 13);
  if (digits.length <= 5) return digits;
  if (digits.length <= 12) return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
}

export function formatCNICDisplay(raw: string): string {
  const digits = normalizeDigits(raw);
  if (digits.length === 13) {
    return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
  }
  return String(raw || '').trim();
}

export function formatMobileInput(raw: string): string {
  const digits = normalizeDigits(raw).slice(0, 11);
  if (digits.length <= 4) return digits;
  return `${digits.slice(0, 4)}-${digits.slice(4)}`;
}

export function formatMobileDisplay(raw: string): string {
  const digits = normalizeDigits(raw);
  if (digits.length === 11) {
    return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  }
  return String(raw || '').trim();
}

export function formatCurrency(amount: number): string {
  const safe = roundMoney(amount);
  return new Intl.NumberFormat('en-PK', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function calculateCaseValuation(input: CaseValuationInput): CaseValuationResult {
  const ratePerMarla = Math.max(0, Number(input.ratePerMarla) || 0);
  const totalLand = Math.max(0, Number(input.totalLand) || 0);
  const totalPropertyValue = roundMoney(ratePerMarla * totalLand);

  const sellerRate = input.sellerStatus === 'Filer' ? 0.0275 : 0.115;
  const purchaserRate = input.purchaserStatus === 'Filer' ? 0.0125 : 0.105;

  const sellerGainTax = roundMoney(totalPropertyValue * sellerRate);
  const purchaserAdvanceTax = roundMoney(totalPropertyValue * purchaserRate);
  const stampDuty = roundMoney(totalPropertyValue / 100);

  const registrationFee = roundMoney(Math.max(0, Number(input.registrationFee) || 0));
  const applicationFee = roundMoney(Math.max(0, Number(input.applicationFee) || 0));
  const verificationFee = roundMoney(Math.max(0, Number(input.verificationFee) || 0));
  const otherCharges = roundMoney(Math.max(0, Number(input.otherCharges) || 0));

  const grandTotal = roundMoney(
    sellerGainTax +
      purchaserAdvanceTax +
      stampDuty +
      registrationFee +
      applicationFee +
      verificationFee +
      otherCharges
  );

  return {
    totalPropertyValue,
    sellerGainTax,
    purchaserAdvanceTax,
    stampDuty,
    registrationFee,
    applicationFee,
    verificationFee,
    otherCharges,
    grandTotal,
  };
}

export interface PropertyChangeImpact {
  hasChanges: boolean;
  hasFinancialImpact: boolean;
  mouzaChanged: boolean;
  oldPropertyValue: number;
  newPropertyValue: number;
  propertyValueDelta: number;
  oldSellerGainTax: number;
  newSellerGainTax: number;
  sellerGainTaxDelta: number;
  oldPurchaserAdvanceTax: number;
  newPurchaserAdvanceTax: number;
  purchaserAdvanceTaxDelta: number;
  oldStampDuty: number;
  newStampDuty: number;
  stampDutyDelta: number;
  oldGrandTotal: number;
  newGrandTotal: number;
  grandTotalDelta: number;
  clientPaid: number;
  oldClientBalance: number;
  newClientBalance: number;
  warnings: string[];
}

export function calculatePropertyChangeImpact(params: {
  oldMouza: string;
  oldRatePerMarla: number;
  oldTotalLand: number;
  oldTotalPropertyValue: number;
  oldSellerGainTax: number;
  oldPurchaserAdvanceTax: number;
  oldStampDuty: number;
  oldGrandTotal: number;
  newMouza: string;
  newRatePerMarla: number;
  newTotalLand: number;
  sellerStatus: FilerStatus;
  purchaserStatus: FilerStatus;
  registrationFee?: number;
  applicationFee?: number;
  verificationFee?: number;
  otherCharges?: number;
  financials?: Pick<
    CaseFinancialSummary,
    'clientPaid' | 'gainTaxPaid' | 'advanceTaxPaid' | 'stampDutyPaid'
  > | null;
}): PropertyChangeImpact {
  const oldMouza = String(params.oldMouza || '').trim();
  const newMouza = String(params.newMouza || '').trim();
  const oldRate = roundMoney(params.oldRatePerMarla);
  const oldLand = roundMoney(params.oldTotalLand);
  const newRate = roundMoney(params.newRatePerMarla);
  const newLand = roundMoney(params.newTotalLand);

  const recalc = calculateCaseValuation({
    ratePerMarla: newRate,
    totalLand: newLand,
    sellerStatus: params.sellerStatus,
    purchaserStatus: params.purchaserStatus,
    registrationFee: params.registrationFee,
    applicationFee: params.applicationFee,
    verificationFee: params.verificationFee,
    otherCharges: params.otherCharges,
  });

  const oldPropertyValue = roundMoney(params.oldTotalPropertyValue);
  const oldSellerGainTax = roundMoney(params.oldSellerGainTax);
  const oldPurchaserAdvanceTax = roundMoney(params.oldPurchaserAdvanceTax);
  const oldStampDuty = roundMoney(params.oldStampDuty);
  const oldGrandTotal = roundMoney(params.oldGrandTotal);

  const propertyValueDelta = roundMoney(recalc.totalPropertyValue - oldPropertyValue);
  const sellerGainTaxDelta = roundMoney(recalc.sellerGainTax - oldSellerGainTax);
  const purchaserAdvanceTaxDelta = roundMoney(recalc.purchaserAdvanceTax - oldPurchaserAdvanceTax);
  const stampDutyDelta = roundMoney(recalc.stampDuty - oldStampDuty);
  const grandTotalDelta = roundMoney(recalc.grandTotal - oldGrandTotal);

  const mouzaChanged = oldMouza !== newMouza;
  const hasFinancialImpact =
    Math.abs(propertyValueDelta) > 0.001 ||
    Math.abs(sellerGainTaxDelta) > 0.001 ||
    Math.abs(purchaserAdvanceTaxDelta) > 0.001 ||
    Math.abs(stampDutyDelta) > 0.001 ||
    Math.abs(grandTotalDelta) > 0.001;

  const hasChanges =
    mouzaChanged ||
    Math.abs(newRate - oldRate) > 0.001 ||
    Math.abs(newLand - oldLand) > 0.001 ||
    hasFinancialImpact;

  const clientPaid = roundMoney(params.financials?.clientPaid || 0);
  const oldClientBalance = roundMoney(oldGrandTotal - clientPaid);
  const newClientBalance = roundMoney(recalc.grandTotal - clientPaid);

  const warnings: string[] = [];
  if (params.financials) {
    if (params.financials.gainTaxPaid > recalc.sellerGainTax + 0.001) {
      warnings.push(
        `Seller Gain Tax already paid (PKR ${formatCurrency(
          params.financials.gainTaxPaid
        )}) exceeds recalculated tax (PKR ${formatCurrency(recalc.sellerGainTax)}).`
      );
    }
    if (params.financials.advanceTaxPaid > recalc.purchaserAdvanceTax + 0.001) {
      warnings.push(
        `Purchaser Advance Tax already paid (PKR ${formatCurrency(
          params.financials.advanceTaxPaid
        )}) exceeds recalculated tax (PKR ${formatCurrency(recalc.purchaserAdvanceTax)}).`
      );
    }
    if (params.financials.stampDutyPaid > recalc.stampDuty + 0.001) {
      warnings.push(
        `Stamp Duty already paid (PKR ${formatCurrency(
          params.financials.stampDutyPaid
        )}) exceeds recalculated duty (PKR ${formatCurrency(recalc.stampDuty)}).`
      );
    }
    if (clientPaid > recalc.grandTotal + 0.001) {
      warnings.push(
        `Client Paid (PKR ${formatCurrency(
          clientPaid
        )}) exceeds recalculated Grand Total (PKR ${formatCurrency(recalc.grandTotal)}).`
      );
    }
  }

  return {
    hasChanges,
    hasFinancialImpact,
    mouzaChanged,
    oldPropertyValue,
    newPropertyValue: recalc.totalPropertyValue,
    propertyValueDelta,
    oldSellerGainTax,
    newSellerGainTax: recalc.sellerGainTax,
    sellerGainTaxDelta,
    oldPurchaserAdvanceTax,
    newPurchaserAdvanceTax: recalc.purchaserAdvanceTax,
    purchaserAdvanceTaxDelta,
    oldStampDuty,
    newStampDuty: recalc.stampDuty,
    stampDutyDelta,
    oldGrandTotal,
    newGrandTotal: recalc.grandTotal,
    grandTotalDelta,
    clientPaid,
    oldClientBalance,
    newClientBalance,
    warnings,
  };
}

export interface CaseBudgetInput {
  sellerGainTax: number;
  purchaserAdvanceTax: number;
  stampDuty: number;
  registrationFee: number;
  applicationFee: number;
  verificationFee: number;
  otherCharges: number;
  originalGrandTotal: number;
  budgetedOptionalFees?: number;
}

export function validateOfficeAccountBalance(params: {
  paidBy: 'Office Account' | 'CEO Account' | 'Manager Account';
  paymentMethod: 'Cash' | 'Bank' | 'Direct';
  amount: number;
  availableCash: number;
  availableBank: number;
}): { ok: true } | { ok: false; error: string } {
  const cleanAmt = roundMoney(params.amount);
  if (cleanAmt <= 0) {
    return { ok: false, error: 'Expense amount must be greater than zero.' };
  }
  if (params.paidBy !== 'Office Account') {
    return { ok: true };
  }
  if (params.paymentMethod === 'Cash') {
    const avail = roundMoney(params.availableCash);
    if (cleanAmt > avail + 0.001) {
      return {
        ok: false,
        error: `Insufficient Office Cash balance. Available: PKR ${formatCurrency(
          avail
        )}, Required: PKR ${formatCurrency(cleanAmt)}.`,
      };
    }
  } else if (params.paymentMethod === 'Bank') {
    const avail = roundMoney(params.availableBank);
    if (cleanAmt > avail + 0.001) {
      return {
        ok: false,
        error: `Insufficient Office Bank balance. Available: PKR ${formatCurrency(
          avail
        )}, Required: PKR ${formatCurrency(cleanAmt)}.`,
      };
    }
  }
  return { ok: true };
}

export interface CaseChargePayableInfo {
  entryType: ExpenseType;
  isMandatoryTax: boolean;
  hasRecordedBudget: boolean;
  recordedAmount: number;
  alreadyPaid: number;
  remainingBalance: number;
  isFullyPaid: boolean;
}

export function getCaseChargePayableInfo(
  caseRecord: Pick<
    CaseRecord,
    | 'sellerGainTax'
    | 'purchaserAdvanceTax'
    | 'stampDuty'
    | 'registrationFee'
    | 'applicationFee'
    | 'verificationFee'
    | 'otherCharges'
    | 'financials'
  >,
  entryType: ExpenseType
): CaseChargePayableInfo | null {
  const fin = caseRecord.financials;

  switch (entryType) {
    case 'Gain Tax': {
      const recordedAmount = roundMoney(caseRecord.sellerGainTax || 0);
      const alreadyPaid = roundMoney(fin?.gainTaxPaid || 0);
      const remainingBalance = roundMoney(Math.max(0, recordedAmount - alreadyPaid));
      return {
        entryType,
        isMandatoryTax: true,
        hasRecordedBudget: true,
        recordedAmount,
        alreadyPaid,
        remainingBalance,
        isFullyPaid: remainingBalance <= 0,
      };
    }
    case 'Advance Tax': {
      const recordedAmount = roundMoney(caseRecord.purchaserAdvanceTax || 0);
      const alreadyPaid = roundMoney(fin?.advanceTaxPaid || 0);
      const remainingBalance = roundMoney(Math.max(0, recordedAmount - alreadyPaid));
      return {
        entryType,
        isMandatoryTax: true,
        hasRecordedBudget: true,
        recordedAmount,
        alreadyPaid,
        remainingBalance,
        isFullyPaid: remainingBalance <= 0,
      };
    }
    case 'Stamp Duty': {
      const recordedAmount = roundMoney(caseRecord.stampDuty || 0);
      const alreadyPaid = roundMoney(fin?.stampDutyPaid || 0);
      const remainingBalance = roundMoney(Math.max(0, recordedAmount - alreadyPaid));
      return {
        entryType,
        isMandatoryTax: true,
        hasRecordedBudget: true,
        recordedAmount,
        alreadyPaid,
        remainingBalance,
        isFullyPaid: remainingBalance <= 0,
      };
    }
    case 'Registration Fee': {
      const recordedAmount = roundMoney(caseRecord.registrationFee || 0);
      const alreadyPaid = roundMoney(fin?.registrationFeePaid || 0);
      const remainingBalance = roundMoney(Math.max(0, recordedAmount - alreadyPaid));
      return {
        entryType,
        isMandatoryTax: false,
        hasRecordedBudget: recordedAmount > 0,
        recordedAmount,
        alreadyPaid,
        remainingBalance,
        isFullyPaid: recordedAmount > 0 && remainingBalance <= 0,
      };
    }
    case 'Application Fee': {
      const recordedAmount = roundMoney(caseRecord.applicationFee || 0);
      const alreadyPaid = roundMoney(fin?.applicationFeePaid || 0);
      const remainingBalance = roundMoney(Math.max(0, recordedAmount - alreadyPaid));
      return {
        entryType,
        isMandatoryTax: false,
        hasRecordedBudget: recordedAmount > 0,
        recordedAmount,
        alreadyPaid,
        remainingBalance,
        isFullyPaid: recordedAmount > 0 && remainingBalance <= 0,
      };
    }
    case 'Verification Fee': {
      const recordedAmount = roundMoney(caseRecord.verificationFee || 0);
      const alreadyPaid = roundMoney(fin?.verificationFeePaid || 0);
      const remainingBalance = roundMoney(Math.max(0, recordedAmount - alreadyPaid));
      return {
        entryType,
        isMandatoryTax: false,
        hasRecordedBudget: recordedAmount > 0,
        recordedAmount,
        alreadyPaid,
        remainingBalance,
        isFullyPaid: recordedAmount > 0 && remainingBalance <= 0,
      };
    }
    case 'Other Charges': {
      const recordedAmount = roundMoney(caseRecord.otherCharges || 0);
      const alreadyPaid = roundMoney(fin?.otherChargesPaid || 0);
      const remainingBalance = roundMoney(Math.max(0, recordedAmount - alreadyPaid));
      return {
        entryType,
        isMandatoryTax: false,
        hasRecordedBudget: recordedAmount > 0,
        recordedAmount,
        alreadyPaid,
        remainingBalance,
        isFullyPaid: recordedAmount > 0 && remainingBalance <= 0,
      };
    }
    default:
      return null;
  }
}

export function validateCaseChargePayment(params: {
  payableInfo: CaseChargePayableInfo;
  amount: number;
  isAdmin: boolean;
  authorizedAdjustment?: boolean;
  adjustmentReason?: string;
}): { ok: true; isAdjustment: boolean } | { ok: false; error: string } {
  const cleanAmt = roundMoney(params.amount);
  const { payableInfo, isAdmin } = params;
  const wantsAdjustment = Boolean(params.authorizedAdjustment);
  const cleanReason = String(params.adjustmentReason || '').trim();

  if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
    if (payableInfo.isMandatoryTax && payableInfo.isFullyPaid && !wantsAdjustment) {
      return {
        ok: false,
        error: `${payableInfo.entryType} is already fully paid (PKR ${formatCurrency(
          payableInfo.alreadyPaid
        )} of PKR ${formatCurrency(payableInfo.recordedAmount)}). No balance is due.`,
      };
    }
    return { ok: false, error: 'Amount must be greater than zero.' };
  }

  if (wantsAdjustment && !isAdmin) {
    return {
      ok: false,
      error: 'Only an Administrator can authorize a tax or fee adjustment.',
    };
  }

  if (payableInfo.isMandatoryTax) {
    if (payableInfo.isFullyPaid) {
      if (!isAdmin || !wantsAdjustment) {
        return {
          ok: false,
          error: `${payableInfo.entryType} is already fully paid (PKR ${formatCurrency(
            payableInfo.alreadyPaid
          )} of PKR ${formatCurrency(
            payableInfo.recordedAmount
          )}). No balance is due unless an Administrator records an authorized correction.`,
        };
      }
      if (!cleanReason) {
        return {
          ok: false,
          error: 'An adjustment reason is required for an authorized correction on a fully paid tax.',
        };
      }
      return { ok: true, isAdjustment: true };
    }

    if (cleanAmt > payableInfo.remainingBalance + 0.001) {
      if (!isAdmin || !wantsAdjustment) {
        return {
          ok: false,
          error: `Amount (PKR ${formatCurrency(
            cleanAmt
          )}) exceeds remaining unpaid ${payableInfo.entryType} balance of PKR ${formatCurrency(
            payableInfo.remainingBalance
          )}. Only an Administrator can record an authorized adjustment.`,
        };
      }
      if (!cleanReason) {
        return {
          ok: false,
          error:
            'An adjustment reason is required when adjusting payment above the remaining unpaid balance.',
        };
      }
      return { ok: true, isAdjustment: true };
    }
  }

  if (wantsAdjustment && !cleanReason) {
    return {
      ok: false,
      error: 'An adjustment reason is required when authorized adjustment is enabled.',
    };
  }

  return { ok: true, isAdjustment: wantsAdjustment };
}

export function computeCaseFinancials(
  caseBudget: CaseBudgetInput,
  transactions: LedgerTransaction[]
): CaseFinancialSummary {
  const active = transactions
    .filter((t) => t.status !== 'DELETED')
    .sort((a, b) => {
      if (a.txDate !== b.txDate) return a.txDate.localeCompare(b.txDate);
      return a.id - b.id;
    });

  let rawOriginalPaid = 0;
  let rawAdditionalPaid = 0;
  let totalExpensesPaid = 0;
  let additionalClientExpenses = 0;
  let budgetedOptionalPaid = 0;

  let gainTaxPaid = 0;
  let advanceTaxPaid = 0;
  let stampDutyPaid = 0;
  let registrationFeePaid = 0;
  let applicationFeePaid = 0;
  let verificationFeePaid = 0;
  let otherChargesPaid = 0;

  for (const tx of active) {
    if (tx.direction === 'INCOME' && tx.entryType === 'Client Payment') {
      const amt = roundMoney(tx.amount);
      if (tx.paymentPurpose === 'ADDITIONAL_EXPENSE') {
        rawAdditionalPaid = roundMoney(rawAdditionalPaid + amt);
      } else {
        rawOriginalPaid = roundMoney(rawOriginalPaid + amt);
      }
    } else if (tx.direction === 'EXPENSE') {
      const amt = roundMoney(tx.amount);
      const isAdditionalExpense = tx.paymentPurpose === 'ADDITIONAL_EXPENSE';
      switch (tx.entryType) {
        case 'Gain Tax':
          gainTaxPaid = roundMoney(gainTaxPaid + amt);
          totalExpensesPaid = roundMoney(totalExpensesPaid + amt);
          break;
        case 'Advance Tax':
          advanceTaxPaid = roundMoney(advanceTaxPaid + amt);
          totalExpensesPaid = roundMoney(totalExpensesPaid + amt);
          break;
        case 'Stamp Duty': {
          const extraCharges = roundMoney(Math.max(0, tx.additionalCharges || 0));
          const baseStampDuty = roundMoney(Math.max(0, amt - extraCharges));
          stampDutyPaid = roundMoney(stampDutyPaid + baseStampDuty);
          totalExpensesPaid = roundMoney(totalExpensesPaid + amt);
          if (extraCharges > 0) {
            additionalClientExpenses = roundMoney(additionalClientExpenses + extraCharges);
          }
          break;
        }
        case 'Registration Fee':
          registrationFeePaid = roundMoney(registrationFeePaid + amt);
          totalExpensesPaid = roundMoney(totalExpensesPaid + amt);
          if (isAdditionalExpense) {
            additionalClientExpenses = roundMoney(additionalClientExpenses + amt);
          } else {
            budgetedOptionalPaid = roundMoney(budgetedOptionalPaid + amt);
          }
          break;
        case 'Application Fee':
          applicationFeePaid = roundMoney(applicationFeePaid + amt);
          totalExpensesPaid = roundMoney(totalExpensesPaid + amt);
          if (isAdditionalExpense) {
            additionalClientExpenses = roundMoney(additionalClientExpenses + amt);
          } else {
            budgetedOptionalPaid = roundMoney(budgetedOptionalPaid + amt);
          }
          break;
        case 'Verification Fee':
          verificationFeePaid = roundMoney(verificationFeePaid + amt);
          totalExpensesPaid = roundMoney(totalExpensesPaid + amt);
          if (isAdditionalExpense) {
            additionalClientExpenses = roundMoney(additionalClientExpenses + amt);
          } else {
            budgetedOptionalPaid = roundMoney(budgetedOptionalPaid + amt);
          }
          break;
        case 'Other Charges':
          otherChargesPaid = roundMoney(otherChargesPaid + amt);
          totalExpensesPaid = roundMoney(totalExpensesPaid + amt);
          if (isAdditionalExpense) {
            additionalClientExpenses = roundMoney(additionalClientExpenses + amt);
          } else {
            budgetedOptionalPaid = roundMoney(budgetedOptionalPaid + amt);
          }
          break;
        default:
          break;
      }
    }
  }

  const allMandatoryTaxesPaid =
    gainTaxPaid + 0.001 >= caseBudget.sellerGainTax &&
    advanceTaxPaid + 0.001 >= caseBudget.purchaserAdvanceTax &&
    stampDutyPaid + 0.001 >= caseBudget.stampDuty;

  const originalGrandTotal = roundMoney(caseBudget.originalGrandTotal);
  const excessOriginal = roundMoney(Math.max(0, rawOriginalPaid - originalGrandTotal));
  const unsettledAdditional = roundMoney(Math.max(0, additionalClientExpenses - rawAdditionalPaid));
  const overflowAppliedToAdditional = roundMoney(Math.min(excessOriginal, unsettledAdditional));

  const originalClientPaid = roundMoney(rawOriginalPaid - overflowAppliedToAdditional);
  const additionalExpensePaid = roundMoney(rawAdditionalPaid + overflowAppliedToAdditional);

  const originalClientBalance = roundMoney(originalGrandTotal - originalClientPaid);
  const additionalExpenseBalance = roundMoney(additionalClientExpenses - additionalExpensePaid);

  const clientPaid = roundMoney(originalClientPaid + additionalExpensePaid);
  const clientBalance = roundMoney(originalClientBalance + additionalExpenseBalance);
  const fullGrandTotalPaid = originalClientPaid + 0.001 >= originalGrandTotal;

  // Section 16: Recognize case profit ONLY when ALL 3 mandatory taxes are fully paid
  // AND Client has paid the full Original Grand Total.
  // Additional Client Expenses billed outside Original Grand Total do not reduce initial profit
  // and their reimbursements do not double-count profit.
  let companyProfit = 0;
  if (allMandatoryTaxesPaid && fullGrandTotalPaid) {
    const initialProfit = roundMoney(
      originalGrandTotal -
        caseBudget.sellerGainTax -
        caseBudget.purchaserAdvanceTax -
        caseBudget.stampDuty
    );
    const mandatoryOverpayment = roundMoney(
      Math.max(0, gainTaxPaid - caseBudget.sellerGainTax) +
        Math.max(0, advanceTaxPaid - caseBudget.purchaserAdvanceTax) +
        Math.max(0, stampDutyPaid - caseBudget.stampDuty)
    );
    companyProfit = roundMoney(Math.max(0, initialProfit - budgetedOptionalPaid - mandatoryOverpayment));
  }

  return {
    originalGrandTotal,
    latestGrandTotal: originalGrandTotal,
    originalClientPaid,
    originalClientBalance,
    additionalClientExpenses,
    additionalExpensePaid,
    additionalExpenseBalance,
    clientPaid,
    clientBalance,
    totalExpensesPaid,
    companyProfit,
    gainTaxPaid,
    advanceTaxPaid,
    stampDutyPaid,
    registrationFeePaid,
    applicationFeePaid,
    verificationFeePaid,
    otherChargesPaid,
    allMandatoryTaxesPaid,
    fullGrandTotalPaid,
  };
}

export const EXPENSE_CATEGORY_ORDER: ExpenseType[] = [
  'Gain Tax',
  'Advance Tax',
  'Stamp Duty',
  'Registration Fee',
  'Verification Fee',
  'Application Fee',
  'Other Charges',
  'Filer Fee',
  'Office Expense',
  'Other Expense',
  'CEO Repayment',
  'Manager Repayment',
  'Deposit to CEO',
];

export function isNonCompanyFundingIncome(entryType: string): boolean {
  return entryType === 'CEO Funds Received' || entryType === 'Manager Funds Received';
}

export function getOfficeExpensePortion(tx: LedgerTransaction): number {
  if (tx.direction !== 'EXPENSE') return 0;
  const amt = roundMoney(tx.amount);
  if (tx.paidBy === 'Office Account' || !tx.paidBy) {
    return amt;
  }
  if (tx.paidBy === 'CEO Account' || tx.paidBy === 'Manager Account') {
    return 0;
  }
  const clientPortion = roundMoney(tx.clientAccountPortion || 0);
  const officeDirectPortion =
    tx.companyAccountType === 'Office Account' ? roundMoney(tx.companyAccountPortion || 0) : 0;
  return roundMoney(clientPortion + officeDirectPortion);
}

export function computeDailyBalanceSummary(
  targetDate: string,
  allTransactions: LedgerTransaction[]
): DailyBalanceSummary {
  const active = allTransactions
    .filter((t) => t.status !== 'DELETED' && t.txDate <= targetDate)
    .sort((a, b) => {
      if (a.txDate !== b.txDate) return a.txDate.localeCompare(b.txDate);
      return a.id - b.id;
    });

  let cashRunning = 0;
  let bankRunning = 0;
  let receiptClosingRunning = 0;

  let cashReceiptsToday = 0;
  let bankReceiptsToday = 0;
  let cashPaymentsToday = 0;
  let bankPaymentsToday = 0;
  let cashTransfersInToday = 0;
  let cashTransfersOutToday = 0;
  let bankTransfersInToday = 0;
  let bankTransfersOutToday = 0;
  let companyIncomeToday = 0;
  let ceoFundingCashToday = 0;
  let ceoFundingBankToday = 0;

  let cashOpening = 0;
  let bankOpening = 0;
  let receiptOpening = 0;
  let openingCaptured = false;

  for (const tx of active) {
    if (!openingCaptured && tx.txDate === targetDate) {
      cashOpening = roundMoney(cashRunning);
      bankOpening = roundMoney(bankRunning);
      receiptOpening = roundMoney(receiptClosingRunning);
      openingCaptured = true;
    }

    const isToday = tx.txDate === targetDate;
    const amt = roundMoney(tx.amount);

    if (tx.direction === 'INCOME') {
      if (tx.paymentMethod === 'Cash') {
        cashRunning = roundMoney(cashRunning + amt);
        if (isToday) cashReceiptsToday = roundMoney(cashReceiptsToday + amt);
      } else if (tx.paymentMethod === 'Bank') {
        bankRunning = roundMoney(bankRunning + amt);
        if (isToday) bankReceiptsToday = roundMoney(bankReceiptsToday + amt);
      }

      if (isNonCompanyFundingIncome(tx.entryType)) {
        if (isToday && tx.entryType === 'CEO Funds Received') {
          if (tx.paymentMethod === 'Cash') ceoFundingCashToday = roundMoney(ceoFundingCashToday + amt);
          else if (tx.paymentMethod === 'Bank') ceoFundingBankToday = roundMoney(ceoFundingBankToday + amt);
        }
      } else {
        receiptClosingRunning = roundMoney(receiptClosingRunning + amt);
        if (isToday) {
          companyIncomeToday = roundMoney(companyIncomeToday + amt);
        }
      }
    } else if (tx.direction === 'EXPENSE') {
      const officePortion = getOfficeExpensePortion(tx);

      if (officePortion > 0) {
        receiptClosingRunning = roundMoney(receiptClosingRunning - officePortion);
        if (tx.paymentMethod === 'Cash') {
          cashRunning = roundMoney(cashRunning - officePortion);
          if (isToday) cashPaymentsToday = roundMoney(cashPaymentsToday + officePortion);
        } else if (tx.paymentMethod === 'Bank') {
          bankRunning = roundMoney(bankRunning - officePortion);
          if (isToday) bankPaymentsToday = roundMoney(bankPaymentsToday + officePortion);
        }
      }
    } else if (tx.direction === 'TRANSFER') {
      if (tx.entryType === 'Cash to Bank') {
        cashRunning = roundMoney(cashRunning - amt);
        bankRunning = roundMoney(bankRunning + amt);
        if (isToday) {
          cashTransfersOutToday = roundMoney(cashTransfersOutToday + amt);
          bankTransfersInToday = roundMoney(bankTransfersInToday + amt);
        }
      } else if (tx.entryType === 'Bank to Cash') {
        bankRunning = roundMoney(bankRunning - amt);
        cashRunning = roundMoney(cashRunning + amt);
        if (isToday) {
          bankTransfersOutToday = roundMoney(bankTransfersOutToday + amt);
          cashTransfersInToday = roundMoney(cashTransfersInToday + amt);
        }
      }
    }
  }

  if (!openingCaptured) {
    cashOpening = roundMoney(cashRunning);
    bankOpening = roundMoney(bankRunning);
    receiptOpening = roundMoney(receiptClosingRunning);
  }

  const cashClosing = roundMoney(
    cashOpening + cashReceiptsToday + cashTransfersInToday - cashPaymentsToday - cashTransfersOutToday
  );
  const bankClosing = roundMoney(
    bankOpening + bankReceiptsToday + bankTransfersInToday - bankPaymentsToday - bankTransfersOutToday
  );

  const openingBalance = roundMoney(receiptOpening);
  const totalReceipts = roundMoney(companyIncomeToday);
  const totalPayments = roundMoney(cashPaymentsToday + bankPaymentsToday);
  const closingBalance = roundMoney(openingBalance + totalReceipts - totalPayments);
  const ceoFundingTotal = roundMoney(ceoFundingCashToday + ceoFundingBankToday);

  return {
    date: targetDate,
    previousDayClosing: openingBalance,
    openingBalance,
    totalReceipts,
    totalPayments,
    closingBalance,
    ceoFundingCash: ceoFundingCashToday,
    ceoFundingBank: ceoFundingBankToday,
    ceoFundingTotal,
    cashOpening,
    cashReceipts: cashReceiptsToday,
    cashPayments: cashPaymentsToday,
    cashTransfersIn: cashTransfersInToday,
    cashTransfersOut: cashTransfersOutToday,
    cashClosing,
    bankOpening,
    bankReceipts: bankReceiptsToday,
    bankPayments: bankPaymentsToday,
    bankTransfersIn: bankTransfersInToday,
    bankTransfersOut: bankTransfersOutToday,
    bankClosing,
  };
}

export function computeDailyBalanceHistory(allTransactions: LedgerTransaction[]): {
  days: DailyBalanceHistoryRow[];
  currentClosingBalance: number;
} {
  const active = allTransactions
    .filter((t) => t.status !== 'DELETED')
    .sort((a, b) => {
      if (a.txDate !== b.txDate) return a.txDate.localeCompare(b.txDate);
      return a.id - b.id;
    });

  if (active.length === 0) {
    return { days: [], currentClosingBalance: 0 };
  }

  const days: DailyBalanceHistoryRow[] = [];
  let cashRunning = 0;
  let bankRunning = 0;
  let receiptClosingRunning = 0;

  let i = 0;
  while (i < active.length) {
    const date = active[i].txDate;
    const cashOpening = roundMoney(cashRunning);
    const bankOpening = roundMoney(bankRunning);
    const openingBalance = roundMoney(receiptClosingRunning);

    let companyIncome = 0;
    let ceoFundingTotal = 0;
    let cashPayments = 0;
    let bankPayments = 0;
    let txCount = 0;

    while (i < active.length && active[i].txDate === date) {
      const tx = active[i];
      const amt = roundMoney(tx.amount);
      txCount += 1;

      if (tx.direction === 'INCOME') {
        if (tx.paymentMethod === 'Cash') {
          cashRunning = roundMoney(cashRunning + amt);
        } else if (tx.paymentMethod === 'Bank') {
          bankRunning = roundMoney(bankRunning + amt);
        }

        if (isNonCompanyFundingIncome(tx.entryType)) {
          if (tx.entryType === 'CEO Funds Received') {
            ceoFundingTotal = roundMoney(ceoFundingTotal + amt);
          }
        } else {
          receiptClosingRunning = roundMoney(receiptClosingRunning + amt);
          companyIncome = roundMoney(companyIncome + amt);
        }
      } else if (tx.direction === 'EXPENSE') {
        const officePortion = getOfficeExpensePortion(tx);

        if (officePortion > 0) {
          receiptClosingRunning = roundMoney(receiptClosingRunning - officePortion);
          if (tx.paymentMethod === 'Cash') {
            cashRunning = roundMoney(cashRunning - officePortion);
            cashPayments = roundMoney(cashPayments + officePortion);
          } else if (tx.paymentMethod === 'Bank') {
            bankRunning = roundMoney(bankRunning - officePortion);
            bankPayments = roundMoney(bankPayments + officePortion);
          }
        }
      } else if (tx.direction === 'TRANSFER') {
        if (tx.entryType === 'Cash to Bank') {
          cashRunning = roundMoney(cashRunning - amt);
          bankRunning = roundMoney(bankRunning + amt);
        } else if (tx.entryType === 'Bank to Cash') {
          bankRunning = roundMoney(bankRunning - amt);
          cashRunning = roundMoney(cashRunning + amt);
        }
      }

      i += 1;
    }

    const cashClosing = roundMoney(cashRunning);
    const bankClosing = roundMoney(bankRunning);
    const totalReceipts = roundMoney(companyIncome);
    const totalExpenses = roundMoney(cashPayments + bankPayments);
    const closingBalance = roundMoney(openingBalance + totalReceipts - totalExpenses);

    days.push({
      date,
      openingBalance,
      closingBalance,
      totalReceipts,
      totalExpenses,
      ceoFundingTotal,
      cashOpening,
      cashClosing,
      bankOpening,
      bankClosing,
      transactionCount: txCount,
    });
  }

  return { days, currentClosingBalance: roundMoney(receiptClosingRunning) };
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function computeClientOutstandingReceipt(params: {
  asOfDate: string;
  utcToday?: string;
  cases: Array<
    Pick<
      CaseRecord,
      | 'caseId'
      | 'applicationId'
      | 'clientId'
      | 'clientName'
      | 'mouza'
      | 'caseStatus'
      | 'createdAt'
      | 'completedAt'
      | 'sellerGainTax'
      | 'purchaserAdvanceTax'
      | 'stampDuty'
      | 'registrationFee'
      | 'applicationFee'
      | 'verificationFee'
      | 'otherCharges'
      | 'originalGrandTotal'
      | 'budgetedOptionalFees'
    > & { contactNumber?: string }
  >;
  transactions: LedgerTransaction[];
  clientDirectory?: Record<string, { clientName: string; contactNumber: string }>;
}): ClientOutstandingReport {
  const { asOfDate, cases, transactions, clientDirectory } = params;
  const utcToday = params.utcToday || new Date().toISOString().slice(0, 10);
  const utcYesterday = shiftIsoDate(utcToday, -1);

  const txUpToDate = transactions.filter((t) => t.status !== 'DELETED' && t.txDate <= asOfDate);
  const txByCase = new Map<string, LedgerTransaction[]>();
  for (const tx of txUpToDate) {
    if (!tx.caseId) continue;
    const arr = txByCase.get(tx.caseId);
    if (arr) arr.push(tx);
    else txByCase.set(tx.caseId, [tx]);
  }

  const groupMap = new Map<string, ClientOutstandingClientGroup>();

  for (const c of cases) {
    if (c.caseStatus !== 'COMPLETED') continue;

    const caseTxs = txByCase.get(c.caseId) || [];
    const completedDate = String(c.completedAt || '').slice(0, 10);
    const createdDate = String(c.createdAt || '').slice(0, 10);
    const effectiveDate = completedDate || createdDate;

    // Allow 1-day UTC vs client-local timezone skew when viewing today's date,
    // while strictly honoring historical cutoffs.
    const isHistoricalCutoff = asOfDate < utcYesterday;
    if (isHistoricalCutoff && effectiveDate && effectiveDate > asOfDate && caseTxs.length === 0) {
      continue;
    }

    const fin = computeCaseFinancials(
      {
        sellerGainTax: Number(c.sellerGainTax || 0),
        purchaserAdvanceTax: Number(c.purchaserAdvanceTax || 0),
        stampDuty: Number(c.stampDuty || 0),
        registrationFee: Number(c.registrationFee || 0),
        applicationFee: Number(c.applicationFee || 0),
        verificationFee: Number(c.verificationFee || 0),
        otherCharges: Number(c.otherCharges || 0),
        originalGrandTotal: Number(c.originalGrandTotal || 0),
        budgetedOptionalFees: c.budgetedOptionalFees,
      },
      caseTxs
    );

    const caseTotalAmount = roundMoney(fin.latestGrandTotal + fin.additionalClientExpenses);
    const clientTotalPaid = roundMoney(fin.clientPaid);
    const clientRemainingBalance = roundMoney(Math.max(0, fin.clientBalance));

    const categoryPairs: Array<[number, number]> = [
      [Number(c.sellerGainTax || 0), fin.gainTaxPaid],
      [Number(c.purchaserAdvanceTax || 0), fin.advanceTaxPaid],
      [Number(c.stampDuty || 0), fin.stampDutyPaid],
      [Number(c.registrationFee || 0), fin.registrationFeePaid],
      [Number(c.applicationFee || 0), fin.applicationFeePaid],
      [Number(c.verificationFee || 0), fin.verificationFeePaid],
      [Number(c.otherCharges || 0), fin.otherChargesPaid],
    ];

    let totalTaxesFees = 0;
    let taxesFeesPaid = 0;
    let taxesFeesRemaining = 0;

    for (const [recorded, paid] of categoryPairs) {
      const catTotal = roundMoney(Math.max(recorded, paid));
      const catPaid = roundMoney(paid);
      const catRem = roundMoney(Math.max(0, catTotal - catPaid));
      totalTaxesFees = roundMoney(totalTaxesFees + catTotal);
      taxesFeesPaid = roundMoney(taxesFeesPaid + catPaid);
      taxesFeesRemaining = roundMoney(taxesFeesRemaining + catRem);
    }

    if (clientRemainingBalance <= 0.001 && taxesFeesRemaining <= 0.001) {
      continue;
    }

    const dirInfo = clientDirectory?.[c.clientId];
    const resolvedName = dirInfo?.clientName || c.clientName;
    const resolvedPhone = dirInfo?.contactNumber || c.contactNumber || '';

    const caseRow: ClientOutstandingCaseRow = {
      caseId: c.caseId,
      applicationId: c.applicationId,
      clientId: c.clientId,
      clientName: resolvedName,
      mouza: c.mouza,
      caseStatus: c.caseStatus,
      createdAt: c.createdAt,
      completedAt: c.completedAt,
      caseTotalAmount,
      clientTotalPaid,
      clientRemainingBalance,
      totalTaxesFees,
      taxesFeesPaid,
      taxesFeesRemaining,
    };

    const existing = groupMap.get(c.clientId);
    if (existing) {
      existing.cases.push(caseRow);
      existing.combinedTotals.caseCount += 1;
      existing.combinedTotals.caseTotalAmount = roundMoney(
        existing.combinedTotals.caseTotalAmount + caseTotalAmount
      );
      existing.combinedTotals.clientTotalPaid = roundMoney(
        existing.combinedTotals.clientTotalPaid + clientTotalPaid
      );
      existing.combinedTotals.clientRemainingBalance = roundMoney(
        existing.combinedTotals.clientRemainingBalance + clientRemainingBalance
      );
      existing.combinedTotals.totalTaxesFees = roundMoney(
        existing.combinedTotals.totalTaxesFees + totalTaxesFees
      );
      existing.combinedTotals.taxesFeesPaid = roundMoney(
        existing.combinedTotals.taxesFeesPaid + taxesFeesPaid
      );
      existing.combinedTotals.taxesFeesRemaining = roundMoney(
        existing.combinedTotals.taxesFeesRemaining + taxesFeesRemaining
      );
    } else {
      groupMap.set(c.clientId, {
        clientId: c.clientId,
        clientName: resolvedName,
        contactNumber: resolvedPhone,
        cases: [caseRow],
        combinedTotals: {
          caseCount: 1,
          caseTotalAmount,
          clientTotalPaid,
          clientRemainingBalance,
          totalTaxesFees,
          taxesFeesPaid,
          taxesFeesRemaining,
        },
      });
    }
  }

  const clients = Array.from(groupMap.values()).sort((a, b) =>
    a.clientName.localeCompare(b.clientName)
  );

  for (const grp of clients) {
    grp.cases.sort((a, b) => {
      if (a.createdAt !== b.createdAt) return a.createdAt.localeCompare(b.createdAt);
      return a.caseId.localeCompare(b.caseId);
    });
  }

  const overallTotals = {
    clientCount: clients.length,
    caseCount: 0,
    caseTotalAmount: 0,
    clientTotalPaid: 0,
    clientRemainingBalance: 0,
    totalTaxesFees: 0,
    taxesFeesPaid: 0,
    taxesFeesRemaining: 0,
  };

  for (const grp of clients) {
    overallTotals.caseCount += grp.combinedTotals.caseCount;
    overallTotals.caseTotalAmount = roundMoney(
      overallTotals.caseTotalAmount + grp.combinedTotals.caseTotalAmount
    );
    overallTotals.clientTotalPaid = roundMoney(
      overallTotals.clientTotalPaid + grp.combinedTotals.clientTotalPaid
    );
    overallTotals.clientRemainingBalance = roundMoney(
      overallTotals.clientRemainingBalance + grp.combinedTotals.clientRemainingBalance
    );
    overallTotals.totalTaxesFees = roundMoney(
      overallTotals.totalTaxesFees + grp.combinedTotals.totalTaxesFees
    );
    overallTotals.taxesFeesPaid = roundMoney(
      overallTotals.taxesFeesPaid + grp.combinedTotals.taxesFeesPaid
    );
    overallTotals.taxesFeesRemaining = roundMoney(
      overallTotals.taxesFeesRemaining + grp.combinedTotals.taxesFeesRemaining
    );
  }

  return {
    date: asOfDate,
    clients,
    overallTotals,
  };
}

export function computeDailyCompanyProfit(
  targetDate: string,
  cases: Array<{ caseId: string; budget: CaseBudgetInput }>,
  allTransactions: LedgerTransaction[]
): { companyProfitBalance: number; todaysProfitGenerated: number } {
  const activeUpToTarget = allTransactions.filter(
    (t) => t.status !== 'DELETED' && t.txDate <= targetDate
  );

  let cumulativeCaseProfit = 0;
  let todaysCaseProfitDelta = 0;

  for (const c of cases) {
    const beforeTxs = activeUpToTarget.filter((t) => t.caseId === c.caseId && t.txDate < targetDate);
    const upToTxs = activeUpToTarget.filter((t) => t.caseId === c.caseId);
    const prevProfit = computeCaseFinancials(c.budget, beforeTxs).companyProfit;
    const currProfit = computeCaseFinancials(c.budget, upToTxs).companyProfit;
    cumulativeCaseProfit = roundMoney(cumulativeCaseProfit + currProfit);
    todaysCaseProfitDelta = roundMoney(todaysCaseProfitDelta + (currProfit - prevProfit));
  }

  let cumulativeCompanyIncome = 0;
  let cumulativeCompanyExpenses = 0;
  let todaysCompanyIncome = 0;
  let todaysCompanyExpenses = 0;

  for (const t of activeUpToTarget) {
    const amt = roundMoney(t.amount);
    const isToday = t.txDate === targetDate;
    if (
      t.direction === 'INCOME' &&
      (t.entryType === 'Walking Client Income' ||
        t.entryType === 'Filer Fee Received' ||
        t.entryType === 'Other Company Income')
    ) {
      cumulativeCompanyIncome = roundMoney(cumulativeCompanyIncome + amt);
      if (isToday) todaysCompanyIncome = roundMoney(todaysCompanyIncome + amt);
    } else if (
      t.direction === 'EXPENSE' &&
      (t.entryType === 'Office Expense' ||
        t.entryType === 'Other Expense' ||
        t.entryType === 'Filer Fee')
    ) {
      cumulativeCompanyExpenses = roundMoney(cumulativeCompanyExpenses + amt);
      if (isToday) todaysCompanyExpenses = roundMoney(todaysCompanyExpenses + amt);
    }
  }

  const companyProfitBalance = roundMoney(
    Math.max(0, cumulativeCaseProfit + cumulativeCompanyIncome - cumulativeCompanyExpenses)
  );
  const todaysProfitGenerated = roundMoney(
    Math.max(0, todaysCaseProfitDelta + todaysCompanyIncome - todaysCompanyExpenses)
  );

  return { companyProfitBalance, todaysProfitGenerated };
}

export function validateOfficeCashBankRunningBalances(
  allTransactions: LedgerTransaction[]
): { ok: true } | { ok: false; error: string } {
  const active = allTransactions
    .filter((t) => t.status !== 'DELETED')
    .sort((a, b) => {
      if (a.txDate !== b.txDate) return a.txDate.localeCompare(b.txDate);
      return a.id - b.id;
    });

  let cash = 0;
  let bank = 0;

  for (const tx of active) {
    const amt = roundMoney(tx.amount);
    if (tx.direction === 'INCOME') {
      if (tx.paymentMethod === 'Cash') cash = roundMoney(cash + amt);
      else if (tx.paymentMethod === 'Bank') bank = roundMoney(bank + amt);
    } else if (tx.direction === 'EXPENSE') {
      let officePortion = 0;
      if (tx.paidBy === 'Office Account' || !tx.paidBy) {
        officePortion = amt;
      } else if (tx.paidBy === 'CEO Account' || tx.paidBy === 'Manager Account') {
        officePortion = 0;
      } else {
        const clientPortion = roundMoney(tx.clientAccountPortion || 0);
        const officeDirectPortion =
          tx.companyAccountType === 'Office Account' ? roundMoney(tx.companyAccountPortion || 0) : 0;
        officePortion = roundMoney(clientPortion + officeDirectPortion);
      }

      if (officePortion > 0) {
        if (tx.paymentMethod === 'Cash') {
          cash = roundMoney(cash - officePortion);
          if (cash < -0.001) {
            return {
              ok: false,
              error: `Operation would cause negative Office Cash balance (PKR ${formatCurrency(
                cash
              )}) on ${tx.txDate}.`,
            };
          }
        } else if (tx.paymentMethod === 'Bank') {
          bank = roundMoney(bank - officePortion);
          if (bank < -0.001) {
            return {
              ok: false,
              error: `Operation would cause negative Office Bank balance (PKR ${formatCurrency(
                bank
              )}) on ${tx.txDate}.`,
            };
          }
        }
      }
    } else if (tx.direction === 'TRANSFER') {
      if (tx.entryType === 'Cash to Bank') {
        cash = roundMoney(cash - amt);
        bank = roundMoney(bank + amt);
        if (cash < -0.001) {
          return {
            ok: false,
            error: `Operation would cause negative Office Cash balance (PKR ${formatCurrency(
              cash
            )}) on ${tx.txDate}.`,
          };
        }
      } else if (tx.entryType === 'Bank to Cash') {
        bank = roundMoney(bank - amt);
        cash = roundMoney(cash + amt);
        if (bank < -0.001) {
          return {
            ok: false,
            error: `Operation would cause negative Office Bank balance (PKR ${formatCurrency(
              bank
            )}) on ${tx.txDate}.`,
          };
        }
      }
    }
  }

  return { ok: true };
}

export function defaultNoAccessPermissions(): PermissionsMap {
  return {
    dashboard: 'No Access',
    accounts: 'No Access',
    clientProfiles: 'No Access',
    addClient: 'No Access',
    caseAccess: 'No Access',
    addCase: 'No Access',
    reports: 'No Access',
    transactionLedger: 'No Access',
    financialAccounts: 'No Access',
    userManagement: 'No Access',
    settings: 'No Access',
  };
}

export function fullAdminPermissions(): PermissionsMap {
  return {
    dashboard: 'Add',
    accounts: 'Add',
    clientProfiles: 'Add',
    addClient: 'Add',
    caseAccess: 'Add',
    addCase: 'Add',
    reports: 'Add',
    transactionLedger: 'Add',
    financialAccounts: 'Add',
    userManagement: 'Add',
    settings: 'Add',
  };
}

export function hasFinancialAccess(permissions: PermissionsMap, role: string): boolean {
  if (role === 'ADMIN') return true;
  const financialModules: ModuleKey[] = ['accounts', 'transactionLedger', 'financialAccounts', 'reports'];
  return financialModules.some((m) => permissions[m] !== 'No Access');
}
