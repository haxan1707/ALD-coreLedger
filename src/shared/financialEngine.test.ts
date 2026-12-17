import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCaseValuation,
  calculatePropertyChangeImpact,
  computeCaseFinancials,
  computeClientOutstandingReceipt,
  computeDailyBalanceHistory,
  computeDailyBalanceSummary,
  computeDailyCompanyProfit,
  formatCNICDisplay,
  formatCNICInput,
  formatMobileDisplay,
  formatMobileInput,
  getCaseChargePayableInfo,
  isValidCNIC,
  isValidPakistaniMobile,
  normalizeDigits,
  validateCaseChargePayment,
  validateOfficeAccountBalance,
  validateOfficeCashBankRunningBalances,
} from './financialEngine.ts';
import type { LedgerTransaction } from './types.ts';

function makeTx(
  partial: Partial<LedgerTransaction> &
    Pick<LedgerTransaction, 'id' | 'txDate' | 'direction' | 'entryType' | 'amount'>
): LedgerTransaction {
  return {
    clientId: '35202-1234567-1',
    clientName: 'Test Client',
    walkinName: null,
    caseId: 'CASE-2026-0001',
    applicationId: 'APP-001',
    description: 'Test tx',
    otherChargesDescription: null,
    paidBy: null,
    clientAccountPortion: 0,
    companyAccountPortion: 0,
    companyAccountType: null,
    paymentMethod: 'Cash',
    accountAffected: 'Office Cash',
    receivableCreated: 0,
    receivableRecovered: 0,
    referenceNumber: null,
    remarks: null,
    status: 'ACTIVE',
    correctionDetails: null,
    parentTxId: null,
    createdBy: 'admin',
    createdAt: '2026-12-03T10:00:00Z',
    modifiedBy: null,
    modifiedAt: null,
    ...partial,
  };
}

test('CNIC and Pakistani Mobile validation, normalization, and auto-formatting', () => {
  assert.equal(isValidCNIC('35202-1234567-1'), true);
  assert.equal(isValidCNIC('3520212345671'), false);
  assert.equal(formatCNICInput('3520212345671'), '35202-1234567-1');
  assert.equal(formatCNICInput('abc35202def1234567199'), '35202-1234567-1');
  assert.equal(normalizeDigits('35202-1234567-1'), '3520212345671');
  assert.equal(formatCNICDisplay('3520212345671'), '35202-1234567-1');

  assert.equal(isValidPakistaniMobile('0300-1234567'), true);
  assert.equal(isValidPakistaniMobile('0345-9876543'), true);
  assert.equal(isValidPakistaniMobile('0421-1234567'), false);
  assert.equal(isValidPakistaniMobile('03001234567'), false);
  assert.equal(isValidPakistaniMobile('0300-123456'), false);
  assert.equal(formatMobileInput('03001234567'), '0300-1234567');
  assert.equal(formatMobileInput('03a00-123b456789'), '0300-1234567');
  assert.equal(formatMobileDisplay('03001234567'), '0300-1234567');
});

test('Case valuation calculates Filer/Non-Filer taxes, 1% Stamp Duty, and Grand Total', () => {
  const val = calculateCaseValuation({
    ratePerMarla: 500000,
    totalLand: 5, // 2,500,000
    sellerStatus: 'Non-Filer', // 11.5% = 287,500
    purchaserStatus: 'Filer', // 1.25% = 31,250
    registrationFee: 10000,
    otherCharges: 5000,
  });

  assert.equal(val.totalPropertyValue, 2500000);
  assert.equal(val.sellerGainTax, 287500);
  assert.equal(val.purchaserAdvanceTax, 31250);
  assert.equal(val.stampDuty, 25000);
  assert.equal(val.grandTotal, 358750);

  const filerSeller = calculateCaseValuation({
    ratePerMarla: 100000,
    totalLand: 10, // 1,000,000
    sellerStatus: 'Filer', // 2.75% = 27,500
    purchaserStatus: 'Non-Filer', // 10.5% = 105,000
  });
  assert.equal(filerSeller.sellerGainTax, 27500);
  assert.equal(filerSeller.purchaserAdvanceTax, 105000);
  assert.equal(filerSeller.stampDuty, 10000);
  assert.equal(filerSeller.grandTotal, 142500);
});

