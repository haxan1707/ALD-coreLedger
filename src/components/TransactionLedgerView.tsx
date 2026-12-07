import React, { useCallback, useEffect, useState } from 'react';
import { Edit2, Search, Trash2, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatCurrency } from '../shared/financialEngine.ts';
import type { LedgerTransaction } from '../shared/types.ts';

interface TransactionLedgerViewProps {
  isAdmin: boolean;
  onOpenCase: (caseId: string) => void;
}

export const TransactionLedgerView: React.FC<TransactionLedgerViewProps> = ({
  isAdmin,
  onOpenCase,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterDate, setFilterDate] = useState('');
  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Admin correction modal state
  const [editingTx, setEditingTx] = useState<LedgerTransaction | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editAdditionalCharges, setEditAdditionalCharges] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editOtherDesc, setEditOtherDesc] = useState('');
  const [editMethod, setEditMethod] = useState<'Cash' | 'Bank'>('Cash');
  const [editRef, setEditRef] = useState('');
  const [editReason, setEditReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Admin soft-delete modal state
  const [deletingTx, setDeletingTx] = useState<LedgerTransaction | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

  const loadTransactions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listTransactions({
        q: searchQuery || undefined,
        date: filterDate || undefined,
        includeDeleted: true,
      });
      setTransactions(res.transactions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load transactions.');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, filterDate]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadTransactions();
    }, 150);
    return () => clearTimeout(t);
  }, [loadTransactions]);

  const openEditModal = (tx: LedgerTransaction) => {
    setEditingTx(tx);
    setEditDate(tx.txDate);
    if (tx.entryType === 'Stamp Duty') {
      const addCharges = tx.additionalCharges || 0;
      const baseStamp = Math.max(0, Math.round((tx.amount - addCharges) * 100) / 100);
      setEditAmount(String(baseStamp));
      setEditAdditionalCharges(addCharges > 0 ? String(addCharges) : '0');
    } else {
      setEditAmount(String(tx.amount));
      setEditAdditionalCharges('0');
    }
    setEditDesc(tx.description);
    setEditOtherDesc(tx.otherChargesDescription || '');
    setEditMethod(tx.paymentMethod === 'Bank' ? 'Bank' : 'Cash');
    setEditRef(tx.referenceNumber || '');
    setEditReason('');
    setActionError(null);
  };

  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTx) return;
    setActionError(null);
    const isStamp = editingTx.entryType === 'Stamp Duty';
    const baseAmt = Number(editAmount) || 0;
    const addAmt = isStamp ? Math.max(0, Number(editAdditionalCharges) || 0) : 0;
    if (isStamp && (baseAmt <= 0 || addAmt < 0)) {
      setActionError('Stamp Duty base amount must be > 0 and Additional Charges cannot be negative.');
      return;
    }
    setSaving(true);
    try {
      await api.correctTransaction(editingTx.id, {
        txDate: editDate,
        amount: isStamp ? Math.round((baseAmt + addAmt) * 100) / 100 : Number(editAmount),
        additionalCharges: isStamp ? addAmt : undefined,
        description: editDesc,
        otherChargesDescription: editOtherDesc,
        paymentMethod: editingTx.paymentMethod === 'Direct' ? undefined : editMethod,
        referenceNumber: editRef,
        reason: editReason,
        expectedModifiedAt: editingTx.modifiedAt || editingTx.createdAt,
      });
      setEditingTx(null);
      await loadTransactions();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to correct transaction.');
    } finally {
      setSaving(false);
    }
  };

  const handleSoftDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletingTx) return;
    setActionError(null);
    setSaving(true);
    try {
      await api.softDeleteTransaction(
        deletingTx.id,
        deleteReason,
        deletingTx.modifiedAt || deletingTx.createdAt
      );
      setDeletingTx(null);
      setDeleteReason('');
      await loadTransactions();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to void transaction.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Transaction Ledger</h2>
          <p className="text-sm text-slate-500">
            Complete financial record with audit history and Admin corrections
          </p>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by Client ID, Name, Case ID, App ID, Description, or Reference..."
            aria-label="Search transaction ledger"
            className="w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={filterDate}
            onChange={(e) => setFilterDate(e.target.value)}
            aria-label="Filter by date"
            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
          />
          {filterDate && (
            <button
              type="button"
              onClick={() => setFilterDate('')}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading ledger...</div>
        ) : transactions.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No transactions match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-medium">ID / Date</th>
                  <th className="py-3 px-4 font-medium">Category &amp; Type</th>
                  <th className="py-3 px-4 font-medium">Client / Case</th>
                  <th className="py-3 px-4 font-medium">Description</th>
                  <th className="py-3 px-4 font-medium">Source &amp; Method</th>
                  <th className="py-3 px-4 font-medium text-right">Amount</th>
                  <th className="py-3 px-4 font-medium">Audit &amp; Status</th>
                  {isAdmin && <th className="py-3 px-4 font-medium text-right">Admin</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((tx) => (
                  <tr
                    key={tx.id}
                    className={tx.status === 'DELETED' ? 'bg-red-50/40 text-slate-400' : 'hover:bg-slate-50/75'}
                  >
                    <td className="py-3 px-4 font-mono text-xs">
                      <div className="font-semibold text-slate-800">#{tx.id}</div>
                      <div>{tx.txDate}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{tx.entryType}</div>
                      <div className="text-xs text-slate-500">{tx.direction}</div>
                      {tx.paymentPurpose === 'ADDITIONAL_EXPENSE' && (
                        <div className="text-[11px] font-medium text-violet-700 mt-0.5">
                          Additional Client Expense
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {tx.caseId ? (
                        <div>
                          <div className="font-medium text-slate-900">{tx.clientName}</div>
                          <button
                            type="button"
                            onClick={() => onOpenCase(tx.caseId!)}
                            className="font-mono text-emerald-700 hover:underline"
                          >
                            {tx.caseId} ({tx.applicationId})
                          </button>
                        </div>
                      ) : tx.walkinName ? (
                        <span className="font-medium text-slate-700">
                          Walk-in: {tx.walkinName}
                        </span>
                      ) : tx.entryType === 'Stamp Duty' ? (
                        <span className="font-medium text-slate-700">Walk-in / Unregistered Client</span>
                      ) : (
                        <span className="text-slate-500">Company / General</span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className={tx.status === 'DELETED' ? 'line-through' : 'text-slate-800'}>
                        {tx.description}
                      </div>
                      {tx.entryType === 'Stamp Duty' && (tx.additionalCharges || 0) > 0 && (
                        <div className="text-xs font-mono text-violet-700">
                          Stamp Duty: PKR{' '}
                          {formatCurrency(Math.max(0, tx.amount - (tx.additionalCharges || 0)))} +
                          Additional Charges: PKR {formatCurrency(tx.additionalCharges || 0)}
                        </div>
                      )}
                      {tx.otherChargesDescription && (
                        <div className="text-xs text-slate-500">
                          Other Charges: {tx.otherChargesDescription}
                        </div>
                      )}
                      {tx.referenceNumber && (
                        <div className="text-xs font-mono text-slate-500">Ref: {tx.referenceNumber}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div>{tx.accountAffected}</div>
                      <div>Method: {tx.paymentMethod}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium">
                      {tx.direction === 'INCOME' ? '+' : tx.direction === 'EXPENSE' ? '−' : ''}
                      {formatCurrency(tx.amount)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div
                        className={`font-medium ${
                          tx.status === 'DELETED'
                            ? 'text-red-700'
                            : tx.status === 'CORRECTED'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                        }`}
                      >
                        {tx.status}
                      </div>
                      <div className="text-slate-500">By: {tx.createdBy}</div>
                      {tx.modifiedBy && (
                        <div className="text-slate-500">Mod: {tx.modifiedBy}</div>
                      )}
                      {tx.correctionDetails && (
                        <div className="text-[11px] text-amber-800 max-w-xs">
                          {tx.correctionDetails}
                        </div>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {tx.status !== 'DELETED' && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(tx)}
                              aria-label={`Edit transaction #${tx.id}`}
                              className="p-1.5 text-slate-600 hover:text-slate-900 rounded hover:bg-slate-100"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeletingTx(tx);
                                setDeleteReason('');
                                setActionError(null);
                              }}
                              aria-label={`Void transaction #${tx.id}`}
                              className="p-1.5 text-red-600 hover:text-red-800 rounded hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Admin Edit / Correction Modal */}
      {editingTx && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-tx-title"
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 id="edit-tx-title" className="text-base font-bold text-slate-900">
                Admin Correction — Transaction #{editingTx.id}
              </h3>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                aria-label="Close correction modal"
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {actionError && (
              <div role="alert" className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                {actionError}
              </div>
            )}

            <form onSubmit={handleSaveCorrection} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cor-date" className="block text-xs font-medium text-slate-700 mb-1">
                    Date
                  </label>
                  <input
                    id="cor-date"
                    type="date"
                    required
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="cor-amount" className="block text-xs font-medium text-slate-700 mb-1">
                    {editingTx.entryType === 'Stamp Duty'
                      ? 'Stamp Duty Amount (PKR)'
                      : 'Amount (PKR)'}
                  </label>
                  <input
                    id="cor-amount"
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              {editingTx.entryType === 'Stamp Duty' && (
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div>
                    <label
                      htmlFor="cor-additional-charges"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Additional Charges (PKR)
                    </label>
                    <input
                      id="cor-additional-charges"
                      type="number"
                      min="0"
                      step="any"
                      value={editAdditionalCharges}
                      onChange={(e) => setEditAdditionalCharges(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <div className="text-xs font-medium text-slate-700 mb-1">Total Payment</div>
                    <div className="rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-sm font-mono font-bold text-blue-700 tabular-nums">
                      PKR{' '}
                      {formatCurrency(
                        (Number(editAmount) || 0) + Math.max(0, Number(editAdditionalCharges) || 0)
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="cor-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  Description
                </label>
                <input
                  id="cor-desc"
                  type="text"
                  required
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              {editingTx.entryType === 'Other Charges' && (
                <div>
                  <label htmlFor="cor-other-desc" className="block text-xs font-medium text-slate-700 mb-1">
                    Other Charges Description
                  </label>
                  <input
                    id="cor-other-desc"
                    type="text"
                    value={editOtherDesc}
                    onChange={(e) => setEditOtherDesc(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                {editingTx.paymentMethod !== 'Direct' && (
                  <div>
                    <label htmlFor="cor-method" className="block text-xs font-medium text-slate-700 mb-1">
                      Payment Method
                    </label>
                    <select
                      id="cor-method"
                      value={editMethod}
                      onChange={(e) => setEditMethod(e.target.value as 'Cash' | 'Bank')}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="Cash">Cash</option>
                      <option value="Bank">Bank</option>
                    </select>
                  </div>
                )}
                <div>
                  <label htmlFor="cor-ref" className="block text-xs font-medium text-slate-700 mb-1">
                    Reference Number
                  </label>
                  <input
                    id="cor-ref"
                    type="text"
                    value={editRef}
                    onChange={(e) => setEditRef(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="cor-reason" className="block text-xs font-medium text-slate-700 mb-1">
                  Correction Reason (Mandatory for Audit Log)
                </label>
                <input
                  id="cor-reason"
                  type="text"
                  required
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="Explain why this entry is being corrected"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingTx(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Saving Correction...' : 'Save Correction'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Soft-Delete Modal */}
      {deletingTx && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="del-tx-title"
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h3 id="del-tx-title" className="text-base font-bold text-slate-900">
              Soft Delete Transaction #{deletingTx.id}
            </h3>
            <p className="text-xs text-slate-600">
              This will mark transaction #{deletingTx.id} ({deletingTx.entryType}: PKR{' '}
              {formatCurrency(deletingTx.amount)}) as DELETED, preserve it in the Audit Log, and
              recalculate all affected accounts and subsequent daily balances.
            </p>

            {actionError && (
              <div role="alert" className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                {actionError}
              </div>
            )}

            <form onSubmit={handleSoftDelete} className="space-y-3">
              <div>
                <label htmlFor="del-reason" className="block text-xs font-medium text-slate-700 mb-1">
                  Reason for Deletion (Mandatory)
                </label>
                <input
                  id="del-reason"
                  type="text"
                  required
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Enter reason for voiding this record"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeletingTx(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {saving ? 'Voiding...' : 'Confirm Soft Delete'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
