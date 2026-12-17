import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCurrency, getOfficeExpensePortion } from '../shared/financialEngine.ts';
import type {
  ClientOutstandingReport,
  CompanyInfo,
  DailyBalanceSummary,
  LedgerTransaction,
} from '../shared/types.ts';

function formatTxParty(t: LedgerTransaction): string {
  if (t.caseId) return `${t.clientName || ''} (${t.caseId})`;
  if (t.walkinName) return `Walk-in: ${t.walkinName}`;
  if (t.entryType === 'Stamp Duty') return 'Walk-in / Unregistered';
  if (t.entryType === 'Deposit to CEO') return 'Company → CEO';
  return 'Company / General';
}

function formatTxDescription(t: LedgerTransaction): string {
  return [
    t.description,
    t.entryType === 'Stamp Duty' && (t.additionalCharges || 0) > 0
      ? `Stamp Duty: PKR ${formatCurrency(
          Math.max(0, t.amount - (t.additionalCharges || 0))
        )} + Additional Charges: PKR ${formatCurrency(t.additionalCharges || 0)}`
      : '',
    t.otherChargesDescription ? `Other Charges: ${t.otherChargesDescription}` : '',
    t.referenceNumber ? `Ref: ${t.referenceNumber}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function exportDailyFinancialReceiptPdf(params: {
  date: string;
  companyInfo?: CompanyInfo;
  dailyBalance: DailyBalanceSummary;
  incomeItems: LedgerTransaction[];
  expenseItems: LedgerTransaction[];
  expenseCategoryTotals: Array<{ category: string; count: number; total: number }>;
  depositToCeoItems: LedgerTransaction[];
  ceoActivity: LedgerTransaction[];
  managerActivity: LedgerTransaction[];
  internalTransfers: LedgerTransaction[];
  totals: {
    previousClosing: number;
    todayIncomeTotal: number;
    todayExpensesTotal: number;
    todayClosing: number;
    depositToCeoTotal: number;
  };
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const { date, dailyBalance, totals, companyInfo } = params;

  const title = companyInfo?.companyName
    ? `${companyInfo.companyName} — Daily Financial Receipt`
    : 'ALD CoreLedger — Daily Financial Receipt';

  doc.setFontSize(14);
  doc.text(title, 14, 16);
  doc.setFontSize(9.5);
  doc.setTextColor(80);
  const metaLine = [
    `Report Date: ${date}`,
    companyInfo?.registrationNumber ? `Reg/NTN: ${companyInfo.registrationNumber}` : '',
    companyInfo?.phone ? `Tel: ${companyInfo.phone}` : '',
  ]
    .filter(Boolean)
    .join('   |   ');
  doc.text(metaLine, 14, 22);

  autoTable(doc, {
    startY: 28,
    head: [['Daily Financial Summary', 'Amount (PKR)', 'Notes']],
    body: [
      [
        'Previous Day Closing',
        formatCurrency(totals.previousClosing),
        'Carried forward from previous business day',
      ],
      [
        "Today's Income (+)",
        formatCurrency(totals.todayIncomeTotal),
        'Client payments & company income (excludes CEO funding)',
      ],
      [
        "Today's Expenses (-)",
        formatCurrency(totals.todayExpensesTotal),
        'All company-paid expenses including taxes, fees & Deposit to CEO',
      ],
      [
        "Today's Closing Balance",
        formatCurrency(totals.todayClosing),
        "Previous Closing + Today's Income - Today's Expenses",
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], fontSize: 9 },
    styles: { fontSize: 8.5 },
  });

  let currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;

  autoTable(doc, {
    startY: currentY,
    head: [['Physical Cash & Bank Reconciliation', 'Office Cash (PKR)', 'Office Bank (PKR)', 'Combined Cash + Bank']],
    body: [
      [
        'Opening Physical Balance',
        formatCurrency(dailyBalance.cashOpening),
        formatCurrency(dailyBalance.bankOpening),
        formatCurrency(dailyBalance.cashOpening + dailyBalance.bankOpening),
      ],
      [
        'Physical Receipts (+ incl. CEO/Manager funding)',
        formatCurrency(dailyBalance.cashReceipts),
        formatCurrency(dailyBalance.bankReceipts),
        formatCurrency(dailyBalance.cashReceipts + dailyBalance.bankReceipts),
      ],
      [
        'Physical Payments (-)',
        formatCurrency(dailyBalance.cashPayments),
        formatCurrency(dailyBalance.bankPayments),
        formatCurrency(dailyBalance.cashPayments + dailyBalance.bankPayments),
      ],
      [
        'Internal Transfers (Net)',
        formatCurrency(dailyBalance.cashTransfersIn - dailyBalance.cashTransfersOut),
        formatCurrency(dailyBalance.bankTransfersIn - dailyBalance.bankTransfersOut),
        '0',
      ],
      [
        'Closing Physical Balance',
        formatCurrency(dailyBalance.cashClosing),
        formatCurrency(dailyBalance.bankClosing),
        formatCurrency(dailyBalance.cashClosing + dailyBalance.bankClosing),
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8.5 },
    styles: { fontSize: 8 },
  });

  currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  const ensureSpace = (needed = 40) => {
    if (currentY > 297 - needed) {
      doc.addPage();
      currentY = 18;
    }
  };

  // Section A: Today's Income
  ensureSpace();
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `1. Today's Income (Excludes CEO Funding) — Total: PKR ${formatCurrency(totals.todayIncomeTotal)}`,
    14,
    currentY
  );
  autoTable(doc, {
    startY: currentY + 2,
    head: [['Category', 'Client / Party', 'Description', 'Method', 'Amount (PKR)']],
    body:
      params.incomeItems.length > 0
        ? params.incomeItems.map((t) => [
            t.entryType,
            formatTxParty(t),
            formatTxDescription(t),
            `${t.paymentMethod} | ${t.accountAffected}`,
            formatCurrency(t.amount),
          ])
        : [['—', 'No income receipts recorded for this date', '—', '—', '0']],
    theme: 'striped',
    headStyles: { fillColor: [51, 65, 85], fontSize: 8 },
    styles: { fontSize: 7.5 },
    margin: { left: 14, right: 14 },
  });
  currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;

  // Section B1: Expense Category Totals
  ensureSpace(55);
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `2. Expense Category Totals — Overall Total: PKR ${formatCurrency(totals.todayExpensesTotal)}`,
    14,
    currentY
  );
  autoTable(doc, {
    startY: currentY + 2,
    head: [['Expense Category', 'Transactions', 'Category Total (PKR)']],
    body: [
      ...params.expenseCategoryTotals.map((row) => [
        row.category,
        String(row.count),
        formatCurrency(row.total),
      ]),
      ['TOTAL EXPENSES', String(params.expenseItems.length), formatCurrency(totals.todayExpensesTotal)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [51, 65, 85], fontSize: 8 },
    styles: { fontSize: 8 },
    margin: { left: 14, right: 14 },
  });
  currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;

  // Section B2: All Individual Expense Transactions
  ensureSpace();
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `3. All Individual Expense Transactions (${params.expenseItems.length}) — Total: PKR ${formatCurrency(totals.todayExpensesTotal)}`,
    14,
    currentY
  );
  autoTable(doc, {
    startY: currentY + 2,
    head: [['Category', 'Client / Case / Party', 'Description', 'Source & Method', 'Amount (PKR)']],
    body:
      params.expenseItems.length > 0
        ? params.expenseItems.map((t) => [
            t.paymentPurpose === 'ADDITIONAL_EXPENSE'
              ? `${t.entryType}\n(Additional Client Expense)`
              : t.entryType,
            formatTxParty(t),
            formatTxDescription(t),
            `${t.paymentMethod} | ${t.accountAffected}`,
            formatCurrency(getOfficeExpensePortion(t)),
          ])
        : [['—', 'No expenses paid by company on this date', '—', '—', '0']],
    theme: 'striped',
    headStyles: { fillColor: [51, 65, 85], fontSize: 8 },
    styles: { fontSize: 7.5 },
    margin: { left: 14, right: 14 },
  });
  currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;

  // Section B3: Deposit to CEO (Bank or Cash)
  ensureSpace();
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `4. Deposit to CEO (Bank or Cash) — Included in Expenses Total: PKR ${formatCurrency(totals.depositToCeoTotal)}`,
    14,
    currentY
  );
  autoTable(doc, {
    startY: currentY + 2,
    head: [['Date', 'Payment Source', 'Description', 'Reference', 'Amount (PKR)']],
    body:
      params.depositToCeoItems.length > 0
        ? params.depositToCeoItems.map((t) => [
            t.txDate,
            t.paymentMethod,
            t.description + (t.remarks ? `\n${t.remarks}` : ''),
            t.referenceNumber || '—',
            formatCurrency(getOfficeExpensePortion(t)),
          ])
        : [['—', 'No Deposit to CEO recorded on this date', '—', '—', '0']],
    theme: 'striped',
    headStyles: { fillColor: [51, 65, 85], fontSize: 8 },
    styles: { fontSize: 7.5 },
    margin: { left: 14, right: 14 },
  });
  currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;

  // Excluded Reference Section: CEO Funding/Payable, Manager Payable & Internal Transfers
  const excludedRows = [...params.ceoActivity, ...params.managerActivity, ...params.internalTransfers];
  ensureSpace();
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('5. CEO Payable, Manager Payable & Internal Transfers (Excluded from Income / Daily Closing)', 14, currentY);
  autoTable(doc, {
    startY: currentY + 2,
    head: [['Type', 'Party / Case', 'Description', 'Account / Method', 'Amount (PKR)']],
    body:
      excludedRows.length > 0
        ? excludedRows.map((t) => [
            t.entryType,
            formatTxParty(t),
            formatTxDescription(t),
            `${t.paymentMethod} | ${t.accountAffected}`,
            formatCurrency(t.amount),
          ])
        : [['—', 'No CEO Payable, Manager Payable, or Transfer entries on this date', '—', '—', '0']],
    theme: 'striped',
    headStyles: { fillColor: [71, 85, 105], fontSize: 8 },
    styles: { fontSize: 7.5 },
    margin: { left: 14, right: 14 },
  });

  doc.save(`ALD-Daily-Financial-Receipt-${date}.pdf`);
}

