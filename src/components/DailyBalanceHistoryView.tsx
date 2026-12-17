import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, Calendar, ChevronRight, Search } from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatCurrency } from '../shared/financialEngine.ts';
import type {
  DailyBalanceHistoryRow,
  DailyBalanceSummary,
  LedgerTransaction,
} from '../shared/types.ts';

interface DailyBalanceHistoryViewProps {
  onBackToDashboard: () => void;
  onOpenCase: (caseId: string) => void;
}

export const DailyBalanceHistoryView: React.FC<DailyBalanceHistoryViewProps> = ({
  onBackToDashboard,
  onOpenCase,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState<DailyBalanceHistoryRow[]>([]);
  const [currentClosingBalance, setCurrentClosingBalance] = useState(0);
  const [currentCash, setCurrentCash] = useState(0);
  const [currentBank, setCurrentBank] = useState(0);
  const [dateFilter, setDateFilter] = useState('');

  // Selected individual day detail
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [dayLoading, setDayLoading] = useState(false);
  const [dayError, setDayError] = useState<string | null>(null);
  const [dayDetail, setDayDetail] = useState<{
    date: string;
    dailyBalance: DailyBalanceSummary;
    transactions: LedgerTransaction[];
  } | null>(null);

  const loadHistory = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDailyBalanceHistory();
      setDays(res.days);
      setCurrentClosingBalance(res.currentClosingBalance);
      setCurrentCash(res.currentCashBalance);
      setCurrentBank(res.currentBankBalance);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load daily balance history.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const openDayDetail = async (txDate: string) => {
    setSelectedDay(txDate);
    setDayLoading(true);
    setDayError(null);
    try {
      const res = await api.getDailyBalanceDetail(txDate);
      setDayDetail(res);
    } catch (err) {
      setDayError(err instanceof Error ? err.message : 'Failed to load day detail.');
    } finally {
      setDayLoading(false);
    }
  };

  const filteredDays = useMemo(() => {
    const q = dateFilter.trim();
    if (!q) return days;
    return days.filter((d) => d.date.includes(q));
  }, [days, dateFilter]);

  const latestDay = days.length > 0 ? days[days.length - 1] : null;

  if (selectedDay) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setSelectedDay(null);
              setDayDetail(null);
            }}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Daily Balance History</span>
          </button>

          <div className="flex items-center gap-2">
            <label htmlFor="detail-jump-date" className="text-xs font-medium text-slate-600">
              Inspect Date:
            </label>
            <input
              id="detail-jump-date"
              type="date"
              value={selectedDay}
              onChange={(e) => {
                if (e.target.value) void openDayDetail(e.target.value);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        {dayLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading day details...</div>
        ) : dayError || !dayDetail ? (
          <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
            {dayError || 'Unable to load day detail.'}
          </div>
        ) : (
          <>
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-4">
                <div>
                  <div className="text-xs font-mono text-slate-500">Business Day Financial Detail</div>
                  <h2 className="text-xl font-bold text-slate-900 mt-0.5 font-mono">{dayDetail.date}</h2>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-500">
                    Closing Balance (Previous Closing + Income − Expenses)
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-blue-700">
                    PKR {formatCurrency(dayDetail.dailyBalance.closingBalance)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-sm">
                <div className="bg-slate-50 rounded-lg p-3 border border-slate-200/70">
                  <div className="text-xs text-slate-500">Previous Day Closing / Opening</div>
                  <div className="mt-1 font-mono font-semibold tabular-nums text-slate-900">
                    PKR {formatCurrency(dayDetail.dailyBalance.openingBalance)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-lg p-3 border border-slate-200/70">
                  <div className="text-xs text-slate-500">Today&apos;s Income (+)</div>
                  <div className="mt-1 font-mono font-semibold tabular-nums text-emerald-700">
                    PKR {formatCurrency(dayDetail.dailyBalance.totalReceipts)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-lg p-3 border border-slate-200/70">
                  <div className="text-xs text-slate-500">Today&apos;s Expenses (−)</div>
                  <div className="mt-1 font-mono font-semibold tabular-nums text-red-700">
                    PKR {formatCurrency(dayDetail.dailyBalance.totalPayments)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-lg p-3 border border-slate-200/70">
                  <div className="text-xs text-slate-500">Today&apos;s Closing</div>
                  <div className="mt-1 font-mono font-bold tabular-nums text-blue-700">
                    PKR {formatCurrency(dayDetail.dailyBalance.closingBalance)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-lg p-3 border border-slate-200/70">
                  <div className="text-xs text-slate-500">Cash (Opening → Closing)</div>
                  <div className="mt-1 font-mono font-semibold tabular-nums text-slate-900 text-xs">
                    {formatCurrency(dayDetail.dailyBalance.cashOpening)} →{' '}
                    <span className="text-slate-900 font-bold">
                      {formatCurrency(dayDetail.dailyBalance.cashClosing)}
                    </span>
                  </div>
                </div>
                <div className="bg-slate-50 rounded-lg p-3 border border-slate-200/70">
                  <div className="text-xs text-slate-500">Bank (Opening → Closing)</div>
                  <div className="mt-1 font-mono font-semibold tabular-nums text-slate-900 text-xs">
                    {formatCurrency(dayDetail.dailyBalance.bankOpening)} →{' '}
                    <span className="text-slate-900 font-bold">
                      {formatCurrency(dayDetail.dailyBalance.bankClosing)}
                    </span>
                  </div>
                </div>
              </div>

              {dayDetail.dailyBalance.ceoFundingTotal > 0 && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs text-amber-900 font-mono">
                  CEO Funding on {dayDetail.date}: PKR {formatCurrency(dayDetail.dailyBalance.ceoFundingTotal)}{' '}
                  (Added to CEO Payable &amp; physical Cash/Bank; excluded from Today&apos;s Income and
                  Daily Closing).
                </div>
              )}

              {(dayDetail.dailyBalance.cashTransfersIn > 0 ||
                dayDetail.dailyBalance.bankTransfersIn > 0) && (
                <div className="rounded-lg bg-blue-50 border border-blue-200 px-4 py-2.5 text-xs text-blue-900 font-mono">
                  Internal Cash / Bank Transfers recorded on this date: Cash In PKR{' '}
                  {formatCurrency(dayDetail.dailyBalance.cashTransfersIn)} / Out PKR{' '}
                  {formatCurrency(dayDetail.dailyBalance.cashTransfersOut)} · Bank In PKR{' '}
                  {formatCurrency(dayDetail.dailyBalance.bankTransfersIn)} / Out PKR{' '}
                  {formatCurrency(dayDetail.dailyBalance.bankTransfersOut)} (Excluded from Income and
                  Expenses).
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900">
                  Transactions on {dayDetail.date}
                </h3>
                <span className="text-xs font-mono text-slate-500">
                  {dayDetail.transactions.length} active entries
                </span>
              </div>

              {dayDetail.transactions.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No active transactions on {dayDetail.date}. Balances carried forward unchanged from
                  the previous active business day.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">ID / Type</th>
                        <th className="py-2.5 px-4 font-medium">Client / Case</th>
                        <th className="py-2.5 px-4 font-medium">Description</th>
                        <th className="py-2.5 px-4 font-medium">Source &amp; Method</th>
                        <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                        <th className="py-2.5 px-4 font-medium">By / Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dayDetail.transactions.map((tx) => {
                        const addCharges = tx.additionalCharges || 0;
                        const baseStamp =
                          tx.entryType === 'Stamp Duty' && addCharges > 0
                            ? Math.max(0, tx.amount - addCharges)
                            : null;
                        return (
                          <tr key={tx.id} className="hover:bg-slate-50/75">
                            <td className="py-2.5 px-4">
                              <div className="font-mono text-xs text-slate-500">#{tx.id}</div>
                              <div className="font-medium text-slate-900">{tx.entryType}</div>
                            </td>
                            <td className="py-2.5 px-4 text-xs text-slate-600">
                              {tx.caseId ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenCase(tx.caseId!)}
                                  className="text-blue-700 hover:underline font-mono"
                                >
                                  {tx.clientName} · {tx.caseId}
                                </button>
                              ) : tx.walkinName ? (
                                <span>Walk-in: {tx.walkinName}</span>
                              ) : tx.entryType === 'Stamp Duty' ? (
                                <span>Walk-in / Unregistered Client</span>
                              ) : tx.entryType === 'Deposit to CEO' ? (
                                <span>Company → CEO</span>
                              ) : (
                                <span>Company / General</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-slate-700">
                              <div>{tx.description}</div>
                              {baseStamp !== null && (
                                <div className="text-xs font-mono text-violet-700 mt-0.5">
                                  Stamp Duty: PKR {formatCurrency(baseStamp)} + Additional Charges:
                                  PKR {formatCurrency(addCharges)}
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
                            <td className="py-2.5 px-4 text-xs text-slate-500">
                              {tx.createdBy} · {tx.status}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline mb-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Dashboard</span>
          </button>
          <h2 className="text-xl font-bold text-slate-900">Daily Balance History</h2>
          <p className="text-sm text-slate-500">
            Chronological daily Opening, Income, Expenses, and Closing Balance across all recorded
            business days
          </p>
        </div>

        {latestDay && (
          <button
            type="button"
            onClick={() => void openDayDetail(latestDay.date)}
            className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-medium text-blue-800 hover:bg-blue-100 whitespace-nowrap self-start sm:self-auto"
          >
            <Calendar className="w-4 h-4" />
            <span>Open Latest Day ({latestDay.date})</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Cumulative KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Current Closing Balance</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-blue-700">
            PKR {formatCurrency(currentClosingBalance)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Recorded Business Days</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {days.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Current Office Cash / Bank</div>
          <div className="mt-1.5 text-sm font-mono tabular-nums text-slate-900 space-y-0.5">
            <div>Cash: PKR {formatCurrency(currentCash)}</div>
            <div>Bank: PKR {formatCurrency(currentBank)}</div>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Combined Cash + Bank Balance</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            PKR {formatCurrency(currentCash + currentBank)}
          </div>
        </div>
      </div>

      {/* Filter & Jump to Latest Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            placeholder="Filter by date or month (e.g. 2026-12)..."
            aria-label="Filter daily balance history by date"
            className="w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
          />
        </div>
        {days.length > 10 && (
          <button
            type="button"
            onClick={() => {
              const el = document.getElementById('balance-history-bottom');
              el?.scrollIntoView({ behavior: 'smooth' });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 self-start sm:self-auto"
          >
            <ArrowDown className="w-3.5 h-3.5" />
            <span>Scroll to Latest Date</span>
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading daily balance history...</div>
        ) : filteredDays.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No daily financial history recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200 sticky top-0 z-10">
                <tr>
                  <th className="py-3 px-4 font-medium">Date</th>
                  <th className="py-3 px-4 font-medium text-right">Opening Balance</th>
                  <th className="py-3 px-4 font-medium text-right">Income</th>
                  <th className="py-3 px-4 font-medium text-right">Expenses</th>
                  <th className="py-3 px-4 font-medium text-right">Closing Balance</th>
                  <th className="py-3 px-4 font-medium text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDays.map((row) => (
                  <tr key={row.date} className="hover:bg-slate-50/75">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                      <button
                        type="button"
                        onClick={() => void openDayDetail(row.date)}
                        className="text-blue-700 hover:underline font-mono"
                      >
                        {row.date}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      PKR {formatCurrency(row.openingBalance)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                      PKR {formatCurrency(row.totalReceipts)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-red-700">
                      PKR {formatCurrency(row.totalExpenses)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-blue-700">
                      PKR {formatCurrency(row.closingBalance)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void openDayDetail(row.date)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                      >
                        <span>View Day ({row.transactionCount})</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div id="balance-history-bottom" />
          </div>
        )}
      </div>
    </div>
  );
};
