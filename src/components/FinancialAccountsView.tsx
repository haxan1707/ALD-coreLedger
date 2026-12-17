import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatCurrency } from '../shared/financialEngine.ts';
import type { AccountBalances, LedgerTransaction } from '../shared/types.ts';

interface FinancialAccountsViewProps {
  canAddTransfer: boolean;
  onOpenCase: (caseId: string) => void;
}

function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

export const FinancialAccountsView: React.FC<FinancialAccountsViewProps> = ({
  canAddTransfer,
  onOpenCase,
}) => {
  const [activeTab, setActiveTab] = useState<
    'cases' | 'cash' | 'bank' | 'cashbank' | 'ceo' | 'depositToCeo' | 'manager'
  >('cases');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<{
    balances: AccountBalances;
    caseLedgers: Array<{
      caseId: string;
      applicationId: string;
      clientId: string;
      clientName: string;
      mouza: string;
      grandTotal: number;
      clientPaid: number;
      originalClientPaid: number;
      additionalClientExpenses: number;
      additionalExpensePaid: number;
      expensesPaidByOffice: number;
      companyProfit: number;
      clientBalance: number;
    }>;
    financialYearClosingDate: string;
    ceoLedger: LedgerTransaction[];
    depositToCeoLedger: LedgerTransaction[];
    managerLedger: LedgerTransaction[];
    officeCashBankLedger: LedgerTransaction[];
  } | null>(null);

  // Cash <-> Bank transfer modal
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferDate, setTransferDate] = useState(todayISO());
  const [transferType, setTransferType] = useState<'Cash to Bank' | 'Bank to Cash'>('Cash to Bank');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferRef, setTransferRef] = useState('');
  const [transferRemarks, setTransferRemarks] = useState('');
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferring, setTransferring] = useState(false);

  const loadAccounts = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getFinancialAccounts();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load financial accounts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAccounts();
  }, []);

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setTransferError(null);
    setTransferring(true);
    try {
      await api.recordTransfer({
        txDate: transferDate,
        transferType,
        amount: Number(transferAmount),
        referenceNumber: transferRef || undefined,
        remarks: transferRemarks || undefined,
      });
      setShowTransferModal(false);
      setTransferAmount('');
      setTransferRef('');
      setTransferRemarks('');
      await loadAccounts();
    } catch (err) {
      setTransferError(err instanceof Error ? err.message : 'Internal transfer failed.');
    } finally {
      setTransferring(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading financial accounts...</div>;
  }

  if (error || !data) {
    return (
      <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
        {error || 'Unable to load financial accounts.'}
      </div>
    );
  }

  const { balances } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Financial Accounts &amp; Ledgers</h2>
          <p className="text-sm text-slate-500">
            Separate Office Cash, Office Bank, CEO Payable, Manager Payable, and per-case ledgers ·
            FY Closing: <span className="font-mono">{data.financialYearClosingDate}</span>
          </p>
        </div>

        {canAddTransfer && (
          <button
            type="button"
            onClick={() => {
              setTransferError(null);
              setShowTransferModal(true);
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-4 py-2 text-sm font-medium text-blue-800 hover:bg-blue-100 whitespace-nowrap self-start transition-colors"
          >
            <ArrowLeftRight className="w-4 h-4" />
            <span>Cash ↔ Bank Transfer</span>
          </button>
        )}
      </div>

      {/* Account Balance Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Office Cash Balance</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900">
            PKR {formatCurrency(balances.officeCash)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Office Bank Balance</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900">
            PKR {formatCurrency(balances.officeBank)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Company Profit Balance</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-emerald-700">
            PKR {formatCurrency(balances.aggregateCompanyProfit)}
          </div>
          <div className="text-[11px] text-slate-500 font-mono mt-0.5">
            Case Subtotal: PKR {formatCurrency(balances.aggregateCaseProfit)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">CEO Payable (Liability)</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900">
            PKR {formatCurrency(balances.ceoPayable)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Manager Payable (Liability)</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900">
            PKR {formatCurrency(balances.managerPayable)}
          </div>
        </div>
      </div>

      {/* Sub-ledger Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {[
          { id: 'cases', label: 'Per-Case Client Ledgers' },
          { id: 'cash', label: 'Office Cash Ledger' },
          { id: 'bank', label: 'Office Bank Ledger' },
          { id: 'cashbank', label: 'Combined Cash & Bank' },
          { id: 'ceo', label: 'CEO Payable Ledger' },
          { id: 'depositToCeo', label: 'Deposit to CEO Ledger' },
          { id: 'manager', label: 'Manager Payable Ledger' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id as typeof activeTab)}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {activeTab === 'cases' && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-medium">Case ID</th>
                  <th className="py-3 px-4 font-medium">Client</th>
                  <th className="py-3 px-4 font-medium">Mouza</th>
                  <th className="py-3 px-4 font-medium text-right">Grand Total</th>
                  <th className="py-3 px-4 font-medium text-right">Add&apos;l Expenses</th>
                  <th className="py-3 px-4 font-medium text-right">Client Paid</th>
                  <th className="py-3 px-4 font-medium text-right">Expenses Paid by Office / Company</th>
                  <th className="py-3 px-4 font-medium text-right">Client Balance</th>
                  <th className="py-3 px-4 font-medium text-right">Case Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.caseLedgers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-6 text-center text-slate-500">
                      No cases created yet.
                    </td>
                  </tr>
                ) : (
                  data.caseLedgers.map((row) => (
                    <tr key={row.caseId} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono text-xs">
                        <button
                          type="button"
                          onClick={() => onOpenCase(row.caseId)}
                          className="text-slate-900 font-medium hover:underline"
                        >
                          {row.caseId}
                        </button>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{row.clientName}</div>
                        <div className="text-xs font-mono text-slate-500">{row.clientId}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-600">{row.mouza}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                        {formatCurrency(row.grandTotal)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-violet-700">
                        <div>{formatCurrency(row.additionalClientExpenses)}</div>
                        {row.additionalExpensePaid > 0 && (
                          <div className="text-[11px] text-emerald-700">
                            Paid: {formatCurrency(row.additionalExpensePaid)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                        {formatCurrency(row.clientPaid)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                        {formatCurrency(row.expensesPaidByOffice)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700">
                        {formatCurrency(row.clientBalance)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-emerald-700">
                        {formatCurrency(row.companyProfit)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab !== 'cases' && (
          <LedgerMiniTable
            rows={
              activeTab === 'cash'
                ? data.officeCashBankLedger.filter(
                    (t) =>
                      t.paymentMethod === 'Cash' ||
                      t.entryType === 'Cash to Bank' ||
                      t.entryType === 'Bank to Cash'
                  )
                : activeTab === 'bank'
                  ? data.officeCashBankLedger.filter(
                      (t) =>
                        t.paymentMethod === 'Bank' ||
                        t.entryType === 'Cash to Bank' ||
                        t.entryType === 'Bank to Cash'
                    )
                  : activeTab === 'cashbank'
                    ? data.officeCashBankLedger
                    : activeTab === 'ceo'
                      ? data.ceoLedger
                      : activeTab === 'depositToCeo'
                        ? data.depositToCeoLedger
                        : data.managerLedger
            }
          />
        )}
      </div>

      {/* Internal Cash <-> Bank Transfer Modal */}
      {showTransferModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="transfer-title"
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 id="transfer-title" className="text-base font-bold text-slate-900">
                Internal Cash / Bank Transfer
              </h3>
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                aria-label="Close transfer modal"
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Internal transfers between Office Cash and Office Bank are not recorded as income or
              expenses.
            </p>
            <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs">
              <div>
                <div className="text-slate-500">Office Cash</div>
                <div className="font-mono font-semibold text-slate-900">
                  PKR {formatCurrency(balances.officeCash)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Office Bank</div>
                <div className="font-mono font-semibold text-slate-900">
                  PKR {formatCurrency(balances.officeBank)}
                </div>
              </div>
            </div>

            {transferError && (
              <div role="alert" className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                {transferError}
              </div>
            )}

            <form onSubmit={handleTransfer} className="space-y-3">
              <div>
                <label htmlFor="tr-date" className="block text-xs font-medium text-slate-700 mb-1">
                  Date
                </label>
                <input
                  id="tr-date"
                  type="date"
                  required
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="tr-type" className="block text-xs font-medium text-slate-700 mb-1">
                  Transfer Direction
                </label>
                <select
                  id="tr-type"
                  value={transferType}
                  onChange={(e) =>
                    setTransferType(e.target.value as 'Cash to Bank' | 'Bank to Cash')
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="Cash to Bank">Cash to Bank (Deposit)</option>
                  <option value="Bank to Cash">Bank to Cash (Withdrawal)</option>
                </select>
              </div>
              <div>
                <label htmlFor="tr-amount" className="block text-xs font-medium text-slate-700 mb-1">
                  Amount (PKR)
                </label>
                <input
                  id="tr-amount"
                  type="number"
                  min="0.01"
                  step="any"
                  required
                  value={transferAmount}
                  onChange={(e) => setTransferAmount(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="tr-ref" className="block text-xs font-medium text-slate-700 mb-1">
                  Reference Number (Optional)
                </label>
                <input
                  id="tr-ref"
                  type="text"
                  value={transferRef}
                  onChange={(e) => setTransferRef(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="tr-remarks" className="block text-xs font-medium text-slate-700 mb-1">
                  Remarks (Optional)
                </label>
                <input
                  id="tr-remarks"
                  type="text"
                  value={transferRemarks}
                  onChange={(e) => setTransferRemarks(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowTransferModal(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={transferring}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {transferring ? 'Recording...' : 'Record Transfer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

const LedgerMiniTable: React.FC<{ rows: LedgerTransaction[] }> = ({ rows }) => {
  if (rows.length === 0) {
    return <div className="p-6 text-center text-sm text-slate-500">No entries recorded yet.</div>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm text-left">
        <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
          <tr>
            <th className="py-3 px-4 font-medium">Date</th>
            <th className="py-3 px-4 font-medium">Type</th>
            <th className="py-3 px-4 font-medium">Description</th>
            <th className="py-3 px-4 font-medium">Account / Method</th>
            <th className="py-3 px-4 font-medium text-right">Amount</th>
            <th className="py-3 px-4 font-medium">Recorded By</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((t) => (
            <tr key={t.id}>
              <td className="py-3 px-4 font-mono text-xs text-slate-600">{t.txDate}</td>
              <td className="py-3 px-4 font-medium text-slate-900">{t.entryType}</td>
              <td className="py-3 px-4 text-slate-700">
                <div>
                  {t.description}
                  {t.caseId ? ` (${t.caseId})` : ''}
                </div>
                {t.entryType === 'Stamp Duty' && (t.additionalCharges || 0) > 0 && (
                  <div className="text-xs font-mono text-violet-700">
                    Stamp Duty: PKR{' '}
                    {formatCurrency(Math.max(0, t.amount - (t.additionalCharges || 0)))} + Additional
                    Charges: PKR {formatCurrency(t.additionalCharges || 0)}
                  </div>
                )}
              </td>
              <td className="py-3 px-4 text-xs text-slate-600">
                {t.accountAffected} · {t.paymentMethod}
              </td>
              <td className="py-3 px-4 text-right font-mono tabular-nums font-medium">
                {formatCurrency(t.amount)}
              </td>
              <td className="py-3 px-4 text-xs text-slate-500">{t.createdBy}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
