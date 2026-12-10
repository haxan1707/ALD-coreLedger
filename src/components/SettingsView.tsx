import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  Calendar,
  Database,
  Download,
  History,
  KeyRound,
  RotateCcw,
  Save,
  Search,
  Shield,
  Sliders,
  Upload,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  MODULE_DEFINITIONS,
  type AuditLogEntry,
  type BackupFileInfo,
  type CompanyInfo,
  type SystemSettings,
  type UserProfile,
} from '../shared/types.ts';
import { PasswordInput } from './PasswordInput.tsx';

interface SettingsViewProps {
  isAdmin: boolean;
  user: UserProfile;
  initialTab?: SettingsTab;
  canManageUsers: boolean;
  onOpenUserManagement: () => void;
}

type SettingsTab = 'general' | 'user' | 'backup' | 'audit';

export const SettingsView: React.FC<SettingsViewProps> = ({
  isAdmin,
  user,
  initialTab = 'general',
  canManageUsers,
  onOpenUserManagement,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Company Information
  const [companyInfo, setCompanyInfo] = useState<CompanyInfo>({
    companyName: 'ALD CoreLedger Property & Land Transfer Services',
    registrationNumber: '',
    address: '',
    phone: '',
    email: '',
  });
  const [savingCompany, setSavingCompany] = useState(false);

  // System Settings
  const [systemSettings, setSystemSettings] = useState<SystemSettings>({
    currencyLabel: 'PKR',
    inactivityTimeoutMinutes: 2,
    singleSessionPerUser: true,
    dailyAutoBackup: true,
  });
  const [savingSystem, setSavingSystem] = useState(false);

  // Financial Year Closing
  const [closingDate, setClosingDate] = useState('2027-06-30');
  const [updatedBy, setUpdatedBy] = useState('');
  const [updatedAt, setUpdatedAt] = useState('');
  const [savingFy, setSavingFy] = useState(false);

  // User Settings (Own Password)
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPw, setChangingPw] = useState(false);

  // Backup & Restore
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [backupBusy, setBackupBusy] = useState(false);
  const [pendingRestoreFilename, setPendingRestoreFilename] = useState<string | null>(null);
  const [pendingUploadRestore, setPendingUploadRestore] = useState<{
    filename: string;
    base64Data: string;
  } | null>(null);

  // Audit Log
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditQuery, setAuditQuery] = useState('');
  const [auditEntityFilter, setAuditEntityFilter] = useState('');

  const loadSettings = useCallback(async (q = '', entityType = '') => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getSettings({
        q: q || undefined,
        entityType: entityType || undefined,
      });
      setClosingDate(res.financialYearClosingDate);
      setUpdatedBy(res.updatedBy);
      setUpdatedAt(res.updatedAt);
      setCompanyInfo(res.companyInfo);
      setSystemSettings(res.systemSettings);
      setAuditLogs(res.auditLogs);
      setBackups(res.backups);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings(auditQuery, auditEntityFilter);
  }, [loadSettings, auditQuery, auditEntityFilter]);

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCompany(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateCompanyInfo(companyInfo);
      setCompanyInfo(res.companyInfo);
      setNotice('Company Information saved and recorded in Audit Log.');
      await loadSettings(auditQuery, auditEntityFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Company Information.');
    } finally {
      setSavingCompany(false);
    }
  };

  const handleSaveSystem = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSystem(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateSystemSettings(systemSettings);
      setSystemSettings(res.systemSettings);
      setNotice('System Settings updated and recorded in Audit Log.');
      await loadSettings(auditQuery, auditEntityFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update System Settings.');
    } finally {
      setSavingSystem(false);
    }
  };

  const handleSaveFy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingFy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateFinancialYear(closingDate);
      setNotice(`Financial year closing date updated to ${res.financialYearClosingDate}.`);
      await loadSettings(auditQuery, auditEntityFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save financial year setting.');
    } finally {
      setSavingFy(false);
    }
  };

  const handleChangeOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setChangingPw(true);
    try {
      const res = await api.changeOwnPassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });
      setNotice(res.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await loadSettings(auditQuery, auditEntityFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setChangingPw(false);
    }
  };

  const handleCreateBackup = async () => {
    setBackupBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createBackup();
      setBackups(res.backups);
      setNotice(`Manual backup "${res.backup.filename}" created safely.`);
      await loadSettings(auditQuery, auditEntityFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup creation failed.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleDownloadBackup = async (filename: string) => {
    setError(null);
    try {
      const blob = await api.downloadBackupBlob(filename);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download backup.');
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestoreFilename) return;
    setBackupBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.restoreBackup(pendingRestoreFilename);
      setBackups(res.backups);
      setNotice(res.message);
      setPendingRestoreFilename(null);
      await loadSettings(auditQuery, auditEntityFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleFileSelectedForRestore = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        const commaIdx = result.indexOf(',');
        const base64Data = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
        setPendingUploadRestore({ filename: file.name, base64Data });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleConfirmUploadRestore = async () => {
    if (!pendingUploadRestore) return;
    setBackupBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.uploadRestoreBackup(
        pendingUploadRestore.filename,
        pendingUploadRestore.base64Data
      );
      setBackups(res.backups);
      setNotice(res.message);
      setPendingUploadRestore(null);
      await loadSettings(auditQuery, auditEntityFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uploaded backup restore failed.');
    } finally {
      setBackupBusy(false);
    }
  };

  if (loading && auditLogs.length === 0) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading settings...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Settings, Backup &amp; Audit Log</h2>
          <p className="text-sm text-slate-500">
            Company Information, System Settings, Financial Year Closing, User Settings,
            Permissions, and Database Backups
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          {[
            { id: 'general' as SettingsTab, label: 'Company & System' },
            { id: 'user' as SettingsTab, label: 'User & Permissions' },
            { id: 'backup' as SettingsTab, label: 'Backup & Restore' },
            { id: 'audit' as SettingsTab, label: 'Audit Log' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'bg-white text-blue-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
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

      {activeTab === 'general' && (
        <div className="space-y-6">
          {/* 1. Company Information */}
          <form onSubmit={handleSaveCompany} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Building2 className="w-4 h-4 text-slate-700" />
              <div>
                <h3 className="text-base font-semibold text-slate-900">Company Information</h3>
                <p className="text-xs text-slate-500">
                  Displayed on Daily Financial Receipt and Daily Report A4 headers and PDF exports
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="co-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Company Name
                </label>
                <input
                  id="co-name"
                  type="text"
                  required
                  disabled={!isAdmin}
                  value={companyInfo.companyName}
                  onChange={(e) => setCompanyInfo({ ...companyInfo, companyName: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm disabled:bg-slate-50"
                />
              </div>

              <div>
                <label htmlFor="co-reg" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Registration / NTN Number
                </label>
                <input
                  id="co-reg"
                  type="text"
                  disabled={!isAdmin}
                  value={companyInfo.registrationNumber}
                  onChange={(e) =>
                    setCompanyInfo({ ...companyInfo, registrationNumber: e.target.value })
                  }
                  placeholder="Optional NTN / License #"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono disabled:bg-slate-50"
                />
              </div>

              <div>
                <label htmlFor="co-phone" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Phone Number
                </label>
                <input
                  id="co-phone"
                  type="text"
                  disabled={!isAdmin}
                  value={companyInfo.phone}
                  onChange={(e) => setCompanyInfo({ ...companyInfo, phone: e.target.value })}
                  placeholder="Office contact number"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono disabled:bg-slate-50"
                />
              </div>

              <div>
                <label htmlFor="co-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Email Address
                </label>
                <input
                  id="co-email"
                  type="email"
                  disabled={!isAdmin}
                  value={companyInfo.email}
                  onChange={(e) => setCompanyInfo({ ...companyInfo, email: e.target.value })}
                  placeholder="accounts@company.pk"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm disabled:bg-slate-50"
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor="co-address" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Office Address
                </label>
                <input
                  id="co-address"
                  type="text"
                  disabled={!isAdmin}
                  value={companyInfo.address}
                  onChange={(e) => setCompanyInfo({ ...companyInfo, address: e.target.value })}
                  placeholder="Full office address for official printable reports"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm disabled:bg-slate-50"
                />
              </div>
            </div>

            {isAdmin && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingCompany}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingCompany ? 'Saving...' : 'Save Company Information'}</span>
                </button>
              </div>
            )}
          </form>

          {/* 2. System Settings */}
          <form onSubmit={handleSaveSystem} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Sliders className="w-4 h-4 text-slate-700" />
              <div>
                <h3 className="text-base font-semibold text-slate-900">System Settings</h3>
                <p className="text-xs text-slate-500">
                  Session control, inactivity timeout policy, and automatic daily backup settings
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="sys-currency" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Currency Label
                </label>
                <input
                  id="sys-currency"
                  type="text"
                  disabled={!isAdmin}
                  value={systemSettings.currencyLabel}
                  onChange={(e) =>
                    setSystemSettings({ ...systemSettings, currencyLabel: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono disabled:bg-slate-50"
                />
              </div>

              <div>
                <div className="block text-sm font-medium text-slate-700 mb-1.5">
                  Inactivity Session Timeout
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono text-slate-700">
                  {systemSettings.inactivityTimeoutMinutes} Minutes (Admin &amp; Staff Security Policy)
                </div>
              </div>

              <label className="flex items-start gap-3 rounded-lg border border-slate-200 p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={systemSettings.singleSessionPerUser}
                  onChange={(e) =>
                    setSystemSettings({
                      ...systemSettings,
                      singleSessionPerUser: e.target.checked,
                    })
                  }
                  className="mt-1 accent-slate-900"
                />
                <div>
                  <div className="text-sm font-medium text-slate-900">
                    One Active Device / Session Per User
                  </div>
                  <div className="text-xs text-slate-500">
                    Enforces single active device login per user with heartbeat monitoring
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 rounded-lg border border-slate-200 p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={systemSettings.dailyAutoBackup}
                  onChange={(e) =>
                    setSystemSettings({
                      ...systemSettings,
                      dailyAutoBackup: e.target.checked,
                    })
                  }
                  className="mt-1 accent-slate-900"
                />
                <div>
                  <div className="text-sm font-medium text-slate-900">
                    Automatic Daily Database Backup
                  </div>
                  <div className="text-xs text-slate-500">
                    Generates a verified daily snapshot in server storage automatically
                  </div>
                </div>
              </label>
            </div>

            {isAdmin && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingSystem}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingSystem ? 'Saving...' : 'Save System Settings'}</span>
                </button>
              </div>
            )}
          </form>

          {/* 3. Financial Year Closing */}
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Calendar className="w-4 h-4 text-violet-600" />
              <h3 className="text-base font-semibold text-slate-900">Financial Year Closing</h3>
            </div>
            <form onSubmit={handleSaveFy} className="mt-4 flex flex-col sm:flex-row sm:items-end gap-4">
              <div>
                <label htmlFor="fy-closing-date" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Selected Closing Date (Admin Configurable)
                </label>
                <input
                  id="fy-closing-date"
                  type="date"
                  required
                  disabled={!isAdmin}
                  value={closingDate}
                  onChange={(e) => setClosingDate(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono disabled:bg-slate-50"
                />
              </div>
              {isAdmin && (
                <button
                  type="submit"
                  disabled={savingFy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-50 transition-colors"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingFy ? 'Saving...' : 'Save Closing Date'}</span>
                </button>
              )}
            </form>
            {updatedBy && (
              <p className="text-xs text-slate-500 font-mono mt-3">
                Last updated by {updatedBy} {updatedAt ? `on ${new Date(updatedAt).toLocaleString()}` : ''}
              </p>
            )}
          </div>
        </div>
      )}

      {activeTab === 'user' && (
        <div className="space-y-6">
          {/* 4. User Settings */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <KeyRound className="w-4 h-4 text-slate-700" />
              <div>
                <h3 className="text-base font-semibold text-slate-900">User Settings</h3>
                <p className="text-xs text-slate-500">
                  Signed-in profile information and personal password management
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4 text-sm">
              <div>
                <div className="text-xs text-slate-500">Full Name</div>
                <div className="font-medium text-slate-900 mt-0.5">{user.fullName}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Username</div>
                <div className="font-mono text-slate-900 mt-0.5">{user.username}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Role &amp; Account Status</div>
                <div className="font-mono text-slate-900 mt-0.5">
                  {user.role} · {user.status}
                </div>
              </div>
            </div>

            <form onSubmit={handleChangeOwnPassword} className="space-y-4 max-w-lg">
              <h4 className="text-sm font-semibold text-slate-900">Change Your Password</h4>
              <PasswordInput
                id="own-cur-pw"
                label="Current Password"
                value={currentPassword}
                onChange={setCurrentPassword}
                required
              />
              <PasswordInput
                id="own-new-pw"
                label="New Password"
                value={newPassword}
                onChange={setNewPassword}
                placeholder="Minimum 6 characters"
                required
              />
              <PasswordInput
                id="own-conf-pw"
                label="Confirm New Password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                required
              />
              <button
                type="submit"
                disabled={changingPw}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {changingPw ? 'Updating Password...' : 'Update Password'}
              </button>
            </form>
          </div>

          {/* 5. Permissions */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-violet-600" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">Permissions</h3>
                  <p className="text-xs text-slate-500">
                    Effective module permissions enforced across all routes for {user.username}
                  </p>
                </div>
              </div>
              {canManageUsers && (
                <button
                  type="button"
                  onClick={onOpenUserManagement}
                  className="rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-violet-700 self-start transition-colors"
                >
                  Open User &amp; Role Management
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {MODULE_DEFINITIONS.map((m) => {
                const level = user.role === 'ADMIN' ? 'Add' : user.permissions[m.key] || 'No Access';
                return (
                  <div
                    key={m.key}
                    className="rounded-lg border border-slate-200 px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 truncate">{m.label}</div>
                      <div className="text-[11px] text-slate-500">{m.category}</div>
                    </div>
                    <span
                      className={`text-xs font-mono font-semibold shrink-0 ${
                        level === 'No Access'
                          ? 'text-red-700'
                          : level === 'Add'
                            ? 'text-emerald-700'
                            : 'text-blue-700'
                      }`}
                    >
                      {level}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'backup' && (
        <div className="space-y-6">
          {/* 6. Backup and Restore */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-blue-600" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">Backup and Restore</h3>
                  <p className="text-xs text-slate-500">
                    Online verified D1 database snapshots, JSON downloads, and atomic restoration
                  </p>
                </div>
              </div>

              {isAdmin && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={handleCreateBackup}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span>{backupBusy ? 'Working...' : 'Create Backup Now'}</span>
                  </button>

                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload &amp; Restore .json</span>
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleFileSelectedForRestore}
                      className="sr-only"
                    />
                  </label>
                </div>
              )}
            </div>

            {!isAdmin ? (
              <div className="text-sm text-slate-600">
                Only Administrators can create, download, or restore database backups.
              </div>
            ) : backups.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">
                No backups created yet. Click &quot;Create Backup Now&quot; to generate a verified
                snapshot.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Backup Filename</th>
                      <th className="py-2.5 px-4 font-medium">Type</th>
                      <th className="py-2.5 px-4 font-medium text-right">Size</th>
                      <th className="py-2.5 px-4 font-medium">Created At</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {backups.map((b) => (
                      <tr key={b.filename} className="hover:bg-slate-50/75">
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-900">
                          {b.filename}
                        </td>
                        <td className="py-2.5 px-4 text-xs font-medium text-slate-700">{b.type}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-slate-600">
                          {(b.sizeBytes / 1024).toFixed(1)} KB
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-500">
                          {new Date(b.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => void handleDownloadBackup(b.filename)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Download className="w-3 h-3" />
                            <span>Download</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingRestoreFilename(b.filename)}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore</span>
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
      )}

      {activeTab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-slate-700" />
              <h3 className="text-base font-semibold text-slate-900">
                Complete System Audit Log ({auditLogs.length})
              </h3>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={auditQuery}
                  onChange={(e) => setAuditQuery(e.target.value)}
                  placeholder="Search user, action, entity..."
                  aria-label="Search audit log"
                  className="rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
                />
              </div>
              <select
                value={auditEntityFilter}
                onChange={(e) => setAuditEntityFilter(e.target.value)}
                aria-label="Filter audit entity"
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
              >
                <option value="">All Categories</option>
                <option value="TRANSACTION">Transactions</option>
                <option value="CASE">Cases</option>
                <option value="CASE_PROPERTY">Property Changes</option>
                <option value="CASE_FEES">Additional Fees &amp; Charges</option>
                <option value="CASE_DETAILS">Party &amp; Reference Details</option>
                <option value="CASE_REFERENCES">Tax References</option>
                <option value="CLIENT">Clients</option>
                <option value="USER">Users &amp; Permissions</option>
                <option value="AUTH">Auth &amp; Sessions</option>
                <option value="SETTINGS">Settings</option>
                <option value="BACKUP">Backups</option>
              </select>
            </div>
          </div>

          {auditLogs.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">
              No matching audit entries found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Timestamp</th>
                    <th className="py-2.5 px-4 font-medium">User</th>
                    <th className="py-2.5 px-4 font-medium">Action</th>
                    <th className="py-2.5 px-4 font-medium">Entity</th>
                    <th className="py-2.5 px-4 font-medium">Old Values</th>
                    <th className="py-2.5 px-4 font-medium">New Values</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="align-top">
                      <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                        {new Date(log.performedAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{log.performedBy}</td>
                      <td className="py-2.5 px-4 font-medium text-slate-800">
                        {log.action.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">
                        {log.entityType} #{log.entityId}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 max-w-xs break-all">
                        {log.oldValues || '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 max-w-xs break-all">
                        {log.newValues || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Restore Confirmation Modal (Server Snapshot) */}
      {pendingRestoreFilename && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="restore-modal-title"
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h3 id="restore-modal-title" className="text-base font-bold text-slate-900">
              Confirm Database Restore
            </h3>
            <p className="text-sm text-slate-600">
              Are you sure you want to restore the centralized database from{' '}
              <span className="font-mono font-semibold text-slate-900">
                {pendingRestoreFilename}
              </span>
              ? A safety pre-restore backup of the current database will be created automatically
              before restoring.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => setPendingRestoreFilename(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => void handleConfirmRestore()}
                className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {backupBusy ? 'Restoring...' : 'Confirm Restore'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore Confirmation Modal (Uploaded File) */}
      {pendingUploadRestore && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="upload-restore-title"
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h3 id="upload-restore-title" className="text-base font-bold text-slate-900">
              Confirm Restore From Uploaded File
            </h3>
            <p className="text-sm text-slate-600">
              Validate and restore the centralized database from uploaded file{' '}
              <span className="font-mono font-semibold text-slate-900">
                {pendingUploadRestore.filename}
              </span>
              ? A safety pre-restore backup will be created automatically first.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => setPendingUploadRestore(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => void handleConfirmUploadRestore()}
                className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {backupBusy ? 'Validating & Restoring...' : 'Validate & Restore'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