test('Section 16 Profit Recognition requires all 3 mandatory taxes paid AND full Grand Total paid', () => {
  const budget = {
    sellerGainTax: 27500,
    purchaserAdvanceTax: 12500,
    stampDuty: 10000,
    registrationFee: 5000,
    applicationFee: 0,
    verificationFee: 0,
    otherCharges: 10000,
    originalGrandTotal: 65000,
  };

  // Scenario A: Client paid full 65,000, only 2 of 3 taxes paid -> profit MUST remain 0
  const twoTaxesOnly = computeCaseFinancials(budget, [
    makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 65000 }),
    makeTx({ id: 2, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 27500, paidBy: 'Office Account' }),
    makeTx({ id: 3, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 12500, paidBy: 'Office Account' }),
  ]);
  assert.equal(twoTaxesOnly.allMandatoryTaxesPaid, false);
  assert.equal(twoTaxesOnly.fullGrandTotalPaid, true);
  assert.equal(twoTaxesOnly.companyProfit, 0);

  // Scenario B: All 3 mandatory taxes paid (50,000), but Client only paid 50,000 (< Grand Total 65,000) -> profit MUST remain 0
  const unpaidGrandTotal = computeCaseFinancials(budget, [
    makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 50000 }),
    makeTx({ id: 2, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 27500, paidBy: 'Office Account' }),
    makeTx({ id: 3, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 12500, paidBy: 'Office Account' }),
    makeTx({ id: 4, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Stamp Duty', amount: 10000, paidBy: 'Office Account' }),
  ]);
  assert.equal(unpaidGrandTotal.allMandatoryTaxesPaid, true);
  assert.equal(unpaidGrandTotal.fullGrandTotalPaid, false);
  assert.equal(unpaidGrandTotal.clientBalance, 15000);
  assert.equal(unpaidGrandTotal.companyProfit, 0);

  // Scenario C: All 3 mandatory taxes paid AND full Grand Total paid -> Initial profit = 65000 - 50000 = 15000
  // Then Registration Fee (5000) paid -> Profit = 15000 - 5000 = 10000
  const allConditionsMet = computeCaseFinancials(budget, [
    makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 65000 }),
    makeTx({ id: 2, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 27500, paidBy: 'Office Account' }),
    makeTx({ id: 3, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 12500, paidBy: 'Office Account' }),
    makeTx({ id: 4, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Stamp Duty', amount: 10000, paidBy: 'Office Account' }),
    makeTx({ id: 5, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Registration Fee', amount: 5000, paidBy: 'Office Account' }),
  ]);
  assert.equal(allConditionsMet.allMandatoryTaxesPaid, true);
  assert.equal(allConditionsMet.fullGrandTotalPaid, true);
  assert.equal(allConditionsMet.totalExpensesPaid, 55000);
  assert.equal(allConditionsMet.companyProfit, 10000);
  assert.equal(allConditionsMet.clientBalance, 0);

  // Scenario D: Overpayment on optional fee does NOT create negative profit
  const overExpense = computeCaseFinancials(budget, [
    makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 65000 }),
    makeTx({ id: 2, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 27500, paidBy: 'Office Account' }),
    makeTx({ id: 3, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 12500, paidBy: 'Office Account' }),
    makeTx({ id: 4, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Stamp Duty', amount: 10000, paidBy: 'Office Account' }),
    makeTx({ id: 5, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Other Charges', amount: 25000, paidBy: 'Office Account' }),
  ]);
  assert.equal(overExpense.companyProfit, 0);
});

test('Section 14 Today Profit Generated vs Company Profit Balance and delayed client payment non-duplication', () => {
  const budget = {
    sellerGainTax: 27500,
    purchaserAdvanceTax: 12500,
    stampDuty: 10000,
    registrationFee: 0,
    applicationFee: 0,
    verificationFee: 0,
    otherCharges: 10000,
    originalGrandTotal: 60000,
  };
  const cases = [{ caseId: 'CASE-2026-0001', budget }];

  const txs: LedgerTransaction[] = [
    // Day 1: All 3 taxes paid, but client paid only 50,000 (< 60,000)
    makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 50000 }),
    makeTx({ id: 2, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 27500, paidBy: 'Office Account' }),
    makeTx({ id: 3, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 12500, paidBy: 'Office Account' }),
    makeTx({ id: 4, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Stamp Duty', amount: 10000, paidBy: 'Office Account' }),
    // Day 2: Client pays remaining 10,000 -> fulfills 4th condition -> 10,000 profit recognized on Day 2
    makeTx({ id: 5, txDate: '2026-12-02', direction: 'INCOME', entryType: 'Client Payment', amount: 10000 }),
    // Day 3: Delayed extra client payment of 5,000 -> must NOT re-generate profit on Day 3
    makeTx({ id: 6, txDate: '2026-12-03', direction: 'INCOME', entryType: 'Client Payment', amount: 5000 }),
    // Day 4: Filer Fee Received (4,000) and Filer Fee paid (1,500) -> net +2,500 generated on Day 4
    makeTx({ id: 7, txDate: '2026-12-04', direction: 'INCOME', entryType: 'Filer Fee Received', amount: 4000, caseId: null, clientId: null, walkinName: 'Imran Walkin' }),
    makeTx({ id: 8, txDate: '2026-12-04', direction: 'EXPENSE', entryType: 'Filer Fee', amount: 1500, paidBy: 'Office Account', caseId: null, clientId: null, walkinName: 'Imran Walkin' }),
  ];

  const day1 = computeDailyCompanyProfit('2026-12-01', cases, txs);
  assert.equal(day1.todaysProfitGenerated, 0);
  assert.equal(day1.companyProfitBalance, 0);

  const day2 = computeDailyCompanyProfit('2026-12-02', cases, txs);
  assert.equal(day2.todaysProfitGenerated, 10000);
  assert.equal(day2.companyProfitBalance, 10000);

  const day3 = computeDailyCompanyProfit('2026-12-03', cases, txs);
  assert.equal(day3.todaysProfitGenerated, 0);
  assert.equal(day3.companyProfitBalance, 10000);

  const day4 = computeDailyCompanyProfit('2026-12-04', cases, txs);
  assert.equal(day4.todaysProfitGenerated, 2500);
  assert.equal(day4.companyProfitBalance, 12500);
});

test('Section 11 Insufficient Office Cash/Bank balance validation prevents negative balances', () => {
  const blockedCash = validateOfficeAccountBalance({
    paidBy: 'Office Account',
    paymentMethod: 'Cash',
    amount: 30000,
    availableCash: 25000,
    availableBank: 100000,
  });
  assert.equal(blockedCash.ok, false);

  const blockedBank = validateOfficeAccountBalance({
    paidBy: 'Office Account',
    paymentMethod: 'Bank',
    amount: 15000,
    availableCash: 50000,
    availableBank: 10000,
  });
  assert.equal(blockedBank.ok, false);

  const allowedCeo = validateOfficeAccountBalance({
    paidBy: 'CEO Account',
    paymentMethod: 'Direct',
    amount: 200000,
    availableCash: 0,
    availableBank: 0,
  });
  assert.equal(allowedCeo.ok, true);

  const badTimeline = validateOfficeCashBankRunningBalances([
    makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 10000, paymentMethod: 'Cash' }),
    makeTx({ id: 2, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 15000, paidBy: 'Office Account', paymentMethod: 'Cash' }),
  ]);
  assert.equal(badTimeline.ok, false);
});

