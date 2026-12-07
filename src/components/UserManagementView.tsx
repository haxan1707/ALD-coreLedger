import React, { useEffect, useState } from 'react';
import { Key, Shield, UserCheck, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { defaultNoAccessPermissions } from '../shared/financialEngine.ts';
import {
  MODULE_DEFINITIONS,
  type ModuleKey,
  type PermissionLevel,
  type PermissionsMap,
  type UserProfile,
  type UserStatus,
} from '../shared/types.ts';
import { PasswordInput } from './PasswordInput.tsx';

interface UserManagementViewProps {
  isAdmin: boolean;
}

const LEVELS: PermissionLevel[] = ['No Access', 'View', 'Add'];

export const UserManagementView: React.FC<UserManagementViewProps> = ({ isAdmin }) => {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [draftPerms, setDraftPerms] = useState<PermissionsMap>(defaultNoAccessPermissions());
  const [draftStatus, setDraftStatus] = useState<UserStatus>('ACTIVE');
  const [saving, setSaving] = useState(false);

  const [resetTarget, setResetTarget] = useState<UserProfile | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  const loadUsers = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listUsers();
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load users.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const openPermissionModal = (u: UserProfile) => {
    setEditingUser(u);
    setDraftPerms({ ...defaultNoAccessPermissions(), ...u.permissions });
    setDraftStatus(u.status === 'PENDING_APPROVAL' ? 'ACTIVE' : u.status);
    setNotice(null);
    setError(null);
  };

  const applyPreset = (preset: 'clientReg' | 'accounts' | 'viewOnly') => {
    const base = defaultNoAccessPermissions();
    if (preset === 'clientReg') {
      base.clientProfiles = 'View';
      base.addClient = 'Add';
      base.caseAccess = 'View';
      base.addCase = 'Add';
    } else if (preset === 'accounts') {
      base.dashboard = 'View';
      base.accounts = 'Add';
      base.clientProfiles = 'View';
      base.caseAccess = 'View';
      base.reports = 'View';
      base.transactionLedger = 'View';
      base.financialAccounts = 'Add';
    } else if (preset === 'viewOnly') {
      base.dashboard = 'View';
      base.clientProfiles = 'View';
      base.caseAccess = 'View';
      base.reports = 'View';
      base.transactionLedger = 'View';
      base.financialAccounts = 'View';
    }
    setDraftPerms(base);
  };

  const handleSavePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setSaving(true);
    setError(null);
    try {
      await api.updateUserPermissions(editingUser.id, {
        permissions: draftPerms,
        status: draftStatus,
        expectedUpdatedAt: editingUser.updatedAt,
      });
      setNotice(`Updated permissions and status for ${editingUser.username}.`);
      setEditingUser(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.resetUserPassword(resetTarget.id, resetPassword);
      setNotice(res.message);
      setResetTarget(null);
      setResetPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading users...</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">User Management &amp; Permissions</h2>
        <p className="text-sm text-slate-500">
          Approve pending registrations, toggle account status, reset passwords, and enforce
          module-level RBAC
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 font-medium">Full Name</th>
                <th className="py-3 px-4 font-medium">Username</th>
                <th className="py-3 px-4 font-medium">Role</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Granted Modules</th>
                {isAdmin && <th className="py-3 px-4 font-medium text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => {
                const grantedCount = Object.values(u.permissions).filter(
                  (v) => v !== 'No Access'
                ).length;
                return (
                  <tr key={u.id} className="hover:bg-slate-50/75">
                    <td className="py-3 px-4 font-medium text-slate-900">{u.fullName}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700">{u.username}</td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-700">{u.role}</td>
                    <td className="py-3 px-4 text-xs font-semibold">
                      <span
                        className={
                          u.status === 'ACTIVE'
                            ? 'text-emerald-700'
                            : u.status === 'PENDING_APPROVAL'
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }
                      >
                        {u.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 font-mono">
                      {u.role === 'ADMIN' ? 'All Modules (Full Authority)' : `${grantedCount} / 11 modules`}
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        {u.role !== 'ADMIN' && (
                          <button
                            type="button"
                            onClick={() => openPermissionModal(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/70 px-3 py-1.5 text-xs font-medium text-violet-800 hover:bg-violet-100 transition-colors"
                          >
                            {u.status === 'PENDING_APPROVAL' ? (
                              <>
                                <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Approve &amp; Permissions</span>
                              </>
                            ) : (
                              <>
                                <Shield className="w-3.5 h-3.5 text-violet-600" />
                                <span>Permissions</span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(u);
                            setResetPassword('');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Key className="w-3.5 h-3.5" />
                          <span>Reset Password</span>
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Permissions & Approval Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="perm-modal-title"
            className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 id="perm-modal-title" className="text-base font-bold text-slate-900">
                  Manage Access — {editingUser.fullName} ({editingUser.username})
                </h3>
                <p className="text-xs text-slate-500">
                  Permissions are enforced by the backend on every API request.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                aria-label="Close permissions modal"
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSavePermissions} className="p-6 overflow-y-auto space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <label htmlFor="user-status-select" className="block text-xs font-medium text-slate-700 mb-1">
                    Account Status
                  </label>
                  <select
                    id="user-status-select"
                    value={draftStatus}
                    onChange={(e) => setDraftStatus(e.target.value as UserStatus)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="ACTIVE">Active (Approved)</option>
                    <option value="PENDING_APPROVAL">Pending Approval</option>
                    <option value="DISABLED">Disabled</option>
                  </select>
                </div>

                <div>
                  <div className="text-xs font-medium text-slate-700 mb-1">Quick Role Presets</div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => applyPreset('clientReg')}
                      className="rounded-md border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-50"
                    >
                      Client Registration User
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPreset('accounts')}
                      className="rounded-md border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-50"
                    >
                      Accounts User
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPreset('viewOnly')}
                      className="rounded-md border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-50"
                    >
                      View-Only
                    </button>
                  </div>
                </div>
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {MODULE_DEFINITIONS.map((mod) => (
                  <div
                    key={mod.key}
                    className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                  >
                    <div>
                      <div className="text-sm font-medium text-slate-900">{mod.label}</div>
                      <div className="text-xs text-slate-500">{mod.category}</div>
                    </div>
                    <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg self-start sm:self-auto">
                      {LEVELS.map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() =>
                            setDraftPerms((prev) => ({
                              ...prev,
                              [mod.key as ModuleKey]: lvl,
                            }))
                          }
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            draftPerms[mod.key] === lvl
                              ? lvl === 'No Access'
                                ? 'bg-white text-red-700 shadow-sm'
                                : 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {lvl}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-blue-600 px-5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Access Policy'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-pw-title"
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 id="reset-pw-title" className="text-base font-bold text-slate-900">
                Reset Password — {resetTarget.username}
              </h3>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                aria-label="Close reset password modal"
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleResetPassword} className="space-y-4">
              <PasswordInput
                id="admin-reset-pw"
                label="New Password"
                value={resetPassword}
                onChange={setResetPassword}
                placeholder="Minimum 6 characters"
                required
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Resetting...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