export function exportClientOutstandingReceiptPdf(params: {
  report: ClientOutstandingReport;
  companyInfo?: CompanyInfo;
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const { report, companyInfo } = params;

  const title = companyInfo?.companyName
    ? `${companyInfo.companyName} — Client Outstanding Receipt`
    : 'ALD CoreLedger — Client Outstanding Receipt';

  doc.setFontSize(14);
  doc.text(title, 14, 15);
  doc.setFontSize(9.5);
  doc.setTextColor(80);
  const metaLine = [
    `As of Date: ${report.date}`,
    `Scope: Completed Cases with Outstanding Client Balance or Unpaid Taxes / Fees`,
    companyInfo?.registrationNumber ? `Reg/NTN: ${companyInfo.registrationNumber}` : '',
  ]
    .filter(Boolean)
    .join('   |   ');
  doc.text(metaLine, 14, 21);

  autoTable(doc, {
    startY: 26,
    head: [
      [
        'Clients',
        'Completed Cases',
        'Total Case Amount',
        'Client Total Paid',
        'Client Remaining Balance',
        'Total Taxes / Fees',
        'Taxes / Fees Paid',
        'Taxes / Fees Remaining',
      ],
    ],
    body: [
      [
        String(report.overallTotals.clientCount),
        String(report.overallTotals.caseCount),
        `PKR ${formatCurrency(report.overallTotals.caseTotalAmount)}`,
        `PKR ${formatCurrency(report.overallTotals.clientTotalPaid)}`,
        `PKR ${formatCurrency(report.overallTotals.clientRemainingBalance)}`,
        `PKR ${formatCurrency(report.overallTotals.totalTaxesFees)}`,
        `PKR ${formatCurrency(report.overallTotals.taxesFeesPaid)}`,
        `PKR ${formatCurrency(report.overallTotals.taxesFeesRemaining)}`,
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 8, fontStyle: 'bold' },
  });

  const rows: Array<Array<string>> = [];
  for (const grp of report.clients) {
    for (const cs of grp.cases) {
      rows.push([
        grp.clientName,
        grp.clientId,
        `${cs.applicationId}\n(${cs.caseId})`,
        cs.caseStatus,
        formatCurrency(cs.caseTotalAmount),
        formatCurrency(cs.clientTotalPaid),
        formatCurrency(cs.clientRemainingBalance),
        formatCurrency(cs.totalTaxesFees),
        formatCurrency(cs.taxesFeesPaid),
        formatCurrency(cs.taxesFeesRemaining),
      ]);
    }
    if (grp.cases.length > 1) {
      rows.push([
        `${grp.clientName} — Combined Total (${grp.combinedTotals.caseCount} cases)`,
        grp.clientId,
        'ALL QUALIFYING CASES',
        'COMPLETED',
        formatCurrency(grp.combinedTotals.caseTotalAmount),
        formatCurrency(grp.combinedTotals.clientTotalPaid),
        formatCurrency(grp.combinedTotals.clientRemainingBalance),
        formatCurrency(grp.combinedTotals.totalTaxesFees),
        formatCurrency(grp.combinedTotals.taxesFeesPaid),
        formatCurrency(grp.combinedTotals.taxesFeesRemaining),
      ]);
    }
  }

  const startY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;

  autoTable(doc, {
    startY,
    head: [
      [
        'Client Name',
        'Client ID (CNIC)',
        'Application ID / Case ID',
        'Status',
        'Case Total Amount',
        'Client Total Paid',
        'Client Remaining Balance',
        'Total Taxes / Fees',
        'Taxes / Fees Paid',
        'Taxes / Fees Remaining',
      ],
    ],
    body:
      rows.length > 0
        ? rows
        : [
            [
              '—',
              '—',
              'No completed cases with pending client balance or pending taxes/fees up to this date.',
              '—',
              '0',
              '0',
              '0',
              '0',
              '0',
              '0',
            ],
          ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], fontSize: 7.5 },
    styles: { fontSize: 7.2, cellPadding: 1.8 },
    didParseCell: (data) => {
      const rawRow = data.row.raw;
      const firstCell = Array.isArray(rawRow) ? String(rawRow[0] || '') : '';
      if (firstCell.includes('Combined Total')) {
        data.cell.styles.fillColor = [239, 246, 255];
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });

  doc.save(`ALD-Client-Outstanding-Receipt-${report.date}.pdf`);
}

export function exportDailyReportPdf(params: {
  date: string;
  companyInfo?: CompanyInfo;
  transactions: LedgerTransaction[];
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const title = params.companyInfo?.companyName
    ? `${params.companyInfo.companyName} — Detailed Daily Report`
    : 'ALD CoreLedger — Detailed Daily Report';
  doc.setFontSize(14);
  doc.text(title, 14, 16);
  doc.setFontSize(9.5);
  doc.setTextColor(80);
  doc.text(`Date: ${params.date}   |   Records: ${params.transactions.length}`, 14, 22);

  autoTable(doc, {
    startY: 27,
    head: [
      [
        'Date',
        'Client ID & Name',
        'Case / App ID',
        'Category / Type',
        'Description & Other Charges',
        'Amount',
        'Source & Method',
        'Account',
        'Created / Modified By',
        'Status / Corrections',
      ],
    ],
    body:
      params.transactions.length > 0
        ? params.transactions.map((t) => [
            t.txDate,
            t.clientId
              ? `${t.clientId}\n${t.clientName || ''}`
              : t.walkinName
                ? `Walk-in: ${t.walkinName}`
                : t.entryType === 'Stamp Duty'
                  ? 'Walk-in / Unregistered'
                  : '—',
            t.caseId ? `${t.caseId}\n${t.applicationId || ''}` : '—',
            `${t.direction}\n${t.entryType}${
              t.paymentPurpose === 'ADDITIONAL_EXPENSE' ? '\n(Additional Client Expense)' : ''
            }`,
            [
              t.description,
              t.entryType === 'Stamp Duty' && (t.additionalCharges || 0) > 0
                ? `Stamp Duty: PKR ${formatCurrency(
                    Math.max(0, t.amount - (t.additionalCharges || 0))
                  )} + Additional Charges: PKR ${formatCurrency(t.additionalCharges || 0)}`
                : '',
              t.otherChargesDescription ? `Other Charges: ${t.otherChargesDescription}` : '',
              t.referenceNumber ? `Ref: ${t.referenceNumber}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
            formatCurrency(t.amount),
            `${t.paidBy || 'Receipt'}\n${t.paymentMethod}`,
            t.accountAffected,
            `By: ${t.createdBy}${t.modifiedBy ? `\nMod: ${t.modifiedBy}` : ''}`,
            t.correctionDetails ? `${t.status}\n${t.correctionDetails}` : t.status,
          ])
        : [['—', 'No transactions on this date', '—', '—', '—', '0', '—', '—', '—', '—']],
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], fontSize: 7.5 },
    styles: { fontSize: 7, cellPadding: 1.8 },
  });

  doc.save(`ALD-Daily-Report-${params.date}.pdf`);
}