test('Daily Balance Summary carries forward Previous Day Closing and handles internal Cash-to-Bank transfers', () => {
  const txs: LedgerTransaction[] = [
    makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 100000, paymentMethod: 'Cash' }),
    makeTx({ id: 2, txDate: '2026-12-01', direction: 'TRANSFER', entryType: 'Cash to Bank', amount: 40000, paymentMethod: 'Direct' }),
    makeTx({ id: 3, txDate: '2026-12-02', direction: 'EXPENSE', entryType: 'Office Expense', amount: 10000, paidBy: 'Office Account', paymentMethod: 'Cash' }),
    makeTx({ id: 4, txDate: '2026-12-02', direction: 'INCOME', entryType: 'Walking Client Income', amount: 5000, paymentMethod: 'Bank' }),
  ];

  const day1 = computeDailyBalanceSummary('2026-12-01', txs);
  assert.equal(day1.openingBalance, 0);
  assert.equal(day1.totalReceipts, 100000);
  assert.equal(day1.totalPayments, 0);
  assert.equal(day1.closingBalance, 100000);
  assert.equal(day1.cashClosing, 60000);
  assert.equal(day1.bankClosing, 40000);

  const day2 = computeDailyBalanceSummary('2026-12-02', txs);
  assert.equal(day2.previousDayClosing, 100000);
  assert.equal(day2.openingBalance, 100000);
  assert.equal(day2.totalReceipts, 5000);
  assert.equal(day2.totalPayments, 10000);
  assert.equal(day2.closingBalance, 95000);
  assert.equal(day2.cashClosing, 50000);
  assert.equal(day2.bankClosing, 45000);

  // Day with zero transactions still carries forward previous closing balance cleanly
  const day5 = computeDailyBalanceSummary('2026-12-05', txs);
  assert.equal(day5.previousDayClosing, 95000);
  assert.equal(day5.openingBalance, 95000);
  assert.equal(day5.closingBalance, 95000);
});

test('Fixed-precision arithmetic prevents floating-point drift and negative balances', () => {
  const val = calculateCaseValuation({
    ratePerMarla: 123456.78,
    totalLand: 3.33,
    sellerStatus: 'Filer',
    purchaserStatus: 'Filer',
    registrationFee: 100.1,
    applicationFee: 200.2,
  });
  assert.equal(val.totalPropertyValue, 411111.08);
  assert.equal(val.sellerGainTax, 11305.55);
  assert.equal(val.purchaserAdvanceTax, 5138.89);
  assert.equal(val.stampDuty, 4111.11);
  assert.equal(val.grandTotal, 20855.85);
});

test('Automatic tax and fee payable retrieval, partial remaining balance, and payment validation', () => {
  const caseRecord = {
    sellerGainTax: 27500,
    purchaserAdvanceTax: 12500,
    stampDuty: 10000,
    registrationFee: 5000,
    applicationFee: 0,
    verificationFee: 0,
    otherCharges: 0,
    financials: {
      originalGrandTotal: 55000,
      latestGrandTotal: 55000,
      originalClientPaid: 55000,
      originalClientBalance: 0,
      additionalClientExpenses: 0,
      additionalExpensePaid: 0,
      additionalExpenseBalance: 0,
      clientPaid: 55000,
      clientBalance: 0,
      totalExpensesPaid: 20000,
      companyProfit: 0,
      gainTaxPaid: 10000, // partially paid
      advanceTaxPaid: 12500, // fully paid
      stampDutyPaid: 0, // unpaid
      registrationFeePaid: 0,
      applicationFeePaid: 0,
      verificationFeePaid: 0,
      otherChargesPaid: 0,
      allMandatoryTaxesPaid: false,
      fullGrandTotalPaid: true,
    },
  };

  const gainInfo = getCaseChargePayableInfo(caseRecord, 'Gain Tax')!;
  assert.equal(gainInfo.recordedAmount, 27500);
  assert.equal(gainInfo.alreadyPaid, 10000);
  assert.equal(gainInfo.remainingBalance, 17500);
  assert.equal(gainInfo.isFullyPaid, false);

  const advInfo = getCaseChargePayableInfo(caseRecord, 'Advance Tax')!;
  assert.equal(advInfo.recordedAmount, 12500);
  assert.equal(advInfo.alreadyPaid, 12500);
  assert.equal(advInfo.remainingBalance, 0);
  assert.equal(advInfo.isFullyPaid, true);

  const stampInfo = getCaseChargePayableInfo(caseRecord, 'Stamp Duty')!;
  assert.equal(stampInfo.remainingBalance, 10000);
  assert.equal(stampInfo.isFullyPaid, false);

  const blockedNonAdmin = validateCaseChargePayment({
    payableInfo: advInfo,
    amount: 500,
    isAdmin: false,
  });
  assert.equal(blockedNonAdmin.ok, false);

  const blockedAdminNoReason = validateCaseChargePayment({
    payableInfo: advInfo,
    amount: 500,
    isAdmin: true,
    authorizedAdjustment: true,
    adjustmentReason: '   ',
  });
  assert.equal(blockedAdminNoReason.ok, false);

  const allowedAdmin = validateCaseChargePayment({
    payableInfo: advInfo,
    amount: 500,
    isAdmin: true,
    authorizedAdjustment: true,
    adjustmentReason: 'FBR revised assessment surcharge',
  });
  assert.equal(allowedAdmin.ok, true);
  if (allowedAdmin.ok) assert.equal(allowedAdmin.isAdjustment, true);

  const partialOk = validateCaseChargePayment({
    payableInfo: gainInfo,
    amount: 7500,
    isAdmin: false,
  });
  assert.equal(partialOk.ok, true);

  const overpayBlocked = validateCaseChargePayment({
    payableInfo: gainInfo,
    amount: 20000,
    isAdmin: false,
  });
  assert.equal(overpayBlocked.ok, false);
});

