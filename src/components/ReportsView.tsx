import React, { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  exportClientOutstandingReceiptPdf,
  exportDailyFinancialReceiptPdf,
  exportDailyReportPdf,
} from '../lib/pdfExport.ts';
import { formatCurrency, getOfficeExpensePortion } from '../shared/financialEngine.ts';
import type {
  ClientOutstandingReport,
  CompanyInfo,
  DailyBalanceSummary,
  LedgerTransaction,
} from '../shared/types.ts';

function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

export const ReportsView: React.FC = () => {
  const [selectedDate, setSelectedDate] = useState(todayISO());
  const [activeReport, setActiveReport] = useState<'receipt' | 'outstanding' | 'daily'>('receipt');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reportData, setReportData] = useState<{
    date: string;
    companyInfo: CompanyInfo;
    dailyBalance: DailyBalanceSummary;
    dailyFinancialReceipt: {
      incomeItems: LedgerTransaction[];
      expenseItems: LedgerTransaction[];
      expenseCategoryTotals: Array<{ category: string; count: number; total: number }>;
      depositToCeoItems: LedgerTransaction[];
      clientFundsReceived: LedgerTransaction[];
      companyIncome: LedgerTransaction[];
      officeExpenses: LedgerTransaction[];
      taxesAndFeesPaid: LedgerTransaction[];
      ceoActivity: LedgerTransaction[];
      managerActivity: LedgerTransaction[];
      internalTransfers: LedgerTransaction[];
      totals: {
        previousClosing: number;
        todayIncomeTotal: number;
        todayExpensesTotal: number;
        todayClosing: number;
        depositToCeoTotal: number;
        clientFundsReceivedTotal: number;
        companyIncomeTotal: number;
        officeExpensesTotal: number;
        taxesAndFeesPaidTotal: number;
      };
    };
    dailyReportTransactions: LedgerTransaction[];
  } | null>(null);
  const [outstandingData, setOutstandingData] = useState<
    (ClientOutstandingReport & { companyInfo: CompanyInfo }) | null
  >(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    if (activeReport === 'outstanding') {
      api
        .getClientOutstandingReport(selectedDate)
        .then((res) => {
          if (active) setOutstandingData(res);
        })
        .catch((err) => {
          if (active) setError(err instanceof Error ? err.message : 'Failed to load report.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      api
        .getDailyReports(selectedDate)
        .then((res) => {
          if (active) setReportData(res);
        })
        .catch((err) => {
          if (active) setError(err instanceof Error ? err.message : 'Failed to load reports.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
    };
  }, [selectedDate, activeReport]);

  const handlePrint = () => {
    window.print();
  };

  const canExport =
    activeReport === 'outstanding' ? Boolean(outstandingData) : Boolean(reportData);

  const handleExportPdf = () => {
    if (activeReport === 'outstanding') {
      if (!outstandingData) return;
      exportClientOutstandingReceiptPdf({
        report: outstandingData,
        companyInfo: outstandingData.companyInfo,
      });
      return;
    }
    if (!reportData) return;
    if (activeReport === 'receipt') {
      exportDailyFinancialReceiptPdf({
        date: reportData.date,
        companyInfo: reportData.companyInfo,
        dailyBalance: reportData.dailyBalance,
        incomeItems: reportData.dailyFinancialReceipt.incomeItems,
        expenseItems: reportData.dailyFinancialReceipt.expenseItems,
        expenseCategoryTotals: reportData.dailyFinancialReceipt.expenseCategoryTotals,
        depositToCeoItems: reportData.dailyFinancialReceipt.depositToCeoItems,
        ceoActivity: reportData.dailyFinancialReceipt.ceoActivity,
        managerActivity: reportData.dailyFinancialReceipt.managerActivity,
        internalTransfers: reportData.dailyFinancialReceipt.internalTransfers,
        totals: reportData.dailyFinancialReceipt.totals,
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
            View, print (A4), or export PDF for Daily Financial Receipt, Client Outstanding Receipt,
            and Daily Report
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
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
              onClick={() => setActiveReport('outstanding')}
              className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeReport === 'outstanding'
                  ? 'bg-white text-amber-800 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Client Outstanding Receipt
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
            disabled={!canExport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:border-blue-300 hover:text-blue-700 whitespace-nowrap transition-colors disabled:opacity-50"
          >
            <Printer className="w-4 h-4" />
            <span>Print A4</span>
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            disabled={!canExport}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap transition-colors disabled:opacity-50"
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

      {/* ---------------- 1. DAILY FINANCIAL RECEIPT ---------------- */}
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

          {/* Daily Financial Summary (Previous Closing + Today's Income - Today's Expenses = Today's Closing) */}
          <div className="space-y-4">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Daily Financial Summary
              </h4>
              <table className="w-full text-xs border border-slate-300">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="py-2 px-3 text-left border-b border-slate-300">Summary Line</th>
                    <th className="py-2 px-3 text-right border-b border-slate-300">Amount (PKR)</th>
                    <th className="py-2 px-3 text-left border-b border-slate-300">Accounting Rule</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                  <tr>
                    <td className="py-2 px-3 font-sans text-slate-800">Previous Day Closing</td>
                    <td className="py-2 px-3 text-right text-slate-900">
                      {formatCurrency(reportData.dailyFinancialReceipt.totals.previousClosing)}
                    </td>
                    <td className="py-2 px-3 font-sans text-[11px] text-slate-500">
                      Carried forward from prior business day
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans text-slate-800">Today&apos;s Income (+)</td>
                    <td className="py-2 px-3 text-right text-emerald-700 font-semibold">
                      {formatCurrency(reportData.dailyFinancialReceipt.totals.todayIncomeTotal)}
                    </td>
                    <td className="py-2 px-3 font-sans text-[11px] text-slate-500">
                      Client payments &amp; company income (excludes CEO funding)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans text-slate-800">Today&apos;s Expenses (−)</td>
                    <td className="py-2 px-3 text-right text-red-700 font-semibold">
                      {formatCurrency(reportData.dailyFinancialReceipt.totals.todayExpensesTotal)}
                    </td>
                    <td className="py-2 px-3 font-sans text-[11px] text-slate-500">
                      All company-paid expenses including taxes, fees &amp; Deposit to CEO
                    </td>
                  </tr>
                  <tr className="bg-slate-50 font-bold">
                    <td className="py-2 px-3 font-sans text-slate-900">Today&apos;s Closing Balance</td>
                    <td className="py-2 px-3 text-right text-blue-700">
                      {formatCurrency(reportData.dailyFinancialReceipt.totals.todayClosing)}
                    </td>
                    <td className="py-2 px-3 font-sans text-[11px] text-slate-600 font-normal">
                      Previous Closing + Today&apos;s Income − Today&apos;s Expenses
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Physical Cash & Bank Reconciliation */}
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Physical Cash &amp; Bank Reconciliation
              </h4>
              <table className="w-full text-xs border border-slate-300">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="py-2 px-3 text-left border-b border-slate-300">Cash / Bank Movement</th>
                    <th className="py-2 px-3 text-right border-b border-slate-300">Office Cash</th>
                    <th className="py-2 px-3 text-right border-b border-slate-300">Office Bank</th>
                    <th className="py-2 px-3 text-right border-b border-slate-300">Combined Cash + Bank</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                  <tr>
                    <td className="py-2 px-3 font-sans text-slate-800">Opening Balance</td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(reportData.dailyBalance.cashOpening)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(reportData.dailyBalance.bankOpening)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(
                        reportData.dailyBalance.cashOpening + reportData.dailyBalance.bankOpening
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans text-slate-800">
                      Physical Receipts (+ incl. CEO/Manager funding)
                    </td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(reportData.dailyBalance.cashReceipts)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(reportData.dailyBalance.bankReceipts)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(
                        reportData.dailyBalance.cashReceipts + reportData.dailyBalance.bankReceipts
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans text-slate-800">Physical Payments (−)</td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(reportData.dailyBalance.cashPayments)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(reportData.dailyBalance.bankPayments)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(
                        reportData.dailyBalance.cashPayments + reportData.dailyBalance.bankPayments
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-sans text-slate-800">
                      Internal Cash / Bank Transfers (Net)
                    </td>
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
                    <td className="py-2 px-3 text-right">0</td>
                  </tr>
                  <tr className="bg-slate-50 font-bold">
                    <td className="py-2 px-3 font-sans text-slate-900">Closing Physical Balance</td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(reportData.dailyBalance.cashClosing)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(reportData.dailyBalance.bankClosing)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {formatCurrency(
                        reportData.dailyBalance.cashClosing + reportData.dailyBalance.bankClosing
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* A. Today's Income */}
          <ReceiptSection
            title="1. Today's Income (Client Payments & Company Income — Excludes CEO Funding)"
            rows={reportData.dailyFinancialReceipt.incomeItems}
            total={reportData.dailyFinancialReceipt.totals.todayIncomeTotal}
          />

          {/* B1. Expense Category Totals */}
          <div>
            <div className="flex items-center justify-between border-b border-slate-200 pb-1.5 mb-2">
              <h4 className="text-xs font-semibold text-slate-800">
                2. Today&apos;s Expenses — Category Totals
              </h4>
              <span className="text-xs font-mono font-semibold tabular-nums text-slate-900">
                Total Expenses: PKR{' '}
                {formatCurrency(reportData.dailyFinancialReceipt.totals.todayExpensesTotal)}
              </span>
            </div>
            <table className="w-full text-xs border border-slate-200">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="py-1.5 px-3 text-left border-b border-slate-200">Expense Category</th>
                  <th className="py-1.5 px-3 text-right border-b border-slate-200">Transactions</th>
                  <th className="py-1.5 px-3 text-right border-b border-slate-200">
                    Category Total (PKR)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reportData.dailyFinancialReceipt.expenseCategoryTotals.map((cat) => (
                  <tr key={cat.category} className={cat.total > 0 ? 'bg-white' : 'text-slate-400'}>
                    <td className="py-1.5 px-3 font-medium">{cat.category}</td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums">{cat.count}</td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums font-medium">
                      {formatCurrency(cat.total)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-bold text-slate-900 border-t border-slate-300">
                  <td className="py-2 px-3">Overall Total Expenses</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {reportData.dailyFinancialReceipt.expenseItems.length}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-red-700">
                    {formatCurrency(reportData.dailyFinancialReceipt.totals.todayExpensesTotal)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* B2. All Individual Expense Transactions */}
          <ReceiptSection
            title="3. All Individual Expense Transactions (Every Paid Expense Listed Separately)"
            rows={reportData.dailyFinancialReceipt.expenseItems}
            total={reportData.dailyFinancialReceipt.totals.todayExpensesTotal}
            useOfficePortion
          />

          {/* B3. Deposit to CEO (Bank or Cash) */}
          <ReceiptSection
            title="4. Deposit to CEO (Bank or Cash — Included in Today's Expenses; Separate from CEO Payable)"
            rows={reportData.dailyFinancialReceipt.depositToCeoItems}
            total={reportData.dailyFinancialReceipt.totals.depositToCeoTotal}
            useOfficePortion
          />

          {/* Excluded Reference Activity: CEO Payable, Manager Payable & Transfers */}
          <ReceiptSection
            title="5. Excluded Reference Activity (CEO Funds Received / Repayments, Manager Funding & Transfers)"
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

      {/* ---------------- 2. CLIENT OUTSTANDING RECEIPT ---------------- */}
      {!loading && outstandingData && activeReport === 'outstanding' && (
        <div className="space-y-4">
          <div className="no-print grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Qualifying Clients / Cases</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                {outstandingData.overallTotals.clientCount} / {outstandingData.overallTotals.caseCount}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Total Case Amount</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                PKR {formatCurrency(outstandingData.overallTotals.caseTotalAmount)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Total Client Paid</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700">
                PKR {formatCurrency(outstandingData.overallTotals.clientTotalPaid)}
              </div>
            </div>
            <div className="bg-white border border-amber-200 bg-amber-50/40 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-amber-900">
                Client Remaining Balance
              </div>
              <div
                data-testid="outstanding-client-remaining-total"
                className="mt-1 text-base font-bold font-mono tabular-nums text-amber-800"
              >
                PKR {formatCurrency(outstandingData.overallTotals.clientRemainingBalance)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Total Taxes / Fees Paid</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                PKR {formatCurrency(outstandingData.overallTotals.taxesFeesPaid)}
              </div>
              <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                of PKR {formatCurrency(outstandingData.overallTotals.totalTaxesFees)}
              </div>
            </div>
            <div className="bg-white border border-violet-200 bg-violet-50/40 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-violet-900">
                Taxes / Fees Remaining
              </div>
              <div
                data-testid="outstanding-taxes-remaining-total"
                className="mt-1 text-base font-bold font-mono tabular-nums text-violet-800"
              >
                PKR {formatCurrency(outstandingData.overallTotals.taxesFeesRemaining)}
              </div>
            </div>
          </div>

          <div className="print-sheet bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="border-b-2 border-slate-900 pb-3 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {outstandingData.companyInfo?.companyName || 'ALD CoreLedger'} — Client
                  Outstanding Receipt
                </h3>
                <div className="text-xs text-slate-600">
                  Completed Cases Only · Included when Client Remaining Balance &gt; 0 or Taxes /
                  Fees Remaining &gt; 0 (Client Balances and Taxes/Fees tracked separately)
                </div>
                {(outstandingData.companyInfo?.registrationNumber ||
                  outstandingData.companyInfo?.phone ||
                  outstandingData.companyInfo?.address) && (
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {[
                      outstandingData.companyInfo.registrationNumber
                        ? `Reg/NTN: ${outstandingData.companyInfo.registrationNumber}`
                        : '',
                      outstandingData.companyInfo.phone
                        ? `Tel: ${outstandingData.companyInfo.phone}`
                        : '',
                      outstandingData.companyInfo.address,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
              </div>
              <div className="text-xs font-mono text-slate-600 sm:text-right whitespace-nowrap shrink-0">
                <div>As of Date: {outstandingData.date}</div>
                <div>
                  Clients: {outstandingData.overallTotals.clientCount} · Qualifying Cases:{' '}
                  {outstandingData.overallTotals.caseCount}
                </div>
              </div>
            </div>

            {outstandingData.clients.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 border border-slate-200 rounded-lg">
                No completed cases with unpaid Client Remaining Balance or unpaid Taxes / Fees as of{' '}
                {outstandingData.date}.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border border-slate-300">
                  <thead className="bg-slate-100 text-slate-700 border-b border-slate-300">
                    <tr>
                      <th className="py-2 px-2.5 font-semibold">Client Name &amp; ID</th>
                      <th className="py-2 px-2.5 font-semibold">Application / Case ID</th>
                      <th className="py-2 px-2.5 font-semibold">Status</th>
                      <th className="py-2 px-2.5 font-semibold text-right">Case Total Amount</th>
                      <th className="py-2 px-2.5 font-semibold text-right">Client Total Paid</th>
                      <th className="py-2 px-2.5 font-semibold text-right">
                        Client Remaining Balance
                      </th>
                      <th className="py-2 px-2.5 font-semibold text-right">Total Taxes / Fees</th>
                      <th className="py-2 px-2.5 font-semibold text-right">Taxes / Fees Paid</th>
                      <th className="py-2 px-2.5 font-semibold text-right">
                        Taxes / Fees Remaining
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {outstandingData.clients.map((grp) => (
                      <React.Fragment key={grp.clientId}>
                        {grp.cases.map((cs, idx) => (
                          <tr key={cs.caseId} className="hover:bg-slate-50/75">
                            <td className="py-2 px-2.5">
                              <div className="font-semibold text-slate-900">{grp.clientName}</div>
                              <div className="font-mono text-[11px] text-slate-500">
                                {grp.clientId}
                              </div>
                              {grp.cases.length > 1 && idx === 0 && (
                                <div className="text-[10px] font-medium text-blue-700 mt-0.5">
                                  {grp.cases.length} qualifying cases
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2.5 font-mono">
                              <div className="font-medium text-slate-900">{cs.applicationId}</div>
                              <div className="text-[11px] text-slate-500">{cs.caseId}</div>
                            </td>
                            <td className="py-2 px-2.5 font-semibold text-emerald-700">
                              {cs.caseStatus}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-900">
                              {formatCurrency(cs.caseTotalAmount)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums text-emerald-700">
                              {formatCurrency(cs.clientTotalPaid)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-amber-800">
                              {formatCurrency(cs.clientRemainingBalance)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-900">
                              {formatCurrency(cs.totalTaxesFees)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-700">
                              {formatCurrency(cs.taxesFeesPaid)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-violet-800">
                              {formatCurrency(cs.taxesFeesRemaining)}
                            </td>
                          </tr>
                        ))}

                        {grp.cases.length > 1 && (
                          <tr className="bg-blue-50/75 font-semibold text-slate-900 border-t border-blue-200">
                            <td colSpan={3} className="py-2 px-2.5 text-blue-950">
                              {grp.clientName} — Client Combined Totals ({grp.combinedTotals.caseCount}{' '}
                              cases)
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                              {formatCurrency(grp.combinedTotals.caseTotalAmount)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums text-emerald-800">
                              {formatCurrency(grp.combinedTotals.clientTotalPaid)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums text-amber-900">
                              {formatCurrency(grp.combinedTotals.clientRemainingBalance)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                              {formatCurrency(grp.combinedTotals.totalTaxesFees)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                              {formatCurrency(grp.combinedTotals.taxesFeesPaid)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums text-violet-900">
                              {formatCurrency(grp.combinedTotals.taxesFeesRemaining)}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-900 text-white font-bold">
                    <tr>
                      <td colSpan={3} className="py-2.5 px-2.5">
                        OVERALL REPORT TOTALS ({outstandingData.overallTotals.clientCount} Clients ·{' '}
                        {outstandingData.overallTotals.caseCount} Cases)
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(outstandingData.overallTotals.caseTotalAmount)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(outstandingData.overallTotals.clientTotalPaid)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-amber-300">
                        {formatCurrency(outstandingData.overallTotals.clientRemainingBalance)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(outstandingData.overallTotals.totalTaxesFees)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(outstandingData.overallTotals.taxesFeesPaid)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-violet-300">
                        {formatCurrency(outstandingData.overallTotals.taxesFeesRemaining)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------------- 3. DETAILED DAILY REPORT ---------------- */}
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
  useOfficePortion?: boolean;
}> = ({ title, rows, total, useOfficePortion = false }) => (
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
          {rows.map((r) => {
            const displayAmount = useOfficePortion ? getOfficeExpensePortion(r) : r.amount;
            return (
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
                        : r.entryType === 'Deposit to CEO'
                          ? 'Company → CEO'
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
                  {formatCurrency(displayAmount)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    )}
  </div>
);
