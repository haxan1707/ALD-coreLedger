import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Edit3, Eye, EyeOff, Plus, Save, Search, User } from 'lucide-react';
import { api } from '../lib/api.ts';
import { clearDraft, loadDraft, saveDraft } from '../lib/draftStorage.ts';
import {
  formatCNICInput,
  formatCurrency,
  formatMobileInput,
  isValidCNIC,
  isValidPakistaniMobile,
} from '../shared/financialEngine.ts';
import type { CaseRecord, ClientProfile } from '../shared/types.ts';
import { PasswordInput } from './PasswordInput.tsx';

interface ClientsViewProps {
  username: string;
  canAddClient: boolean;
  canEditClient: boolean;
  canAddCase: boolean;
  selectedClientId: string | null;
  onSelectClient: (clientId: string | null) => void;
  onOpenCase: (caseId: string) => void;
  onStartNewCaseForClient: (clientId: string) => void;
  startInCreateMode?: boolean;
}

interface ClientDraft {
  clientId: string;
  clientName: string;
  contactNumber: string;
  address: string;
  remarks: string;
  open?: boolean;
}

export const ClientsView: React.FC<ClientsViewProps> = ({
  username,
  canAddClient,
  canEditClient,
  canAddCase,
  selectedClientId,
  onSelectClient,
  onOpenCase,
  onStartNewCaseForClient,
  startInCreateMode = false,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [clients, setClients] = useState<Array<ClientProfile & { caseCount: number }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const savedDraft = loadDraft<ClientDraft>(username, 'newClient');
  const [showCreateForm, setShowCreateForm] = useState(
    startInCreateMode || Boolean(savedDraft?.open)
  );

  // Selected profile state
  const [profileData, setProfileData] = useState<{
    client: ClientProfile;
    cases: CaseRecord[];
    financialsVisible: boolean;
  } | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  // Edit client profile state
  const [editingClient, setEditingClient] = useState(false);
  const [editClientId, setEditClientId] = useState('');
  const [editExternalPassword, setEditExternalPassword] = useState('');
  const [editClientName, setEditClientName] = useState('');
  const [editContactNumber, setEditContactNumber] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [revealPassword, setRevealPassword] = useState(false);

  // Form state (password is intentionally never saved in localStorage drafts)
  const [clientId, setClientId] = useState(savedDraft?.clientId || '');
  const [externalPassword, setExternalPassword] = useState('');
  const [clientName, setClientName] = useState(savedDraft?.clientName || '');
  const [contactNumber, setContactNumber] = useState(savedDraft?.contactNumber || '');
  const [address, setAddress] = useState(savedDraft?.address || '');
  const [remarks, setRemarks] = useState(savedDraft?.remarks || '');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (startInCreateMode && canAddClient) {
      setShowCreateForm(true);
    }
  }, [startInCreateMode, canAddClient]);

  useEffect(() => {
    const hasValues = Boolean(clientId || clientName || contactNumber || address || remarks);
    if (hasValues) {
      saveDraft<ClientDraft>(username, 'newClient', {
        clientId,
        clientName,
        contactNumber,
        address,
        remarks,
        open: showCreateForm,
      });
    } else {
      clearDraft(username, 'newClient');
    }
  }, [username, clientId, clientName, contactNumber, address, remarks, showCreateForm]);

  const loadClients = useCallback(async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listClients(q);
      setClients(res.clients);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load clients.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      loadClients(searchQuery);
    }, 150);
    return () => clearTimeout(t);
  }, [searchQuery, loadClients]);

  const syncEditFields = (cl: ClientProfile) => {
    setEditClientId(cl.clientId);
    setEditExternalPassword(cl.externalPassword || '');
    setEditClientName(cl.clientName);
    setEditContactNumber(cl.contactNumber);
    setEditAddress(cl.address);
    setEditRemarks(cl.remarks || '');
  };

  useEffect(() => {
    setRevealPassword(false);
    if (!selectedClientId) {
      setProfileData(null);
      setEditingClient(false);
      setEditExternalPassword('');
      setEditError(null);
      return;
    }
    setProfileLoading(true);
    api
      .getClient(selectedClientId)
      .then((res) => {
        setProfileData(res);
        syncEditFields(res.client);
        setEditingClient(false);
        setEditError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load profile.'))
      .finally(() => setProfileLoading(false));
  }, [selectedClientId]);

  const handleSaveClientEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileData) return;
    setEditError(null);
    setEditNotice(null);

    if (!isValidCNIC(editClientId)) {
      setEditError('CNIC must contain exactly 13 numeric digits formatted as XXXXX-XXXXXXX-X.');
      return;
    }
    if (!isValidPakistaniMobile(editContactNumber)) {
      setEditError(
        'Mobile Number must contain exactly 11 numeric digits starting with 03 (03XX-XXXXXXX).'
      );
      return;
    }
    if (!editClientName.trim() || !editAddress.trim()) {
      setEditError('Client Name and Address are required.');
      return;
    }
    if (profileData.client.hasExternalPassword && !editExternalPassword.trim()) {
      setEditError('Informational Client Password cannot be blank once set.');
      return;
    }

    setEditSaving(true);
    try {
      const res = await api.updateClient(profileData.client.clientId, {
        clientId: editClientId,
        clientName: editClientName.trim(),
        contactNumber: editContactNumber,
        address: editAddress.trim(),
        remarks: editRemarks.trim(),
        ...(editExternalPassword.trim() ? { externalPassword: editExternalPassword } : {}),
        expectedUpdatedAt: profileData.client.updatedAt,
      });
      await loadClients(searchQuery);
      if (res.client.clientId !== profileData.client.clientId) {
        onSelectClient(res.client.clientId);
      } else {
        const refreshed = await api.getClient(res.client.clientId);
        setProfileData(refreshed);
        syncEditFields(refreshed.client);
      }
      setEditingClient(false);
      setRevealPassword(false);
      setEditNotice(
        'Client Profile updated and recorded in Audit Log. Historical case details and transaction snapshots remain unchanged.'
      );
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not update client profile.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!isValidCNIC(clientId)) {
      setFormError('Client ID must be a valid 13-digit Pakistani CNIC (XXXXX-XXXXXXX-X).');
      return;
    }
    if (!externalPassword.trim()) {
      setFormError('Password is required when creating a client profile.');
      return;
    }
    if (!isValidPakistaniMobile(contactNumber)) {
      setFormError('Contact Number must be a valid Pakistani mobile number (03XX-XXXXXXX).');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.createClient({
        clientId,
        clientName,
        contactNumber,
        address,
        remarks,
        externalPassword,
      });
      setClientId('');
      setExternalPassword('');
      setClientName('');
      setContactNumber('');
      setAddress('');
      setRemarks('');
      clearDraft(username, 'newClient');
      setShowCreateForm(false);
      await loadClients(searchQuery);
      onSelectClient(res.client.clientId);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create client profile.');
    } finally {
      setSubmitting(false);
    }
  };

  if (selectedClientId && profileData) {
    const { client, cases, financialsVisible } = profileData;
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectClient(null)}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Client Directory</span>
          </button>
          {canAddCase && (
            <button
              type="button"
              onClick={() => onStartNewCaseForClient(client.clientId)}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 whitespace-nowrap transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Create New Case for Client</span>
            </button>
          )}
        </div>

        {editNotice && (
          <div role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
            {editNotice}
          </div>
        )}

        {/* Master Client Profile Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <div className="text-xs font-mono text-slate-500">CNIC: {client.clientId}</div>
              <h2 className="text-xl font-bold text-slate-900 mt-1">{client.clientName}</h2>
              <div className="text-xs text-slate-500 font-mono mt-1">
                Registered by {client.createdBy} · {new Date(client.createdAt).toLocaleDateString()}
                {client.updatedBy && client.updatedAt !== client.createdAt && (
                  <>
                    {' '}
                    · Updated by {client.updatedBy} ·{' '}
                    {new Date(client.updatedAt).toLocaleDateString()}
                  </>
                )}
              </div>
            </div>
            {canEditClient && !editingClient && (
              <button
                type="button"
                onClick={() => {
                  syncEditFields(client);
                  setEditError(null);
                  setEditNotice(null);
                  setEditingClient(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap self-start"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Client Profile</span>
              </button>
            )}
          </div>

          {editError && (
            <div role="alert" className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
              {editError}
            </div>
          )}

          {editingClient ? (
            <form onSubmit={handleSaveClientEdit} className="space-y-4">
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-600">
                Enter digits only for CNIC (13 digits) and Mobile Number (11 digits starting with 03).
                Formatting is applied automatically. Changes are logged in Audit Log without modifying
                historical case details or historical transaction snapshots.
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="edit-client-cnic" className="block text-xs font-medium text-slate-700 mb-1">
                    CNIC (13 digits: XXXXX-XXXXXXX-X)
                  </label>
                  <input
                    id="edit-client-cnic"
                    type="text"
                    inputMode="numeric"
                    required
                    value={editClientId}
                    onChange={(e) => setEditClientId(formatCNICInput(e.target.value))}
                    placeholder="35202-1234567-1"
                    maxLength={15}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <PasswordInput
                    id="edit-client-password"
                    label={
                      client.hasExternalPassword
                        ? 'Password (Informational Record)'
                        : 'Password (Optional for Legacy Record)'
                    }
                    value={editExternalPassword}
                    onChange={setEditExternalPassword}
                    placeholder={
                      client.hasExternalPassword
                        ? 'Update recorded password'
                        : 'Set informational password'
                    }
                    required={Boolean(client.hasExternalPassword)}
                    autoComplete="off"
                  />
                </div>

                <div>
                  <label htmlFor="edit-client-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Client Name
                  </label>
                  <input
                    id="edit-client-name"
                    type="text"
                    required
                    value={editClientName}
                    onChange={(e) => setEditClientName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="edit-client-mobile" className="block text-xs font-medium text-slate-700 mb-1">
                    Mobile Number (03XX-XXXXXXX)
                  </label>
                  <input
                    id="edit-client-mobile"
                    type="text"
                    inputMode="numeric"
                    required
                    value={editContactNumber}
                    onChange={(e) => setEditContactNumber(formatMobileInput(e.target.value))}
                    placeholder="03XX-XXXXXXX"
                    maxLength={12}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="edit-client-address" className="block text-xs font-medium text-slate-700 mb-1">
                    Address
                  </label>
                  <input
                    id="edit-client-address"
                    type="text"
                    required
                    value={editAddress}
                    onChange={(e) => setEditAddress(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="edit-client-remarks" className="block text-xs font-medium text-slate-700 mb-1">
                    Remarks (Optional)
                  </label>
                  <input
                    id="edit-client-remarks"
                    type="text"
                    value={editRemarks}
                    onChange={(e) => setEditRemarks(e.target.value)}
                    placeholder="Optional profile notes"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={editSaving}
                  onClick={() => {
                    syncEditFields(client);
                    setEditingClient(false);
                    setEditError(null);
                  }}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{editSaving ? 'Saving...' : 'Save Client Profile'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
              <div>
                <div className="text-xs text-slate-500">Contact Number</div>
                <div className="mt-1 font-mono text-slate-900">{client.contactNumber}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Password (Informational)</div>
                <div className="mt-1 flex items-center gap-2">
                  {client.hasExternalPassword ? (
                    <>
                      <span
                        data-testid="client-password-value"
                        className="font-mono text-slate-900 select-all"
                      >
                        {revealPassword ? client.externalPassword || '••••••••' : '••••••••'}
                      </span>
                      {client.externalPassword !== undefined && (
                        <button
                          type="button"
                          onClick={() => setRevealPassword((v) => !v)}
                          aria-label={revealPassword ? 'Hide client password' : 'Reveal client password'}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          {revealPassword ? (
                            <>
                              <EyeOff className="w-3 h-3" />
                              <span>Hide</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3 h-3" />
                              <span>Reveal</span>
                            </>
                          )}
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="text-xs text-slate-500 italic">Not set (legacy record)</span>
                  )}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Address</div>
                <div className="mt-1 text-slate-900">{client.address}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Remarks</div>
                <div className="mt-1 text-slate-700">{client.remarks || '—'}</div>
              </div>
            </div>
          )}
        </div>

        {/* Historical & Active Cases under this Client */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">
              Client Cases ({cases.length})
            </h3>
            {!financialsVisible && (
              <span className="text-xs text-slate-500">
                Case info only · Financial totals hidden by permission policy
              </span>
            )}
          </div>

          {cases.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No cases registered for this client yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Case ID</th>
                    <th className="py-2.5 px-4 font-medium">Application ID</th>
                    <th className="py-2.5 px-4 font-medium">Mouza</th>
                    <th className="py-2.5 px-4 font-medium">Land / Value</th>
                    <th className="py-2.5 px-4 font-medium">Seller / Purchaser</th>
                    {financialsVisible && (
                      <>
                        <th className="py-2.5 px-4 font-medium text-right">Grand Total</th>
                        <th className="py-2.5 px-4 font-medium text-right">Add&apos;l Expenses</th>
                        <th className="py-2.5 px-4 font-medium text-right">Client Paid</th>
                        <th className="py-2.5 px-4 font-medium text-right">Balance</th>
                      </>
                    )}
                    <th className="py-2.5 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cases.map((c) => (
                    <tr key={c.caseId} className="hover:bg-slate-50/75">
                      <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900">
                        {c.caseId}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600">
                        {c.applicationId}
                      </td>
                      <td className="py-3 px-4 text-slate-800">{c.mouza}</td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700">
                        {c.totalLand} Marla · PKR {formatCurrency(c.totalPropertyValue)}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span
                          className={
                            c.sellerStatus === 'Filer'
                              ? 'text-emerald-700 font-medium'
                              : 'text-orange-600 font-medium'
                          }
                        >
                          S: {c.sellerStatus}
                        </span>
                        <span className="text-slate-400 mx-1.5">/</span>
                        <span
                          className={
                            c.purchaserStatus === 'Filer'
                              ? 'text-emerald-700 font-medium'
                              : 'text-orange-600 font-medium'
                          }
                        >
                          P: {c.purchaserStatus}
                        </span>
                      </td>
                      {financialsVisible && c.financials && (
                        <>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {formatCurrency(c.financials.latestGrandTotal)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-violet-700">
                            {formatCurrency(c.financials.additionalClientExpenses)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                            {formatCurrency(c.financials.clientPaid)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-amber-700">
                            {formatCurrency(c.financials.clientBalance)}
                          </td>
                        </>
                      )}
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenCase(c.caseId)}
                          className="text-xs font-medium text-slate-900 hover:underline whitespace-nowrap"
                        >
                          Open Case
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (selectedClientId && profileLoading) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading client profile...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Client Profiles</h2>
          <p className="text-sm text-slate-500">
            Search by CNIC, Client Name, Case ID, or Application ID
          </p>
        </div>
        {canAddClient && (
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 whitespace-nowrap self-start"
          >
            <Plus className="w-4 h-4" />
            <span>{showCreateForm ? 'Close Form' : 'Add Client Profile'}</span>
          </button>
        )}
      </div>

      {showCreateForm && canAddClient && (
        <form
          onSubmit={handleCreateClient}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h3 className="text-base font-semibold text-slate-900 border-b border-slate-100 pb-3">
            New Client Master Profile
          </h3>

          {formError && (
            <div role="alert" className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="new-client-cnic" className="block text-sm font-medium text-slate-700 mb-1.5">
                Client ID (Pakistani CNIC: XXXXX-XXXXXXX-X)
              </label>
              <input
                id="new-client-cnic"
                type="text"
                required
                value={clientId}
                onChange={(e) => setClientId(formatCNICInput(e.target.value))}
                placeholder="35202-1234567-1"
                maxLength={15}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <PasswordInput
                id="new-client-password"
                label="Password (Informational — Not for CoreLedger Login)"
                value={externalPassword}
                onChange={setExternalPassword}
                placeholder="Enter client record password"
                required
                autoComplete="off"
              />
            </div>

            <div>
              <label htmlFor="new-client-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                Client Name
              </label>
              <input
                id="new-client-name"
                type="text"
                required
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Full legal name"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="new-client-contact" className="block text-sm font-medium text-slate-700 mb-1.5">
                Contact Number
              </label>
              <input
                id="new-client-contact"
                type="text"
                inputMode="numeric"
                required
                value={contactNumber}
                onChange={(e) => setContactNumber(formatMobileInput(e.target.value))}
                placeholder="03XX-XXXXXXX"
                maxLength={12}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="new-client-address" className="block text-sm font-medium text-slate-700 mb-1.5">
                Address
              </label>
              <input
                id="new-client-address"
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Residential or office address"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="new-client-remarks" className="block text-sm font-medium text-slate-700 mb-1.5">
                Remarks (Optional)
              </label>
              <input
                id="new-client-remarks"
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Optional profile notes"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save Client Profile'}
            </button>
          </div>
        </form>
      )}

      {/* Search Bar */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search by CNIC (Client ID), Client Name, Case ID, or Application ID..."
          aria-label="Search clients"
          className="w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
        />
      </div>

      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading client profiles...</div>
        ) : clients.length === 0 ? (
          <div className="p-8 text-center">
            <User className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <div className="text-sm font-medium text-slate-700">No client profiles found</div>
            <div className="text-xs text-slate-500 mt-1">
              {canAddClient
                ? 'Add a client profile using their 13-digit CNIC to begin registering cases.'
                : 'No matching clients found.'}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-medium">Client ID (CNIC)</th>
                  <th className="py-3 px-4 font-medium">Client Name</th>
                  <th className="py-3 px-4 font-medium">Contact</th>
                  <th className="py-3 px-4 font-medium">Address</th>
                  <th className="py-3 px-4 font-medium text-right">Cases</th>
                  <th className="py-3 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {clients.map((cl) => (
                  <tr key={cl.clientId} className="hover:bg-slate-50/75">
                    <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900">
                      {cl.clientId}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900">{cl.clientName}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">
                      {cl.contactNumber}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs truncate">{cl.address}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {cl.caseCount}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectClient(cl.clientId)}
                        className="text-xs font-medium text-slate-900 hover:underline whitespace-nowrap"
                      >
                        Open Profile
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