test('Property editing recalculates Property Value, taxes, Grand Total, and detects financial impact & overpayment warnings', () => {
  // 1. Mouza-only edit has zero financial impact
  const mouzaOnly = calculatePropertyChangeImpact({
    oldMouza: 'Johar Town',
    oldRatePerMarla: 100000,
    oldTotalLand: 10,
    oldTotalPropertyValue: 1000000,
    oldSellerGainTax: 27500,
    oldPurchaserAdvanceTax: 12500,
    oldStampDuty: 10000,
    oldGrandTotal: 60000,
    newMouza: 'Johar Town Phase II',
    newRatePerMarla: 100000,
    newTotalLand: 10,
    sellerStatus: 'Filer',
    purchaserStatus: 'Filer',
    otherCharges: 10000,
    financials: {
      clientPaid: 60000,
      gainTaxPaid: 27500,
      advanceTaxPaid: 12500,
      stampDutyPaid: 10000,
    },
  });
  assert.equal(mouzaOnly.hasChanges, true);
  assert.equal(mouzaOnly.mouzaChanged, true);
  assert.equal(mouzaOnly.hasFinancialImpact, false);
  assert.equal(mouzaOnly.newPropertyValue, 1000000);
  assert.equal(mouzaOnly.newGrandTotal, 60000);
  assert.equal(mouzaOnly.warnings.length, 0);

  // 2. Upward rate/land change recalculates Property Value = Updated Rate * Updated Land and shifts Client Balance
  const upward = calculatePropertyChangeImpact({
    oldMouza: 'Johar Town',
    oldRatePerMarla: 100000,
    oldTotalLand: 10,
    oldTotalPropertyValue: 1000000,
    oldSellerGainTax: 27500,
    oldPurchaserAdvanceTax: 12500,
    oldStampDuty: 10000,
    oldGrandTotal: 60000,
    newMouza: 'Johar Town',
    newRatePerMarla: 150000,
    newTotalLand: 12, // 1,800,000
    sellerStatus: 'Filer', // 2.75% = 49,500
    purchaserStatus: 'Filer', // 1.25% = 22,500
    otherCharges: 10000, // stampDuty = 18,000 -> Grand Total = 100,000
    financials: {
      clientPaid: 60000,
      gainTaxPaid: 27500,
      advanceTaxPaid: 12500,
      stampDutyPaid: 10000,
    },
  });
  assert.equal(upward.hasFinancialImpact, true);
  assert.equal(upward.newPropertyValue, 1800000);
  assert.equal(upward.newSellerGainTax, 49500);
  assert.equal(upward.newPurchaserAdvanceTax, 22500);
  assert.equal(upward.newStampDuty, 18000);
  assert.equal(upward.newGrandTotal, 100000);
  assert.equal(upward.grandTotalDelta, 40000);
  assert.equal(upward.newClientBalance, 40000);
  assert.equal(upward.warnings.length, 0);

  // Verify existing transactions remain untouched while case balance & profit eligibility update cleanly
  const afterEditFin = computeCaseFinancials(
    {
      sellerGainTax: upward.newSellerGainTax,
      purchaserAdvanceTax: upward.newPurchaserAdvanceTax,
      stampDuty: upward.newStampDuty,
      registrationFee: 0,
      applicationFee: 0,
      verificationFee: 0,
      otherCharges: 10000,
      originalGrandTotal: upward.newGrandTotal,
    },
    [
      makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 60000 }),
      makeTx({ id: 2, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 27500, paidBy: 'Office Account' }),
      makeTx({ id: 3, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 12500, paidBy: 'Office Account' }),
      makeTx({ id: 4, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Stamp Duty', amount: 10000, paidBy: 'Office Account' }),
    ]
  );
  assert.equal(afterEditFin.clientBalance, 40000);
  assert.equal(afterEditFin.allMandatoryTaxesPaid, false);
  assert.equal(afterEditFin.companyProfit, 0);

  // 3. Downward edit below already-paid amounts surfaces clear financial impact warnings
  const downward = calculatePropertyChangeImpact({
    oldMouza: 'Johar Town',
    oldRatePerMarla: 100000,
    oldTotalLand: 10,
    oldTotalPropertyValue: 1000000,
    oldSellerGainTax: 27500,
    oldPurchaserAdvanceTax: 12500,
    oldStampDuty: 10000,
    oldGrandTotal: 60000,
    newMouza: 'Johar Town',
    newRatePerMarla: 50000,
    newTotalLand: 10, // 500,000
    sellerStatus: 'Filer', // 13,750
    purchaserStatus: 'Filer', // 6,250
    otherCharges: 10000, // stampDuty = 5,000 -> Grand Total = 35,000
    financials: {
      clientPaid: 60000,
      gainTaxPaid: 27500,
      advanceTaxPaid: 12500,
      stampDutyPaid: 10000,
    },
  });
  assert.equal(downward.hasFinancialImpact, true);
  assert.equal(downward.warnings.length, 4);
});

