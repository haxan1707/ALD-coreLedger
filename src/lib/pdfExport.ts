import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCurrency } from '../shared/financialEngine.ts';
import type { CompanyInfo, DailyBalanceSummary, LedgerTransaction } from '../shared/types.ts';

export function exportDailyFinancialReceiptPdf(params: {
  date: string;
  companyInfo?: CompanyInfo;
  dailyBalance: DailyBalanceSummary;
  clientFundsReceived: LedgerTransaction[];
  companyIncome: LedgerTransaction[];
  officeExpenses: LedgerTransaction[];
  taxesAndFeesPaid: LedgerTransaction[];
  ceoActivity: LedgerTransaction[];
  managerActivity: LedgerTransaction[];
  internalTransfers: LedgerTransaction[];
  totals: {
    clientFundsReceivedTotal: number;
    companyIncomeTotal: number;
    officeExpensesTotal: number;
    taxesAndFeesPaidTotal: number;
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
    head: [['Balance Summary', 'Combined (PKR)', 'Office Cash (PKR)', 'Office Bank (PKR)']],
    body: [
      [
        'Previous Day Closing / Opening',
        formatCurrency(dailyBalance.openingBalance),
        formatCurrency(dailyBalance.cashOpening),
        formatCurrency(dailyBalance.bankOpening),
      ],
      [
        'Total Receipts (+)',
        formatCurrency(dailyBalance.totalReceipts),
        formatCurrency(dailyBalance.cashReceipts),
        formatCurrency(dailyBalance.bankReceipts),
      ],
      [
        'Total Expenses (-)',
        formatCurrency(dailyBalance.totalPayments),
        formatCurrency(dailyBalance.cashPayments),
        formatCurrency(dailyBalance.bankPayments),
      ],
      [
        'Daily Net Gain (Receipts - Expenses)',
        `${dailyBalance.netGain >= 0 ? '+' : ''}${formatCurrency(dailyBalance.netGain)}`,
        formatCurrency(dailyBalance.cashReceipts - dailyBalance.cashPayments),
        formatCurrency(dailyBalance.bankReceipts - dailyBalance.bankPayments),
      ],
      [
        'Internal Transfers (Net)',
        '0',
        formatCurrency(dailyBalance.cashTransfersIn - dailyBalance.cashTransfersOut),
        formatCurrency(dailyBalance.bankTransfersIn - dailyBalance.bankTransfersOut),
      ],
      [
        'Closing Balance',
        formatCurrency(dailyBalance.closingBalance),
        formatCurrency(dailyBalance.cashClosing),
        formatCurrency(dailyBalance.bankClosing),
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], fontSize: 9 },
    styles: { fontSize: 8.5 },
  });

  const sections: Array<{ title: string; rows: LedgerTransaction[]; subtotal: number }> = [
    {
      title: 'Client Funds Received',
      rows: params.clientFundsReceived,
      subtotal: totals.clientFundsReceivedTotal,
    },
    {
      title: 'Company Income (Walking Client, Filer Fee Received & Other Income)',
      rows: params.companyIncome,
      subtotal: totals.companyIncomeTotal,
    },
    {
      title: 'Government Taxes & Fees Paid',
      rows: params.taxesAndFeesPaid,
      subtotal: totals.taxesAndFeesPaidTotal,
    },
    {
      title: 'Office, Filer Fee & Operating Expenses',
      rows: params.officeExpenses,
      subtotal: totals.officeExpensesTotal,
    },
    {
      title: 'CEO & Manager Financial Activity',
      rows: [...params.ceoActivity, ...params.managerActivity],
      subtotal: [...params.ceoActivity, ...params.managerActivity].reduce((s, t) => s + t.amount, 0),
    },
    {
      title: 'Internal Cash / Bank Transfers',
      rows: params.internalTransfers,
      subtotal: params.internalTransfers.reduce((s, t) => s + t.amount, 0),
    },
  ];

  let currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  for (const sec of sections) {
    if (currentY > 255) {
      doc.addPage();
      currentY = 18;
    }
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`${sec.title} (Total: PKR ${formatCurrency(sec.subtotal)})`, 14, currentY);

    autoTable(doc, {
      startY: currentY + 2,
      head: [['Type', 'Client / Case', 'Description', 'Method / Source', 'Amount (PKR)']],
      body:
        sec.rows.length > 0
          ? sec.rows.map((t) => [
              t.paymentPurpose === 'ADDITIONAL_EXPENSE'
                ? `${t.entryType}\n(Additional Client Expense)`
                : t.entryType,
              t.caseId
                ? `${t.clientName || ''} (${t.caseId})`
                : t.walkinName
                  ? `Walk-in: ${t.walkinName}`
                  : t.entryType === 'Stamp Duty'
                    ? 'Walk-in / Unregistered'
                    : 'Company / General',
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
              `${t.paymentMethod} | ${t.accountAffected}`,
              formatCurrency(t.amount),
            ])
          : [['—', 'No entries recorded for this date', '—', '—', '0']],
      theme: 'striped',
      headStyles: { fillColor: [51, 65, 85], fontSize: 8 },
      styles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });

    currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;
  }

  doc.save(`ALD-Daily-Financial-Receipt-${date}.pdf`);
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
