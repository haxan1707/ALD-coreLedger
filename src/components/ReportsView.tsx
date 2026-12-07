import React, { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { api } from '../lib/api.ts';
import { exportDailyFinancialReceiptPdf, exportDailyReportPdf } from '../lib/pdfExport.ts';
import { formatCurrency } from '../shared/financialEngine.ts';
import type { CompanyInfo, DailyBalanceSummary, LedgerTransaction } from '../shared/types.ts';

function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

export const ReportsView: React.FC = () => {
  const [selectedDate, setSelectedDate] = useState(todayISO());
  const [activeReport, setActiveReport] = useState<'receipt' | 'daily'>('receipt');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reportData, setReportData] = useState<{
    date: string;
    companyInfo: CompanyInfo;
    dailyBalance: DailyBalanceSummary;
    dailyFinancialReceipt: {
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
    };
    dailyReportTransactions: LedgerTransaction[];
  } | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    api
      .getDailyReports(selectedDate)
      .then((res) => setReportData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load reports.'))
      .finally(() => setLoading(false));
  }, [selectedDate]);

  const handlePrint = () => {
    window.print();
  };

  const handleExportPdf = () => {
    if (!reportData) return;
    if (activeReport === 'receipt') {
      exportDailyFinancialReceiptPdf({
        date: reportData.date,
        companyInfo: reportData.companyInfo,
        dailyBalance: reportData.dailyBalance,
        ...reportData.dailyFinancialReceipt,
      });
    } else {
      exportDailyReportPdf({
        date: reportData.date,
        companyInfo: reportData.companyInfo,
        transactions: reportData.dailyReportTransactions,
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Printable Financial Reports</h2>
          <p className="text-sm text-slate-500">
            View, print (A4), or export PDF for any historical or current date
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveReport('receipt')}
              className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeReport === 'receipt'
                  ? 'bg-white text-blue-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Daily Financial Receipt
            </button>
            <button
              type="button"
              onClick={() => setActiveReport('daily')}
              className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeReport === 'daily'
                  ? 'bg-white text-violet-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Daily Report
            </button>
          </div>

          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            aria-label="Report date"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
          />

          <button
            type="button"
            onClick={handlePrint}
            disabled={!reportData}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:border-blue-300 hover:text-blue-700 whitespace-nowrap transition-colors"
          >
            <Printer className="w-4 h-4" />
            <span>Print A4</span>
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            disabled={!reportData}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Export PDF</span>
          </button>
        </div>
      </div>

      {loading && <div className="p-8 text-center text-sm text-slate-500">Generating report...</div>}
      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {!loading && reportData && activeReport === 'receipt' && (
        <div className="print-sheet bg-white border border-slate-200 rounded-xl p-8 max-w-[210mm] mx-auto space-y-6">
          <div className="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
            <div>
              <h3 className="text-xl font-bold text-slate-900">
                {reportData.companyInfo?.companyName || 'ALD CoreLedger'}
              </h3>
              <div className="text-sm font-semibold text-slate-700">Daily Financial Receipt</div>
              {(reportData.companyInfo?.registrationNumber ||
                reportData.companyInfo?.phone ||
                reportData.companyInfo?.address) && (
                <div className="text-[11px] text-slate-500 mt-1">
                  {[
                    reportData.companyInfo.registrationNumber
                      ? `Reg/NTN: ${reportData.companyInfo.registrationNumber}`
                      : '',
                    reportData.companyInfo.phone ? `Tel: ${reportData.companyInfo.phone}` : '',
                    reportData.companyInfo.address,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              )}
            </div>
            <div className="text-xs font-mono text-slate-600 sm:text-right">
              <div>Date: {reportData.date}</div>
              <div>Generated: {new Date().toLocaleString()}</div>
            </div>
          </div>

          {/* Opening & Closing + Cash / Bank Details */}
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Opening, Closing &amp; Cash / Bank Reconciliation
            </h4>
            <table className="w-full text-xs border border-slate-300">
              <thead className="bg-slate-100 text-slate-700">
                <tr>
                  <th className="py-2 px-3 text-left border-b border-slate-300">Line Item</th>
                  <th className="py-2 px-3 text-right border-b border-slate-300">Combined (PKR)</th>
                  <th className="py-2 px-3 text-right border-b border-slate-300">Office Cash</th>
                  <th className="py-2 px-3 text-right border-b border-slate-300">Office Bank</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                <tr>
                  <td className="py-2 px-3 font-sans text-slate-800">
                    Previous Day Closing / Opening Balance
                  </td>
                  <td className="py-2 px-3 text-right">
                    {formatCurrency(reportData.dailyBalance.openingBalance)}
                  </td>
                  <td className="py-2 px-3 text-right">
                    {formatCurrency(reportData.dailyBalance.cashOpening)}
                  </td>
                  <td className="py-2 px-3 text-right">
                    {formatCurrency(reportData.dailyBalance.bankOpening)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-sans text-slate-800">Total Receipts (+)</td>
                  <td className="py-2 px-3 text-right text-emerald-700">
                    {formatCurrency(reportData.dailyBalance.totalReceipts)}
                  </td>
                  <td className="py-2 px-3 text-right">
                    {formatCurrency(reportData.dailyBalance.cashReceipts)}
                  </td>
                  <td className="py-2 px-3 text-right">
                    {formatCurrency(reportData.dailyBalance.bankReceipts)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-sans text-slate-800">Total Expenses (−)</td>
                  <td className="py-2 px-3 text-right text-red-700">
                    {formatCurrency(reportData.dailyBalance.totalPayments)}
                  </td>
                  <td className="py-2 px-3 text-right">
                    {formatCurrency(reportData.dailyBalance.cashPayments)}
                  </td>
                  <td className="py-2 px-3 text-right">
                    {formatCurrency(reportData.dailyBalance.bankPayments)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-sans font-semibold text-slate-900">
                    Daily Net Gain (Receipts − Expenses)
                  </td>
                  <td
                    className={`py-2 px-3 text-right font-semibold ${
                      reportData.dailyBalance.netGain >= 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {reportData.dailyBalance.netGain >= 0 ? '+' : ''}
                    {formatCurrency(reportData.dailyBalance.netGain)}
                  </td>
                  <td className="py-2 px-3 text-right text-slate-600">
                    {formatCurrency(
                      reportData.dailyBalance.cashReceipts - reportData.dailyBalance.cashPayments
                    )}
                  </td>
                  <td className="py-2 px-3 text-right text-slate-600">
                    {formatCurrency(
                      reportData.dailyBalance.bankReceipts - reportData.dailyBalance.bankPayments
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-sans text-slate-800">
                    Internal Cash / Bank Transfers (Net)
                  </td>
                  <td className="py-2 px-3 text-right">0</td>
                  <td className="py-2 px-3 text-right">
                    {formatCurrency(
                      reportData.dailyBalance.cashTransfersIn -
                        reportData.dailyBalance.cashTransfersOut
                    )}
                  </td>
                  <td className="py-2 px-3 text-right">
                    {formatCurrency(
                      reportData.dailyBalance.bankTransfersIn -
                        reportData.dailyBalance.bankTransfersOut
                    )}
                  </td>
                </tr>
                <tr className="bg-slate-50 font-bold">
                  <td className="py-2 px-3 font-sans text-slate-900">Closing Balance</td>
                  <td className="py-2 px-3 text-right text-slate-900">
                    {formatCurrency(reportData.dailyBalance.closingBalance)}
                  </td>
                  <td className="py-2 px-3 text-right text-slate-900">
                    {formatCurrency(reportData.dailyBalance.cashClosing)}
                  </td>
                  <td className="py-2 px-3 text-right text-slate-900">
                    {formatCurrency(reportData.dailyBalance.bankClosing)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <ReceiptSection
            title="Client Funds Received"
            rows={reportData.dailyFinancialReceipt.clientFundsReceived}
            total={reportData.dailyFinancialReceipt.totals.clientFundsReceivedTotal}
          />
          <ReceiptSection
            title="Company Income (Walking Client, Filer Fee Received & Other Company Income)"
            rows={reportData.dailyFinancialReceipt.companyIncome}
            total={reportData.dailyFinancialReceipt.totals.companyIncomeTotal}
          />
          <ReceiptSection
            title="Government Taxes & Fees Paid"
            rows={reportData.dailyFinancialReceipt.taxesAndFeesPaid}
            total={reportData.dailyFinancialReceipt.totals.taxesAndFeesPaidTotal}
          />
          <ReceiptSection
            title="Office, Filer Fee & Operating Expenses"
            rows={reportData.dailyFinancialReceipt.officeExpenses}
            total={reportData.dailyFinancialReceipt.totals.officeExpensesTotal}
          />
          <ReceiptSection
            title="Office, CEO & Manager Financial Activity"
            rows={[
              ...reportData.dailyFinancialReceipt.ceoActivity,
              ...reportData.dailyFinancialReceipt.managerActivity,
              ...reportData.dailyFinancialReceipt.internalTransfers,
            ]}
            total={[
              ...reportData.dailyFinancialReceipt.ceoActivity,
              ...reportData.dailyFinancialReceipt.managerActivity,
              ...reportData.dailyFinancialReceipt.internalTransfers,
            ].reduce((s, t) => s + t.amount, 0)}
          />
        </div>
      )}

      {!loading && reportData && activeReport === 'daily' && (
        <div className="print-sheet bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="border-b-2 border-slate-900 pb-3 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                {reportData.companyInfo?.companyName || 'ALD CoreLedger'} — Daily Report
              </h3>
              <div className="text-xs text-slate-600">
                Complete transaction audit register including active, corrected, and voided entries
              </div>
              {(reportData.companyInfo?.registrationNumber ||
                reportData.companyInfo?.phone ||
                reportData.companyInfo?.address) && (
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {[
                    reportData.companyInfo.registrationNumber
                      ? `Reg/NTN: ${reportData.companyInfo.registrationNumber}`
                      : '',
                    reportData.companyInfo.phone ? `Tel: ${reportData.companyInfo.phone}` : '',
                    reportData.companyInfo.address,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              )}
            </div>
            <div className="text-xs font-mono text-slate-600">
              Date: {reportData.date} · {reportData.dailyReportTransactions.length} entries
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border border-slate-300">
              <thead className="bg-slate-100 text-slate-700 border-b border-slate-300">
                <tr>
                  <th className="py-2 px-2.5 font-semibold">Date</th>
                  <th className="py-2 px-2.5 font-semibold">Client ID &amp; Name</th>
                  <th className="py-2 px-2.5 font-semibold">Case / App ID</th>
                  <th className="py-2 px-2.5 font-semibold">Description</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Amount</th>
                  <th className="py-2 px-2.5 font-semibold">Category / Type</th>
                  <th className="py-2 px-2.5 font-semibold">Source &amp; Method</th>
                  <th className="py-2 px-2.5 font-semibold">Account</th>
                  <th className="py-2 px-2.5 font-semibold">Created / Modified</th>
                  <th className="py-2 px-2.5 font-semibold">Status &amp; Correction Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {reportData.dailyReportTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="p-6 text-center text-slate-500">
                      No transactions recorded on {reportData.date}.
                    </td>
                  </tr>
                ) : (
                  reportData.dailyReportTransactions.map((tx) => (
                    <tr key={tx.id} className={tx.status === 'DELETED' ? 'bg-red-50/40' : ''}>
                      <td className="py-2 px-2.5 font-mono whitespace-nowrap">{tx.txDate}</td>
                      <td className="py-2 px-2.5">
                        {tx.clientId ? (
                          <div>
                            <div className="font-mono">{tx.clientId}</div>
                            <div>{tx.clientName}</div>
                          </div>
                        ) : tx.walkinName ? (
                          <span>Walk-in: {tx.walkinName}</span>
                        ) : tx.entryType === 'Stamp Duty' ? (
                          <span>Walk-in / Unregistered</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 px-2.5 font-mono">
                        {tx.caseId ? (
                          <div>
                            <div>{tx.caseId}</div>
                            <div className="text-slate-500">{tx.applicationId}</div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 px-2.5">
                        <div>{tx.description}</div>
                        {tx.entryType === 'Stamp Duty' && (tx.additionalCharges || 0) > 0 && (
                          <div className="text-[11px] font-mono text-violet-700">
                            Stamp Duty: PKR{' '}
                            {formatCurrency(Math.max(0, tx.amount - (tx.additionalCharges || 0)))} +
                            Add&apos;l Charges: PKR {formatCurrency(tx.additionalCharges || 0)}
                          </div>
                        )}
                        {tx.otherChargesDescription && (
                          <div className="text-slate-600 font-medium">
                            Other Charges: {tx.otherChargesDescription}
                          </div>
                        )}
                        {tx.referenceNumber && (
                          <div className="text-[11px] font-mono text-slate-500">
                            Ref: {tx.referenceNumber}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums font-medium">
                        {formatCurrency(tx.amount)}
                      </td>
                      <td className="py-2 px-2.5">
                        <div>{tx.direction}</div>
                        <div className="text-slate-600">{tx.entryType}</div>
                        {tx.paymentPurpose === 'ADDITIONAL_EXPENSE' && (
                          <div className="text-[10px] font-semibold text-violet-700">
                            Additional Client Expense
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2.5">
                        <div>{tx.paidBy || 'Receipt'}</div>
                        <div className="text-slate-500">{tx.paymentMethod}</div>
                      </td>
                      <td className="py-2 px-2.5">{tx.accountAffected}</td>
                      <td className="py-2 px-2.5">
                        <div>By: {tx.createdBy}</div>
                        {tx.modifiedBy && <div>Mod: {tx.modifiedBy}</div>}
                      </td>
                      <td className="py-2 px-2.5">
                        <div className="font-semibold">{tx.status}</div>
                        {tx.correctionDetails && (
                          <div className="text-[11px] text-amber-800">{tx.correctionDetails}</div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

const ReceiptSection: React.FC<{
  title: string;
  rows: LedgerTransaction[];
  total: number;
}> = ({ title, rows, total }) => (
  <div>
    <div className="flex items-center justify-between border-b border-slate-200 pb-1.5 mb-2">
      <h4 className="text-xs font-semibold text-slate-800">{title}</h4>
      <span className="text-xs font-mono font-semibold tabular-nums text-slate-900">
        Subtotal: PKR {formatCurrency(total)}
      </span>
    </div>
    {rows.length === 0 ? (
      <div className="text-xs text-slate-400 italic py-1">No entries for this category.</div>
    ) : (
      <table className="w-full text-xs">
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.id} className="align-top">
              <td className="py-2 pr-3 font-medium text-slate-800 w-36">
                <div>{r.entryType}</div>
                {r.paymentPurpose === 'ADDITIONAL_EXPENSE' && (
                  <div className="text-[10px] font-semibold text-violet-700">
                    Additional Expense
                  </div>
                )}
              </td>
              <td className="py-2 pr-3 text-slate-600 w-44">
                {r.caseId
                  ? `${r.clientName} (${r.caseId})`
                  : r.walkinName
                    ? `Walk-in: ${r.walkinName}`
                    : r.entryType === 'Stamp Duty'
                      ? 'Walk-in / Unregistered'
                      : 'Company'}
              </td>
              <td className="py-2 pr-3 text-slate-700">
                <div>{r.description}</div>
                {r.entryType === 'Stamp Duty' && (r.additionalCharges || 0) > 0 && (
                  <div className="text-[11px] font-mono text-violet-700">
                    Stamp Duty: PKR{' '}
                    {formatCurrency(Math.max(0, r.amount - (r.additionalCharges || 0)))} +
                    Additional Charges: PKR {formatCurrency(r.additionalCharges || 0)}
                  </div>
                )}
                {r.otherChargesDescription && (
                  <div className="text-[11px] text-slate-500">
                    Other Charges: {r.otherChargesDescription}
                  </div>
                )}
                {r.referenceNumber && (
                  <div className="text-[11px] font-mono text-slate-500">
                    Ref: {r.referenceNumber}
                  </div>
                )}
              </td>
              <td className="py-2 pr-3 text-slate-500">
                {r.paymentMethod} · {r.accountAffected}
              </td>
              <td className="py-2 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                {formatCurrency(r.amount)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </div>
);