test('Additional Client Expenses update Client Balance without changing Original Grand Total or double-counting profit', () => {
  // Original case: 90,000 mandatory taxes + 10,000 budgeted service margin = 100,000 Original Grand Total
  const budget = {
    sellerGainTax: 50000,
    purchaserAdvanceTax: 25000,
    stampDuty: 15000,
    registrationFee: 0,
    applicationFee: 0,
    verificationFee: 0,
    otherCharges: 10000,
    originalGrandTotal: 100000,
    budgetedOptionalFees: 10000,
  };

  const baseTxs: LedgerTransaction[] = [
    makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 100000, paymentPurpose: 'ORIGINAL_GRAND_TOTAL' }),
    makeTx({ id: 2, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 50000, paidBy: 'Office Account' }),
    makeTx({ id: 3, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 25000, paidBy: 'Office Account' }),
    makeTx({ id: 4, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Stamp Duty', amount: 15000, paidBy: 'Office Account' }),
  ];

  // Step 1: Original Grand Total paid and mandatory taxes paid -> Profit = 10,000, Balance = 0
  const initialFin = computeCaseFinancials(budget, baseTxs);
  assert.equal(initialFin.originalGrandTotal, 100000);
  assert.equal(initialFin.originalClientPaid, 100000);
  assert.equal(initialFin.additionalClientExpenses, 0);
  assert.equal(initialFin.clientBalance, 0);
  assert.equal(initialFin.companyProfit, 10000);

  // Step 2: Post-completion Verification Fee (5,000) paid by Company as Additional Client Expense
  const afterAdditionalExpenseTxs = [
    ...baseTxs,
    makeTx({
      id: 5,
      txDate: '2026-12-02',
      direction: 'EXPENSE',
      entryType: 'Verification Fee',
      amount: 5000,
      paidBy: 'Office Account',
      paymentPurpose: 'ADDITIONAL_EXPENSE',
    }),
  ];
  const withAdditionalFin = computeCaseFinancials(budget, afterAdditionalExpenseTxs);
  assert.equal(withAdditionalFin.originalGrandTotal, 100000);
  assert.equal(withAdditionalFin.originalClientPaid, 100000);
  assert.equal(withAdditionalFin.originalClientBalance, 0);
  assert.equal(withAdditionalFin.additionalClientExpenses, 5000);
  assert.equal(withAdditionalFin.additionalExpensePaid, 0);
  assert.equal(withAdditionalFin.additionalExpenseBalance, 5000);
  assert.equal(withAdditionalFin.clientBalance, 5000);
  assert.equal(withAdditionalFin.companyProfit, 10000); // Original profit stays intact

  // Step 3: Client reimburses 5,000 against Verification Fee -> Balance becomes 0, profit NOT counted twice
  const afterReimbursementTxs = [
    ...afterAdditionalExpenseTxs,
    makeTx({
      id: 6,
      txDate: '2026-12-03',
      direction: 'INCOME',
      entryType: 'Client Payment',
      amount: 5000,
      paymentPurpose: 'ADDITIONAL_EXPENSE',
    }),
  ];
  const settledFin = computeCaseFinancials(budget, afterReimbursementTxs);
  assert.equal(settledFin.originalGrandTotal, 100000);
  assert.equal(settledFin.originalClientPaid, 100000);
  assert.equal(settledFin.additionalClientExpenses, 5000);
  assert.equal(settledFin.additionalExpensePaid, 5000);
  assert.equal(settledFin.additionalExpenseBalance, 0);
  assert.equal(settledFin.clientPaid, 105000);
  assert.equal(settledFin.clientBalance, 0);
  assert.equal(settledFin.companyProfit, 10000);

  // Verify daily profit delta on Day 2 and Day 3 is 0 (never inflated by reimbursement)
  const cases = [{ caseId: 'CASE-2026-0001', budget }];
  const day2Profit = computeDailyCompanyProfit('2026-12-02', cases, afterReimbursementTxs);
  assert.equal(day2Profit.todaysProfitGenerated, 0);
  assert.equal(day2Profit.companyProfitBalance, 10000);
  const day3Profit = computeDailyCompanyProfit('2026-12-03', cases, afterReimbursementTxs);
  assert.equal(day3Profit.todaysProfitGenerated, 0);
  assert.equal(day3Profit.companyProfitBalance, 10000);
});

