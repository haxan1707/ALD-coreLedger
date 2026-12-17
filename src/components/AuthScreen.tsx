import React, { useEffect, useState } from 'react';
import { ArrowLeft, Building2, KeyRound, ShieldAlert, ShieldCheck, UserPlus } from 'lucide-react';
import { ApiError, api, setAuthToken } from '../lib/api.ts';
import type { UserProfile } from '../shared/types.ts';
import { PasswordInput } from './PasswordInput.tsx';

interface AuthScreenProps {
  adminConfigured: boolean;
  sessionNotice?: string | null;
  onClearSessionNotice?: () => void;
  onAuthenticated: (user: UserProfile) => void;
  onAdminCreated: () => void;
}

type AuthMode = 'login' | 'register' | 'recover';

export const AuthScreen: React.FC<AuthScreenProps> = ({
  adminConfigured,
  sessionNotice,
  onClearSessionNotice,
  onAuthenticated,
  onAdminCreated,
}) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sessionConflict, setSessionConflict] = useState<{
    message: string;
    activeDevice?: string;
    lastActiveAt?: string;
  } | null>(null);

  useEffect(() => {
    if (sessionNotice) {
      setNotice(null);
      setError(null);
    }
  }, [sessionNotice]);

  // Admin setup state
  const [adminName, setAdminName] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPin, setAdminPin] = useState('');

  // Login state
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Registration state
  const [regFullName, setRegFullName] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');

  // Recovery state
  const [recUsername, setRecUsername] = useState('');
  const [recPin, setRecPin] = useState('');
  const [recNewPassword, setRecNewPassword] = useState('');

  const handleAdminSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.setupAdmin({
        fullName: adminName,
        username: adminUsername,
        password: adminPassword,
        recoveryPin: adminPin,
      });
      setAuthToken(res.token);
      onAdminCreated();
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin setup failed.');
    } finally {
      setLoading(false);
    }
  };

  const executeLogin = async (forceTakeover = false) => {
    setError(null);
    setNotice(null);
    setSessionConflict(null);
    onClearSessionNotice?.();
    setLoading(true);
    try {
      const res = await api.login({
        username: loginUsername,
        password: loginPassword,
        forceTakeover,
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ACTIVE_SESSION_EXISTS') {
        setSessionConflict({
          message: err.message,
          activeDevice: err.activeDevice,
          lastActiveAt: err.lastActiveAt,
        });
      } else {
        setError(err instanceof Error ? err.message : 'Login failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeLogin(false);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSessionConflict(null);
    onClearSessionNotice?.();
    if (regPassword !== regConfirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.register({
        fullName: regFullName,
        username: regUsername,
        password: regPassword,
        confirmPassword: regConfirmPassword,
      });
      setNotice(res.message);
      setRegFullName('');
      setRegUsername('');
      setRegPassword('');
      setRegConfirmPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSessionConflict(null);
    onClearSessionNotice?.();
    setLoading(true);
    try {
      const res = await api.recoverAdmin({
        username: recUsername,
        recoveryPin: recPin,
        newPassword: recNewPassword,
      });
      setNotice(res.message);
      setMode('login');
      setRecPin('');
      setRecNewPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full mx-auto animate-panel-enter">
        <div className="mb-8 text-center">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-gradient-to-br from-[#0B1736] via-blue-700 to-violet-700 text-white mb-4 shadow-sm">
            <Building2 className="w-5 h-5" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">ALD CoreLedger</h1>
          <p className="text-sm text-slate-500 mt-1">
            Property &amp; Land Transfer Financial Management
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-xs">
          {!adminConfigured ? (
            <form onSubmit={handleAdminSetup} className="space-y-4">
              <div className="border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2 text-slate-900 font-semibold">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <h2>Initial Administrator Setup</h2>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  One-time setup for the primary system administrator. Public admin registration is
                  permanently locked once completed.
                </p>
              </div>

              {error && (
                <div role="alert" className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700">
                  {error}
                </div>
              )}

              <div>
                <label htmlFor="admin-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Admin Name
                </label>
                <input
                  id="admin-name"
                  type="text"
                  required
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  placeholder="Enter full name"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>

              <div>
                <label htmlFor="admin-username" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Username
                </label>
                <input
                  id="admin-username"
                  type="text"
                  required
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  placeholder="Unique admin username"
                  autoComplete="username"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>

              <PasswordInput
                id="admin-password"
                label="Password"
                value={adminPassword}
                onChange={setAdminPassword}
                placeholder="Minimum 6 characters"
                required
                autoComplete="new-password"
              />

              <PasswordInput
                id="admin-pin"
                label="4-digit Recovery PIN"
                value={adminPin}
                onChange={(val) => setAdminPin(val.replace(/\D/g, '').slice(0, 4))}
                placeholder="4-digit numeric PIN"
                required
                maxLength={4}
                inputMode="numeric"
              />

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {loading ? 'Creating Administrator...' : 'Complete Admin Setup'}
              </button>
            </form>
          ) : (
            <div>
              {mode === 'login' && (
                <div className="mb-5 border-b border-slate-100 pb-3">
                  <h2 className="text-lg font-semibold text-slate-900">Sign In</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Sign in with your authorized ALD CoreLedger account.
                  </p>
                </div>
              )}

              {mode === 'register' && (
                <div className="mb-5 border-b border-slate-100 pb-3 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900">Create Account</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Staff registration request</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setNotice(null);
                      setSessionConflict(null);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Sign In</span>
                  </button>
                </div>
              )}

              {mode === 'recover' && (
                <div className="mb-5 border-b border-slate-100 pb-3 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900">Forgot Password</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Administrator PIN recovery</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setNotice(null);
                      setSessionConflict(null);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Sign In</span>
                  </button>
                </div>
              )}

              {sessionNotice && (
                <div role="status" className="mb-4 rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-sm text-amber-900">
                  {sessionNotice}
                </div>
              )}

              {error && (
                <div role="alert" className="mb-4 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700">
                  {error}
                </div>
              )}

              {sessionConflict && (
                <div role="alert" className="mb-4 rounded-lg bg-amber-50 border border-amber-300 p-3.5 text-sm text-amber-950 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
                    <div>
                      <div className="font-semibold">Active Session Detected</div>
                      <p className="text-xs text-amber-900 mt-0.5">{sessionConflict.message}</p>
                      {sessionConflict.lastActiveAt && (
                        <p className="text-[11px] font-mono text-amber-800 mt-1">
                          Last heartbeat: {new Date(sessionConflict.lastActiveAt).toLocaleTimeString()}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setSessionConflict(null)}
                      className="rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => executeLogin(true)}
                      className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      {loading ? 'Releasing...' : 'Release Previous Session & Sign In'}
                    </button>
                  </div>
                </div>
              )}

              {notice && (
                <div role="status" className="mb-4 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-sm text-emerald-800">
                  {notice}
                </div>
              )}

              {mode === 'login' && (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label htmlFor="login-username" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Username
                    </label>
                    <input
                      id="login-username"
                      type="text"
                      required
                      value={loginUsername}
                      onChange={(e) => setLoginUsername(e.target.value)}
                      placeholder="Enter your username"
                      autoComplete="username"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                  </div>

                  <PasswordInput
                    id="login-password"
                    label="Password"
                    value={loginPassword}
                    onChange={setLoginPassword}
                    placeholder="Enter your password"
                    required
                    autoComplete="current-password"
                  />

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
                  >
                    {loading ? 'Signing In...' : 'Sign In'}
                  </button>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('recover');
                        setError(null);
                        setNotice(null);
                        setSessionConflict(null);
                      }}
                      className="font-medium text-violet-700 hover:text-violet-900 hover:underline"
                    >
                      Forgot Password
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('register');
                        setError(null);
                        setNotice(null);
                        setSessionConflict(null);
                      }}
                      className="font-medium text-blue-700 hover:text-blue-900 hover:underline"
                    >
                      Sign Up
                    </button>
                  </div>
                </form>
              )}

              {mode === 'register' && (
                <form onSubmit={handleRegister} className="space-y-4">
                  <div className="flex items-center gap-2 text-xs text-slate-500 pb-1">
                    <UserPlus className="w-4 h-4 text-slate-400" />
                    <span>New accounts require Administrator approval before access.</span>
                  </div>

                  <div>
                    <label htmlFor="reg-fullname" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Full Name
                    </label>
                    <input
                      id="reg-fullname"
                      type="text"
                      required
                      value={regFullName}
                      onChange={(e) => setRegFullName(e.target.value)}
                      placeholder="Enter full name"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="reg-username" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Unique Username
                    </label>
                    <input
                      id="reg-username"
                      type="text"
                      required
                      value={regUsername}
                      onChange={(e) => setRegUsername(e.target.value)}
                      placeholder="Choose a unique username"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                    />
                  </div>

                  <PasswordInput
                    id="reg-password"
                    label="Password"
                    value={regPassword}
                    onChange={setRegPassword}
                    placeholder="Minimum 6 characters"
                    required
                    autoComplete="new-password"
                  />

                  <PasswordInput
                    id="reg-confirm-password"
                    label="Confirm Password"
                    value={regConfirmPassword}
                    onChange={setRegConfirmPassword}
                    placeholder="Re-enter password"
                    required
                    autoComplete="new-password"
                  />

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
                  >
                    {loading ? 'Submitting...' : 'Submit Registration'}
                  </button>
                </form>
              )}

              {mode === 'recover' && (
                <form onSubmit={handleRecoverAdmin} className="space-y-4">
                  <div className="flex items-center gap-2 text-xs text-slate-500 pb-1">
                    <KeyRound className="w-4 h-4 text-violet-600" />
                    <span>Reset Administrator password using the 4-digit Recovery PIN.</span>
                  </div>

                  <div>
                    <label htmlFor="rec-username" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Admin Username
                    </label>
                    <input
                      id="rec-username"
                      type="text"
                      required
                      value={recUsername}
                      onChange={(e) => setRecUsername(e.target.value)}
                      placeholder="Admin username"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none focus:ring-1 focus:ring-violet-600"
                    />
                  </div>

                  <PasswordInput
                    id="rec-pin"
                    label="4-digit Recovery PIN"
                    value={recPin}
                    onChange={(val) => setRecPin(val.replace(/\D/g, '').slice(0, 4))}
                    placeholder="4-digit PIN"
                    required
                    maxLength={4}
                    inputMode="numeric"
                  />

                  <PasswordInput
                    id="rec-new-password"
                    label="New Password"
                    value={recNewPassword}
                    onChange={setRecNewPassword}
                    placeholder="Minimum 6 characters"
                    required
                    autoComplete="new-password"
                  />

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-50 transition-colors"
                  >
                    {loading ? 'Resetting...' : 'Reset Admin Password'}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
