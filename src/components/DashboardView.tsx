import React, { useEffect, useState } from 'react';
import { Calendar, ChevronRight, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatCurrency } from '../shared/financialEngine.ts';
import type { AuditLogEntry, DailyBalanceSummary, LedgerTransaction } from '../shared/types.ts';

interface DashboardViewProps {
  onOpenClient: (clientId: string) => void;
  onOpenCase: (caseId: string) => void;
  onOpenDailyHistory: () => void;
}

function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onOpenClient,
  onOpenCase,
  onOpenDailyHistory,
}) => {
  const [selectedDate, setSelectedDate] = useState(todayISO());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showOutstandingModal, setShowOutstandingModal] = useState(false);

  const [data, setData] = useState<{
    financialsVisible: boolean;
    kpis: {
      todaysTotalIncome: number;
      todaysTotalReceipts: number;
      todaysTotalExpenses: number;
      previousDayClosing: number;
      todaysClosingBalance: number;
      totalClientOutstanding: number;
      officeCashBalance: number;
      officeBankBalance: number;
      combinedCashBankBalance: number;
      ceoPayableBalance: number;
      managerPayableBalance: number;
    } | null;
    dailyBalance: DailyBalanceSummary | null;
    clientOutstandingList: Array<{
      clientId: string;
      clientName: string;
      caseId: string;
      applicationId: string;
      grandTotal: number;
      clientPaid: number;
      originalClientPaid: number;
      additionalClientExpenses: number;
      additionalExpensePaid: number;
      clientBalance: number;
    }>;
    todaysTransactions: LedgerTransaction[];
    recentActivities: AuditLogEntry[];
  } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getDashboard(selectedDate)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedDate]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
        {error}
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Executive Financial Overview</h2>
          <p className="text-sm text-slate-500">
            Daily balances, receipts, expenses, and centralized case obligations
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="dashboard-date" className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-slate-400" />
            <span>Summary Date</span>
          </label>
          <input
            id="dashboard-date"
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
        </div>
      </div>

      {!data.financialsVisible ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
          Financial summaries are restricted to authorized accounts personnel. Use Client Profiles
          and Case Access to manage non-financial client and transfer records.
        </div>
      ) : (
        <>
          {/* 9 Dashboard KPI Tiles (No Gain Metrics — Uses Income, Expenses, Previous Closing, and Daily Closing) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="bg-lime-100 border border-lime-200 rounded-xl p-4 shadow-sm">
              <div className="text-xs font-semibold text-lime-800">Today&apos;s Income</div>
              <div
                data-testid="todays-income"
                className="mt-2 text-2xl font-bold font-mono tabular-nums text-lime-800"
              >
                PKR {formatCurrency(data.kpis?.todaysTotalIncome ?? 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Client &amp; company income on {selectedDate} (excludes CEO funding)
              </div>
            </div>

            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 shadow-sm">
              <div className="text-xs font-semibold text-emerald-800">Today&apos;s Expenses</div>
              <div
                data-testid="todays-expenses"
                className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-800"
              >
                PKR {formatCurrency(data.kpis?.todaysTotalExpenses ?? 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                All company-paid expenses &amp; Deposit to CEO on {selectedDate}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Previous Day Closing</div>
              <div
                data-testid="previous-day-closing"
                className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900"
              >
                PKR {formatCurrency(data.kpis?.previousDayClosing ?? 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Carried forward as opening balance for {selectedDate}
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenDailyHistory}
              className="text-left bg-orange-50 border border-orange-200 rounded-xl p-4 hover:border-orange-400 transition-colors focus:outline-none focus:ring-2 focus:ring-orange-300 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  Today&apos;s Closing Balance
                </span>
                <ChevronRight className="w-4 h-4 text-blue-600" />
              </div>
              <div
                data-testid="todays-closing-balance"
                className="mt-2 text-2xl font-bold font-mono tabular-nums text-orange-700"
              >
                PKR {formatCurrency(data.kpis?.todaysClosingBalance ?? 0)}
              </div>
              <div className="mt-1 text-xs text-blue-700 font-medium">
                Previous Closing + Income − Expenses · View Daily Balance History
              </div>
            </button>

            <button
              type="button"
              onClick={() => setShowOutstandingModal(true)}
              className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-blue-400 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  Client Outstanding / Remaining
                </span>
                <ChevronRight className="w-4 h-4 text-blue-600" />
              </div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-orange-700">
                PKR {formatCurrency(data.kpis?.totalClientOutstanding ?? 0)}
              </div>
              <div className="mt-1 text-xs text-blue-700 font-medium">
                {data.clientOutstandingList.length} active case(s) · View details
              </div>
            </button>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Office Cash Balance</div>
              <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                PKR {formatCurrency(data.kpis?.officeCashBalance ?? 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                Combined Cash + Bank: PKR {formatCurrency(data.kpis?.combinedCashBankBalance ?? 0)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Office Bank Balance</div>
              <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                PKR {formatCurrency(data.kpis?.officeBankBalance ?? 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                Closing Bank as of {selectedDate}: PKR {formatCurrency(data.dailyBalance?.bankClosing ?? 0)}
              </div>
            </div>

            <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 shadow-sm">
              <div className="text-xs font-semibold text-rose-800">CEO Payable Balance</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-rose-800">
                PKR {formatCurrency(data.kpis?.ceoPayableBalance ?? 0)}
              </div>
            </div>

            <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 shadow-sm">
              <div className="text-xs font-semibold text-orange-800">Manager Payable Balance</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-orange-800">
                PKR {formatCurrency(data.kpis?.managerPayableBalance ?? 0)}
              </div>
            </div>
          </div>

          {/* Daily Balance Summary */}
          {data.dailyBalance && (
            <div className="bg-slate-50/80 border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-200/80">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Daily Balance Summary ({selectedDate})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Closing Balance = Previous Closing + Today&apos;s Income − Today&apos;s Expenses
                    (CEO funding &amp; internal transfers excluded from Income and Daily Closing)
                  </p>
                </div>
                <div className="text-xs text-blue-700 font-mono tabular-nums font-medium">
                  Daily Closing: PKR {formatCurrency(data.dailyBalance.closingBalance)}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                <div>
                  <div className="text-xs text-slate-500">Previous Day Closing</div>
                  <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900">
                    PKR {formatCurrency(data.dailyBalance.previousDayClosing)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Today&apos;s Opening</div>
                  <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900">
                    PKR {formatCurrency(data.dailyBalance.openingBalance)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Today&apos;s Income (+)</div>
                  <div className="mt-1 text-base font-semibold font-mono tabular-nums text-emerald-700">
                    PKR {formatCurrency(data.dailyBalance.totalReceipts)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Today&apos;s Expenses (−)</div>
                  <div className="mt-1 text-base font-semibold font-mono tabular-nums text-red-700">
                    PKR {formatCurrency(data.dailyBalance.totalPayments)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Today&apos;s Closing</div>
                  <div className="mt-1 text-base font-bold font-mono tabular-nums text-blue-700">
                    PKR {formatCurrency(data.dailyBalance.closingBalance)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-200/80 text-xs font-mono tabular-nums">
                <div>
                  <span className="text-slate-500">Cash Opening:</span>{' '}
                  <span className="font-semibold text-slate-800">
                    PKR {formatCurrency(data.dailyBalance.cashOpening)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Cash Closing:</span>{' '}
                  <span className="font-semibold text-slate-900">
                    PKR {formatCurrency(data.dailyBalance.cashClosing)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Bank Opening:</span>{' '}
                  <span className="font-semibold text-slate-800">
                    PKR {formatCurrency(data.dailyBalance.bankOpening)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Bank Closing:</span>{' '}
                  <span className="font-semibold text-slate-900">
                    PKR {formatCurrency(data.dailyBalance.bankClosing)}
                  </span>
                </div>
              </div>

              {data.dailyBalance.ceoFundingTotal > 0 && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2 text-xs text-amber-900 font-mono">
                  CEO Funding on {selectedDate}: PKR {formatCurrency(data.dailyBalance.ceoFundingTotal)}{' '}
                  (Recorded under CEO Payable &amp; physical Cash/Bank; excluded from Today&apos;s
                  Income &amp; Daily Closing).
                </div>
              )}
            </div>
          )}

          {/* Today's Transactions */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Today&apos;s Transactions ({selectedDate})
              </h3>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {data.todaysTransactions.length} entries
              </span>
            </div>

            {data.todaysTransactions.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 text-center">
                No transactions recorded for {selectedDate}.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Type</th>
                      <th className="py-2.5 px-4 font-medium">Client / Case</th>
                      <th className="py-2.5 px-4 font-medium">Description</th>
                      <th className="py-2.5 px-4 font-medium">Source &amp; Method</th>
                      <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.todaysTransactions.map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50/75">
                        <td className="py-2.5 px-4 font-medium text-slate-900">
                          <div>{tx.entryType}</div>
                          {tx.paymentPurpose === 'ADDITIONAL_EXPENSE' && (
                            <div className="text-[11px] font-medium text-violet-700">
                              Additional Client Expense
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          {tx.caseId ? (
                            <button
                              type="button"
                              onClick={() => onOpenCase(tx.caseId!)}
                              className="text-blue-700 hover:underline font-mono text-xs"
                            >
                              {tx.clientName} · {tx.caseId}
                            </button>
                          ) : tx.walkinName ? (
                            <span className="text-slate-700">Walk-in: {tx.walkinName}</span>
                          ) : tx.entryType === 'Stamp Duty' ? (
                            <span className="text-slate-700">Walk-in / Unregistered Client</span>
                          ) : (
                            <span>Company / General</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">
                          <div>{tx.description}</div>
                          {tx.entryType === 'Stamp Duty' && (tx.additionalCharges || 0) > 0 && (
                            <div className="text-xs font-mono text-violet-700">
                              Stamp Duty: PKR{' '}
                              {formatCurrency(Math.max(0, tx.amount - (tx.additionalCharges || 0)))}{' '}
                              + Additional Charges: PKR {formatCurrency(tx.additionalCharges || 0)}
                            </div>
                          )}
                          {tx.otherChargesDescription && (
                            <div className="text-xs text-slate-500">
                              Other Charges: {tx.otherChargesDescription}
                            </div>
                          )}
                          {tx.referenceNumber && (
                            <div className="text-xs font-mono text-slate-500">
                              Ref: {tx.referenceNumber}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600">
                          {tx.accountAffected} · {tx.paymentMethod}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium ${
                            tx.direction === 'INCOME'
                              ? 'text-emerald-700'
                              : tx.direction === 'EXPENSE'
                                ? 'text-slate-900'
                                : 'text-slate-600'
                          }`}
                        >
                          {tx.direction === 'INCOME' ? '+' : tx.direction === 'EXPENSE' ? '−' : ''}
                          {formatCurrency(tx.amount)}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600">{tx.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Recent Activities (Audit Trail) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h3 className="text-base font-semibold text-slate-900">Recent Activities</h3>
        </div>
        {data.recentActivities.length === 0 ? (
          <div className="p-6 text-sm text-slate-500 text-center">No recent activity logged.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.recentActivities.slice(0, 8).map((act) => (
              <div
                key={act.id}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-sm"
              >
                <div className="text-slate-800">
                  <span className="font-medium">{act.action.replace(/_/g, ' ')}</span>
                  <span className="text-slate-400 mx-2">·</span>
                  <span className="font-mono text-xs text-slate-600">
                    {act.entityType} #{act.entityId}
                  </span>
                </div>
                <div className="text-xs text-slate-500 font-mono">
                  {act.performedBy} · {new Date(act.performedAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Client Outstanding Detail Modal */}
      {showOutstandingModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="outstanding-modal-title"
            className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 id="outstanding-modal-title" className="text-lg font-bold text-slate-900">
                  Client Outstanding &amp; Remaining Balances
                </h3>
                <p className="text-xs text-slate-500">
                  Click any Client ID to open the master profile or Case ID to view case details.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOutstandingModal(false)}
                aria-label="Close outstanding balances dialog"
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-auto flex-1">
              {data.clientOutstandingList.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  All cases have zero outstanding client balance.
                </div>
              ) : (
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="py-3 px-4 font-medium">Client ID</th>
                      <th className="py-3 px-4 font-medium">Client Name</th>
                      <th className="py-3 px-4 font-medium">Case ID</th>
                      <th className="py-3 px-4 font-medium">Application ID</th>
                      <th className="py-3 px-4 font-medium text-right">Grand Total</th>
                      <th className="py-3 px-4 font-medium text-right">Add&apos;l Expenses</th>
                      <th className="py-3 px-4 font-medium text-right">Client Paid</th>
                      <th className="py-3 px-4 font-medium text-right">Client Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.clientOutstandingList.map((row) => (
                      <tr key={row.caseId} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setShowOutstandingModal(false);
                              onOpenClient(row.clientId);
                            }}
                            className="text-slate-900 font-medium underline-offset-2 hover:underline"
                          >
                            {row.clientId}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-slate-800">{row.clientName}</td>
                        <td className="py-3 px-4 font-mono text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setShowOutstandingModal(false);
                              onOpenCase(row.caseId);
                            }}
                            className="text-emerald-700 font-medium underline-offset-2 hover:underline"
                          >
                            {row.caseId}
                          </button>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600">
                          {row.applicationId}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {formatCurrency(row.grandTotal)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-violet-700">
                          {formatCurrency(row.additionalClientExpenses)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                          {formatCurrency(row.clientPaid)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-amber-700">
                          {formatCurrency(row.clientBalance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