test('Multi-day Closing Balance, Cash+Bank combination, transfer exclusion, gap-day carryforward, and historical correction recalculation (without Gain)', () => {
  const txs: LedgerTransaction[] = [
    // Day 1: Cash receipt 50,000 + Bank receipt 30,000 + Transfer 10,000 Cash->Bank + Registration Fee 15,000 (Cash)
    // Today's Closing = 0 + 80,000 - 15,000 = 65,000; Transfer excluded from income/expenses
    makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 50000, paymentMethod: 'Cash' }),
    makeTx({ id: 2, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Walking Client Income', amount: 30000, paymentMethod: 'Bank', caseId: null, clientId: null }),
    makeTx({ id: 3, txDate: '2026-12-01', direction: 'TRANSFER', entryType: 'Cash to Bank', amount: 10000, paymentMethod: 'Direct' }),
    makeTx({ id: 4, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Registration Fee', amount: 15000, paidBy: 'Office Account', paymentMethod: 'Cash' }),
    // Day 2: CEO Account direct expense 20,000 does NOT reduce Cash/Bank, Office Bank Gain Tax 25,000 counts in Expenses, Client Payment 10,000 counts in Income
    makeTx({ id: 5, txDate: '2026-12-02', direction: 'INCOME', entryType: 'Client Payment', amount: 10000, paymentMethod: 'Cash' }),
    makeTx({ id: 6, txDate: '2026-12-02', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 25000, paidBy: 'Office Account', paymentMethod: 'Bank' }),
    makeTx({ id: 7, txDate: '2026-12-02', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 20000, paidBy: 'CEO Account', paymentMethod: 'Direct' }),
    // Gap days 2026-12-03 & 2026-12-04 have no activity -> 2026-12-05 opens with exact closing of 2026-12-02
    makeTx({ id: 8, txDate: '2026-12-05', direction: 'EXPENSE', entryType: 'Office Expense', amount: 5000, paidBy: 'Office Account', paymentMethod: 'Cash', caseId: null, clientId: null }),
  ];

  const hist = computeDailyBalanceHistory(txs);
  assert.equal(hist.days.length, 3);
  assert.equal('totalGainAllDays' in hist, false);
  assert.equal('dailyNetGain' in hist.days[0], false);

  assert.equal(hist.days[0].date, '2026-12-01');
  assert.equal(hist.days[0].openingBalance, 0);
  assert.equal(hist.days[0].totalReceipts, 80000);
  assert.equal(hist.days[0].totalExpenses, 15000);
  assert.equal(hist.days[0].closingBalance, 65000);
  assert.equal(hist.days[0].cashClosing, 25000); // 50k - 10k transfer - 15k exp
  assert.equal(hist.days[0].bankClosing, 40000); // 30k + 10k transfer

  assert.equal(hist.days[1].date, '2026-12-02');
  assert.equal(hist.days[1].openingBalance, 65000);
  assert.equal(hist.days[1].totalReceipts, 10000);
  assert.equal(hist.days[1].totalExpenses, 25000);
  assert.equal(hist.days[1].closingBalance, 50000);

  assert.equal(hist.days[2].date, '2026-12-05');
  assert.equal(hist.days[2].openingBalance, 50000);
  assert.equal(hist.days[2].closingBalance, 45000);
  assert.equal(hist.currentClosingBalance, 45000);

  // Gap day 2026-12-04 summary also matches 2026-12-02 closing
  const gapSummary = computeDailyBalanceSummary('2026-12-04', txs);
  assert.equal(gapSummary.previousDayClosing, 50000);
  assert.equal(gapSummary.openingBalance, 50000);
  assert.equal(gapSummary.closingBalance, 50000);
  assert.equal('netGain' in gapSummary, false);

  // Historical correction on Day 1: increase Cash receipt from 50,000 -> 70,000 (+20,000)
  // All subsequent days' opening/closing update automatically
  const correctedTxs = txs.map((t) => (t.id === 1 ? { ...t, amount: 70000 } : t));
  const correctedHist = computeDailyBalanceHistory(correctedTxs);
  assert.equal(correctedHist.days[0].closingBalance, 85000);
  assert.equal(correctedHist.days[1].openingBalance, 85000);
  assert.equal(correctedHist.days[1].closingBalance, 70000);
  assert.equal(correctedHist.days[2].openingBalance, 70000);
  assert.equal(correctedHist.days[2].closingBalance, 65000);
  assert.equal(correctedHist.currentClosingBalance, 65000);
});

test('Stamp Duty with Additional Charges tracks base Stamp Duty, increases client receivable once, and isolates Walk-in Stamp Duty', () => {
  const budget = {
    sellerGainTax: 27500,
    purchaserAdvanceTax: 12500,
    stampDuty: 10000,
    registrationFee: 0,
    applicationFee: 0,
    verificationFee: 0,
    otherCharges: 10000,
    originalGrandTotal: 60000,
  };

  const txs: LedgerTransaction[] = [
    makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 60000 }),
    makeTx({ id: 2, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 27500, paidBy: 'Office Account' }),
    makeTx({ id: 3, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 12500, paidBy: 'Office Account' }),
    // Registered Stamp Duty: 10,000 base + 1,500 Additional Charges = 11,500 Total Payment
    makeTx({
      id: 4,
      txDate: '2026-12-01',
      direction: 'EXPENSE',
      entryType: 'Stamp Duty',
      amount: 11500,
      additionalCharges: 1500,
      paidBy: 'Office Account',
      paymentMethod: 'Cash',
    }),
    // Walk-in Stamp Duty with 2,000 Additional Charges -> must NOT affect Registered case
    makeTx({
      id: 5,
      txDate: '2026-12-01',
      direction: 'EXPENSE',
      entryType: 'Stamp Duty',
      amount: 7000,
      additionalCharges: 2000,
      clientId: null,
      caseId: null,
      walkinName: 'Walk-in Party',
      paidBy: 'Office Account',
      paymentMethod: 'Cash',
    }),
  ];

  // Registered case only sees txs linked to its caseId (id 1..4)
  const caseFin = computeCaseFinancials(
    budget,
    txs.filter((t) => t.caseId === 'CASE-2026-0001')
  );
  assert.equal(caseFin.stampDutyPaid, 10000); // Base stamp duty only
  assert.equal(caseFin.allMandatoryTaxesPaid, true);
  assert.equal(caseFin.originalGrandTotal, 60000);
  assert.equal(caseFin.additionalClientExpenses, 1500);
  assert.equal(caseFin.additionalExpenseBalance, 1500);
  assert.equal(caseFin.clientBalance, 1500); // Client owes additional 1,500 once
  assert.equal(caseFin.totalExpensesPaid, 51500); // 27,500 + 12,500 + 11,500
  assert.equal(caseFin.companyProfit, 10000); // Original profit stays intact

  // Daily Receipt Closing uses full total payments (11,500 + 7,000 + 40,000 = 58,500 expenses vs 60,000 income -> 1,500 closing)
  const daily = computeDailyBalanceSummary('2026-12-01', txs);
  assert.equal(daily.totalReceipts, 60000);
  assert.equal(daily.totalPayments, 58500);
  assert.equal(daily.closingBalance, 1500);

  // Client later reimburses the 1,500 Additional Charges
  const afterReimburse = computeCaseFinancials(budget, [
    ...txs.filter((t) => t.caseId === 'CASE-2026-0001'),
    makeTx({
      id: 6,
      txDate: '2026-12-02',
      direction: 'INCOME',
      entryType: 'Client Payment',
      amount: 1500,
      paymentPurpose: 'ADDITIONAL_EXPENSE',
    }),
  ]);
  assert.equal(afterReimburse.clientBalance, 0);
  assert.equal(afterReimburse.additionalExpensePaid, 1500);
  assert.equal(afterReimburse.clientPaid, 61500);
});

test('CEO funding is excluded from Today Income and Daily Closing while preserved in Cash/Bank, and Deposit to CEO reduces Closing & Cash/Bank', () => {
  const txs: LedgerTransaction[] = [
    // Day 1: CEO puts 100,000 into Bank + Client pays 40,000 in Cash + Company pays Stamp Duty 10,000 Cash
    makeTx({ id: 1, txDate: '2026-12-01', direction: 'INCOME', entryType: 'CEO Funds Received', amount: 100000, paymentMethod: 'Bank', caseId: null, clientId: null }),
    makeTx({ id: 2, txDate: '2026-12-01', direction: 'INCOME', entryType: 'Client Payment', amount: 40000, paymentMethod: 'Cash' }),
    makeTx({ id: 3, txDate: '2026-12-01', direction: 'EXPENSE', entryType: 'Stamp Duty', amount: 10000, paidBy: 'Office Account', paymentMethod: 'Cash' }),
    // Day 2: Company transfers 25,000 from Bank to CEO using "Deposit to CEO"
    makeTx({ id: 4, txDate: '2026-12-02', direction: 'EXPENSE', entryType: 'Deposit to CEO', amount: 25000, paidBy: 'Office Account', paymentMethod: 'Bank', caseId: null, clientId: null }),
  ];

  const day1 = computeDailyBalanceSummary('2026-12-01', txs);
  assert.equal(day1.previousDayClosing, 0);
  assert.equal(day1.totalReceipts, 40000); // CEO Funds Received excluded!
  assert.equal(day1.totalPayments, 10000);
  assert.equal(day1.closingBalance, 30000); // 0 + 40,000 - 10,000
  assert.equal(day1.ceoFundingBank, 100000);
  assert.equal(day1.ceoFundingTotal, 100000);
  assert.equal(day1.cashClosing, 30000);
  assert.equal(day1.bankClosing, 100000); // Physical Bank includes CEO funding!

  const day2 = computeDailyBalanceSummary('2026-12-02', txs);
  assert.equal(day2.previousDayClosing, 30000); // Carries forward Daily Closing, NOT Cash+Bank
  assert.equal(day2.totalReceipts, 0);
  assert.equal(day2.totalPayments, 25000); // Deposit to CEO counts in Today's Expenses
  assert.equal(day2.closingBalance, 5000); // 30,000 + 0 - 25,000
  assert.equal(day2.cashClosing, 30000);
  assert.equal(day2.bankClosing, 75000); // 100,000 - 25,000

  const hist = computeDailyBalanceHistory(txs);
  assert.equal(hist.days.length, 2);
  assert.equal(hist.days[0].closingBalance, 30000);
  assert.equal(hist.days[1].openingBalance, 30000);
  assert.equal(hist.days[1].totalExpenses, 25000);
  assert.equal(hist.days[1].closingBalance, 5000);
  assert.equal(hist.currentClosingBalance, 5000);
});

test('Client Outstanding Receipt qualifies completed cases with unpaid client balance OR unpaid taxes/fees, groups per client, and excludes settled or OPEN cases', () => {
  const cases = [
    // Case 1 (Client A): COMPLETED, Client Remaining = 20,000, Taxes Remaining = 0 -> QUALIFIES
    {
      caseId: 'CASE-2026-0001',
      applicationId: 'APP-01',
      clientId: '35202-1111111-1',
      clientName: 'Ali Khan',
      mouza: 'Johar',
      caseStatus: 'COMPLETED' as const,
      createdAt: '2026-12-01T09:00:00Z',
      completedAt: '2026-12-05T10:00:00Z',
      sellerGainTax: 27500,
      purchaserAdvanceTax: 12500,
      stampDuty: 10000,
      registrationFee: 0,
      applicationFee: 0,
      verificationFee: 0,
      otherCharges: 10000,
      originalGrandTotal: 60000,
      budgetedOptionalFees: 10000,
    },
    // Case 2 (Client A): COMPLETED, Client Remaining = 0, Taxes Remaining = 15,000 -> QUALIFIES (multi-case client!)
    {
      caseId: 'CASE-2026-0002',
      applicationId: 'APP-02',
      clientId: '35202-1111111-1',
      clientName: 'Ali Khan',
      mouza: 'Model Town',
      caseStatus: 'COMPLETED' as const,
      createdAt: '2026-12-02T09:00:00Z',
      completedAt: '2026-12-06T10:00:00Z',
      sellerGainTax: 27500,
      purchaserAdvanceTax: 12500,
      stampDuty: 10000,
      registrationFee: 5000,
      applicationFee: 0,
      verificationFee: 0,
      otherCharges: 0,
      originalGrandTotal: 55000,
      budgetedOptionalFees: 5000,
    },
    // Case 3 (Client B): COMPLETED, 100% client paid & 100% taxes/fees paid -> EXCLUDED
    {
      caseId: 'CASE-2026-0003',
      applicationId: 'APP-03',
      clientId: '35202-2222222-2',
      clientName: 'Bilal Tariq',
      mouza: 'DHA',
      caseStatus: 'COMPLETED' as const,
      createdAt: '2026-12-02T09:00:00Z',
      completedAt: '2026-12-06T10:00:00Z',
      sellerGainTax: 20000,
      purchaserAdvanceTax: 10000,
      stampDuty: 5000,
      registrationFee: 0,
      applicationFee: 0,
      verificationFee: 0,
      otherCharges: 5000,
      originalGrandTotal: 40000,
      budgetedOptionalFees: 5000,
    },
    // Case 4 (Client C): OPEN -> EXCLUDED even though unpaid
    {
      caseId: 'CASE-2026-0004',
      applicationId: 'APP-04',
      clientId: '35202-3333333-3',
      clientName: 'Usman Raza',
      mouza: 'Bahria',
      caseStatus: 'OPEN' as const,
      createdAt: '2026-12-03T09:00:00Z',
      completedAt: '',
      sellerGainTax: 20000,
      purchaserAdvanceTax: 10000,
      stampDuty: 5000,
      registrationFee: 0,
      applicationFee: 0,
      verificationFee: 0,
      otherCharges: 0,
      originalGrandTotal: 35000,
      budgetedOptionalFees: 0,
    },
  ];

  const txs: LedgerTransaction[] = [
    // Case 1: Client paid 40k/60k (Rem 20k); all taxes (50k) + otherCharges (10k) paid (Taxes Rem 0)
    makeTx({ id: 1, txDate: '2026-12-02', direction: 'INCOME', entryType: 'Client Payment', amount: 40000, caseId: 'CASE-2026-0001', clientId: '35202-1111111-1' }),
    makeTx({ id: 2, txDate: '2026-12-02', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 27500, paidBy: 'Office Account', caseId: 'CASE-2026-0001', clientId: '35202-1111111-1' }),
    makeTx({ id: 3, txDate: '2026-12-02', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 12500, paidBy: 'Office Account', caseId: 'CASE-2026-0001', clientId: '35202-1111111-1' }),
    makeTx({ id: 4, txDate: '2026-12-02', direction: 'EXPENSE', entryType: 'Stamp Duty', amount: 10000, paidBy: 'Office Account', caseId: 'CASE-2026-0001', clientId: '35202-1111111-1' }),
    makeTx({ id: 5, txDate: '2026-12-02', direction: 'EXPENSE', entryType: 'Other Charges', amount: 10000, paidBy: 'Office Account', caseId: 'CASE-2026-0001', clientId: '35202-1111111-1' }),
    // Case 2: Client paid full 55k (Rem 0); Gain Tax + Advance Tax paid (40k/55k -> Stamp 10k + Reg 5k = 15k Taxes Rem)
    makeTx({ id: 6, txDate: '2026-12-03', direction: 'INCOME', entryType: 'Client Payment', amount: 55000, caseId: 'CASE-2026-0002', clientId: '35202-1111111-1' }),
    makeTx({ id: 7, txDate: '2026-12-03', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 27500, paidBy: 'Office Account', caseId: 'CASE-2026-0002', clientId: '35202-1111111-1' }),
    makeTx({ id: 8, txDate: '2026-12-03', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 12500, paidBy: 'Office Account', caseId: 'CASE-2026-0002', clientId: '35202-1111111-1' }),
    // Future payment on 2026-12-10 should NOT apply when reporting as of 2026-12-07
    makeTx({ id: 9, txDate: '2026-12-10', direction: 'INCOME', entryType: 'Client Payment', amount: 20000, caseId: 'CASE-2026-0001', clientId: '35202-1111111-1' }),
    // Case 3: Settled completely
    makeTx({ id: 10, txDate: '2026-12-04', direction: 'INCOME', entryType: 'Client Payment', amount: 40000, caseId: 'CASE-2026-0003', clientId: '35202-2222222-2' }),
    makeTx({ id: 11, txDate: '2026-12-04', direction: 'EXPENSE', entryType: 'Gain Tax', amount: 20000, paidBy: 'Office Account', caseId: 'CASE-2026-0003', clientId: '35202-2222222-2' }),
    makeTx({ id: 12, txDate: '2026-12-04', direction: 'EXPENSE', entryType: 'Advance Tax', amount: 10000, paidBy: 'Office Account', caseId: 'CASE-2026-0003', clientId: '35202-2222222-2' }),
    makeTx({ id: 13, txDate: '2026-12-04', direction: 'EXPENSE', entryType: 'Stamp Duty', amount: 5000, paidBy: 'Office Account', caseId: 'CASE-2026-0003', clientId: '35202-2222222-2' }),
    makeTx({ id: 14, txDate: '2026-12-04', direction: 'EXPENSE', entryType: 'Other Charges', amount: 5000, paidBy: 'Office Account', caseId: 'CASE-2026-0003', clientId: '35202-2222222-2' }),
  ];

  const reportAsOf7 = computeClientOutstandingReceipt({
    asOfDate: '2026-12-07',
    utcToday: '2026-12-16',
    cases,
    transactions: txs,
  });

  assert.equal(reportAsOf7.clients.length, 1);
  assert.equal(reportAsOf7.clients[0].clientId, '35202-1111111-1');
  assert.equal(reportAsOf7.clients[0].cases.length, 2);
  assert.equal(reportAsOf7.clients[0].cases[0].clientRemainingBalance, 20000);
  assert.equal(reportAsOf7.clients[0].cases[0].taxesFeesRemaining, 0);
  assert.equal(reportAsOf7.clients[0].cases[1].clientRemainingBalance, 0);
  assert.equal(reportAsOf7.clients[0].cases[1].taxesFeesRemaining, 15000);

  // Combined totals for Client A keep client remaining (20k) strictly separate from taxes/fees remaining (15k)
  assert.equal(reportAsOf7.clients[0].combinedTotals.caseTotalAmount, 115000);
  assert.equal(reportAsOf7.clients[0].combinedTotals.clientTotalPaid, 95000);
  assert.equal(reportAsOf7.clients[0].combinedTotals.clientRemainingBalance, 20000);
  assert.equal(reportAsOf7.clients[0].combinedTotals.totalTaxesFees, 115000);
  assert.equal(reportAsOf7.clients[0].combinedTotals.taxesFeesPaid, 100000);
  assert.equal(reportAsOf7.clients[0].combinedTotals.taxesFeesRemaining, 15000);

  assert.equal(reportAsOf7.overallTotals.clientCount, 1);
  assert.equal(reportAsOf7.overallTotals.caseCount, 2);
  assert.equal(reportAsOf7.overallTotals.clientRemainingBalance, 20000);
  assert.equal(reportAsOf7.overallTotals.taxesFeesRemaining, 15000);

  // As of 2026-12-12 (after Case 1 client payment of 20,000), only Case 2 remains qualifying!
  const reportAsOf12 = computeClientOutstandingReceipt({
    asOfDate: '2026-12-12',
    utcToday: '2026-12-16',
    cases,
    transactions: txs,
  });
  assert.equal(reportAsOf12.clients[0].cases.length, 1);
  assert.equal(reportAsOf12.clients[0].cases[0].caseId, 'CASE-2026-0002');
  assert.equal(reportAsOf12.overallTotals.clientRemainingBalance, 0);
  assert.equal(reportAsOf12.overallTotals.taxesFeesRemaining, 15000);
});



