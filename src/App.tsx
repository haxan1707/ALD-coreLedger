import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  FileSpreadsheet,
  FolderKanban,
  History,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  Settings,
  Shield,
  Users,
  UserCheck,
  X,
} from 'lucide-react';
import { api, getAuthToken, setAuthToken, setSessionExpiredHandler } from './lib/api.ts';
import type { ModuleKey, UserProfile } from './shared/types.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { DailyBalanceHistoryView } from './components/DailyBalanceHistoryView.tsx';
import { ClientsView } from './components/ClientsView.tsx';
import { CasesView } from './components/CasesView.tsx';
import { AccountsView } from './components/AccountsView.tsx';
import { TransactionLedgerView } from './components/TransactionLedgerView.tsx';
import { FinancialAccountsView } from './components/FinancialAccountsView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { UserManagementView } from './components/UserManagementView.tsx';
import { SettingsView } from './components/SettingsView.tsx';

type NavId =
  | 'dashboard'
  | 'dailyHistory'
  | 'clients'
  | 'cases'
  | 'accounts'
  | 'ledger'
  | 'financialAccounts'
  | 'reports'
  | 'users'
  | 'permissions'
  | 'audit'
  | 'settings';

const INACTIVITY_TIMEOUT_MS = 120_000; // 2 minutes per Section 26
const WARNING_THRESHOLD_MS = 90_000; // Show warning 30s before automatic logout

export default function App() {
  const [bootLoading, setBootLoading] = useState(true);
  const [adminConfigured, setAdminConfigured] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [activeNav, setActiveNav] = useState<NavId>('dashboard');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [caseCreateClientId, setCaseCreateClientId] = useState<string | null>(null);
  const [startCaseInCreate, setStartCaseInCreate] = useState(false);
  const [startClientInCreate, setStartClientInCreate] = useState(false);

  // Inactivity timeout state
  const lastActivityRef = useRef<number>(Date.now());
  const [timeoutWarningSeconds, setTimeoutWarningSeconds] = useState<number | null>(null);
  const warningOpenRef = useRef(false);

  useEffect(() => {
    api
      .bootstrapStatus()
      .then((res) => setAdminConfigured(res.adminConfigured))
      .catch((err) => {
        setSessionNotice(
          err instanceof Error
            ? err.message
            : 'Unable to reach backend API server. Verify Worker and D1 configuration.'
        );
      })
      .finally(() => setBootLoading(false));
  }, []);

  const clearClientAuthState = useCallback((noticeMessage: string | null) => {
    setAuthToken(null);
    setUser(null);
    setTimeoutWarningSeconds(null);
    warningOpenRef.current = false;
    setSelectedClientId(null);
    setSelectedCaseId(null);
    setSessionNotice(noticeMessage);
  }, []);

  const handleSignOut = useCallback(
    async (reason: 'MANUAL' | 'INACTIVITY_TIMEOUT' = 'MANUAL') => {
      try {
        if (getAuthToken()) {
          await api.logout(reason);
        }
      } catch {
        // ignore if already expired
      }
      clearClientAuthState(
        reason === 'INACTIVITY_TIMEOUT'
          ? 'You were automatically signed out after 2 minutes of inactivity. Any unsaved form drafts on this tab were preserved.'
          : null
      );
    },
    [clearClientAuthState]
  );

  // Register global 401 session expiration handler (e.g., taken over by another device or expired)
  useEffect(() => {
    setSessionExpiredHandler((msg) => {
      clearClientAuthState(msg || 'Your session expired or was signed in from another device.');
    });
    return () => setSessionExpiredHandler(null);
  }, [clearClientAuthState]);

  // Release session when closing browser tab/window
  useEffect(() => {
    if (!user) return;
    const handlePageHide = () => {
      const tok = getAuthToken();
      if (tok && typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon(
          '/api/auth/logout-beacon',
          new Blob([JSON.stringify({ token: tok })], { type: 'application/json' })
        );
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => window.removeEventListener('pagehide', handlePageHide);
  }, [user]);

  // 2-minute inactivity timeout + 25s heartbeat for both Admin and regular users
  useEffect(() => {
    if (!user) return;

    lastActivityRef.current = Date.now();
    warningOpenRef.current = false;
    setTimeoutWarningSeconds(null);

    const recordActivity = () => {
      // Once the warning modal is visible, require clicking "Stay Signed In" so accidental scroll doesn't hide it
      if (!warningOpenRef.current) {
        lastActivityRef.current = Date.now();
      }
    };

    const events: Array<keyof WindowEventMap> = [
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'input',
    ];
    for (const ev of events) {
      window.addEventListener(ev, recordActivity, { passive: true });
    }

    const tickInterval = window.setInterval(() => {
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs >= INACTIVITY_TIMEOUT_MS) {
        void handleSignOut('INACTIVITY_TIMEOUT');
        return;
      }
      if (idleMs >= WARNING_THRESHOLD_MS) {
        const remainingSec = Math.max(1, Math.ceil((INACTIVITY_TIMEOUT_MS - idleMs) / 1000));
        warningOpenRef.current = true;
        setTimeoutWarningSeconds(remainingSec);
      } else if (warningOpenRef.current) {
        warningOpenRef.current = false;
        setTimeoutWarningSeconds(null);
      }
    }, 1000);

    const heartbeatInterval = window.setInterval(() => {
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs < WARNING_THRESHOLD_MS) {
        void api.heartbeat().catch(() => {
          // 401 handled globally by sessionExpiredHandler
        });
      }
    }, 25_000);

    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, recordActivity);
      }
      window.clearInterval(tickInterval);
      window.clearInterval(heartbeatInterval);
    };
  }, [user, handleSignOut]);

  const handleStaySignedIn = async () => {
    lastActivityRef.current = Date.now();
    warningOpenRef.current = false;
    setTimeoutWarningSeconds(null);
    try {
      await api.heartbeat();
    } catch {
      // 401 handled globally
    }
  };

  const canAccess = (mod: ModuleKey, required: 'View' | 'Add' = 'View'): boolean => {
    if (!user) return false;
    if (user.role === 'ADMIN') return true;
    const lvl = user.permissions[mod] || 'No Access';
    if (required === 'View') return lvl === 'View' || lvl === 'Add';
    return lvl === 'Add';
  };

  const navItems = useMemo(() => {
    if (!user) return [];
    const items: Array<{
      id: NavId;
      label: string;
      icon: React.FC<{ className?: string }>;
      visible: boolean;
    }> = [
      {
        id: 'dashboard',
        label: 'Dashboard',
        icon: LayoutDashboard,
        visible: canAccess('dashboard', 'View'),
      },
      {
        id: 'clients',
        label: 'Client Profiles',
        icon: Users,
        visible: canAccess('clientProfiles', 'View') || canAccess('addClient', 'Add'),
      },
      {
        id: 'cases',
        label: 'Case Management',
        icon: FolderKanban,
        visible: canAccess('caseAccess', 'View') || canAccess('addCase', 'Add'),
      },
      {
        id: 'accounts',
        label: 'Daily Accounts',
        icon: Receipt,
        visible: canAccess('accounts', 'View'),
      },
      {
        id: 'ledger',
        label: 'Transaction Ledger',
        icon: BookOpen,
        visible: canAccess('transactionLedger', 'View'),
      },
      {
        id: 'financialAccounts',
        label: 'Financial Accounts',
        icon: Landmark,
        visible: canAccess('financialAccounts', 'View'),
      },
      {
        id: 'reports',
        label: 'Reports',
        icon: FileSpreadsheet,
        visible: canAccess('reports', 'View'),
      },
      {
        id: 'users',
        label: 'User Management',
        icon: UserCheck,
        visible: canAccess('userManagement', 'View'),
      },
      {
        id: 'permissions',
        label: 'Permissions',
        icon: Shield,
        visible: canAccess('userManagement', 'View') || canAccess('settings', 'View'),
      },
      {
        id: 'audit',
        label: 'Audit Log',
        icon: History,
        visible: canAccess('settings', 'View'),
      },
      {
        id: 'settings',
        label: 'Settings',
        icon: Settings,
        visible: canAccess('settings', 'View'),
      },
    ];
    return items.filter((item) => item.visible);
  }, [user]);

  useEffect(() => {
    if (user && navItems.length > 0) {
      const effectiveNav = activeNav === 'dailyHistory' ? 'dashboard' : activeNav;
      const currentAllowed = navItems.some((item) => item.id === effectiveNav);
      if (!currentAllowed) {
        setActiveNav(navItems[0].id);
      }
    }
  }, [user, navItems, activeNav]);

  const openClient = (clientId: string) => {
    setSelectedClientId(clientId);
    setSelectedCaseId(null);
    setStartClientInCreate(false);
    setActiveNav('clients');
  };

  const openCase = (caseId: string) => {
    setSelectedCaseId(caseId);
    setStartCaseInCreate(false);
    setActiveNav('cases');
  };

  const startNewCaseForClient = (clientId: string) => {
    setSelectedCaseId(null);
    setCaseCreateClientId(clientId);
    setStartCaseInCreate(true);
    setActiveNav('cases');
  };

  if (bootLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        Loading ALD CoreLedger...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        adminConfigured={adminConfigured}
        sessionNotice={sessionNotice}
        onClearSessionNotice={() => setSessionNotice(null)}
        onAdminCreated={() => setAdminConfigured(true)}
        onAuthenticated={(authenticatedUser) => {
          setSessionNotice(null);
          setUser(authenticatedUser);
          setActiveNav('dashboard');
        }}
      />
    );
  }

  const activeNavLabel =
    activeNav === 'dailyHistory'
      ? 'Dashboard / Daily Balance History'
      : navItems.find((i) => i.id === activeNav)?.label || 'Workspace';

  return (
    <div className="min-h-screen bg-[#fffdf5] flex">
      {/* Desktop Dark Navy Sidebar */}
      <aside className="ald-sidebar no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0B1736] text-slate-100 border-r border-slate-800/80">
        <div className="ald-sidebar-brand h-16 px-5 flex items-center gap-3 border-b border-white/10">
          <div className="ald-brand-mark w-8 h-8 rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 text-white flex items-center justify-center shrink-0 shadow-xs">
            <Building2 className="w-4 h-4" />
          </div>
          <span className="font-display font-bold text-base text-white tracking-wide whitespace-nowrap">
            ALD CoreLedger
          </span>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              activeNav === item.id || (activeNav === 'dailyHistory' && item.id === 'dashboard');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveNav(item.id);
                  setSelectedClientId(null);
                  setSelectedCaseId(null);
                  setStartCaseInCreate(false);
                  setStartClientInCreate(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors duration-150 ${
                  isActive
                    ? 'bg-gradient-to-r from-blue-600 to-violet-600 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-blue-300/80'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="ald-sidebar-footer p-4 border-t border-white/10 bg-[#081128]">
          <div className="text-sm font-medium text-white truncate">{user.fullName}</div>
          <div className="text-xs font-mono text-blue-200/75 mt-0.5">
            {user.username} · {user.role}
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut('MANUAL')}
            className="mt-3 w-full inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-white/10 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Dark Navy Drawer */}
      {mobileMenuOpen && (
        <div className="ald-mobile-drawer no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="ald-sidebar relative w-64 max-w-full bg-[#0B1736] text-slate-100 h-full flex flex-col border-r border-slate-800/80 z-10">
            <div className="ald-sidebar-brand h-16 px-5 flex items-center justify-between border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <div className="ald-brand-mark w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 text-white flex items-center justify-center shrink-0">
                  <Building2 className="w-3.5 h-3.5" />
                </div>
                <span className="font-display font-bold text-base text-white">
                  ALD CoreLedger
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 text-slate-300 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive =
                  activeNav === item.id || (activeNav === 'dailyHistory' && item.id === 'dashboard');
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveNav(item.id);
                      setMobileMenuOpen(false);
                      setSelectedClientId(null);
                      setSelectedCaseId(null);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors duration-150 ${
                      isActive
                        ? 'bg-gradient-to-r from-blue-600 to-violet-600 text-white'
                        : 'text-slate-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-white/10 bg-[#081128]">
              <button
                type="button"
                onClick={() => void handleSignOut('MANUAL')}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-white/10"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="no-print ald-topbar no-print h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 hidden sm:inline">ALD CoreLedger</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {canAccess('addClient', 'Add') && activeNav !== 'clients' && (
              <button
                type="button"
                onClick={() => {
                  setSelectedClientId(null);
                  setStartClientInCreate(true);
                  setActiveNav('clients');
                }}
                className="hidden sm:inline-flex rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 whitespace-nowrap transition-colors"
              >
                New Client
              </button>
            )}
            {canAccess('addCase', 'Add') && activeNav !== 'cases' && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCaseId(null);
                  setCaseCreateClientId(null);
                  setStartCaseInCreate(true);
                  setActiveNav('cases');
                }}
                className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap transition-colors"
              >
                New Case
              </button>
            )}
          </div>
        </header>

        <main className="ald-main flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto animate-panel-enter">
          {navItems.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
              Your account currently has No Access assigned to any module. Please contact the
              Administrator to configure your role permissions.
            </div>
          ) : (
            <>
              {activeNav === 'dashboard' && canAccess('dashboard', 'View') && (
                <DashboardView
                  onOpenClient={openClient}
                  onOpenCase={openCase}
                  onOpenDailyHistory={() => setActiveNav('dailyHistory')}
                />
              )}

              {activeNav === 'dailyHistory' && canAccess('dashboard', 'View') && (
                <DailyBalanceHistoryView
                  onBackToDashboard={() => setActiveNav('dashboard')}
                  onOpenCase={openCase}
                />
              )}

              {activeNav === 'clients' &&
                (canAccess('clientProfiles', 'View') || canAccess('addClient', 'Add')) && (
                  <ClientsView
                    username={user.username}
                    canAddClient={canAccess('addClient', 'Add')}
                    canEditClient={
                      user.role === 'ADMIN' ||
                      canAccess('addClient', 'Add') ||
                      canAccess('clientProfiles', 'Add')
                    }
                    canAddCase={canAccess('addCase', 'Add')}
                    selectedClientId={selectedClientId}
                    onSelectClient={setSelectedClientId}
                    onOpenCase={openCase}
                    onStartNewCaseForClient={startNewCaseForClient}
                    startInCreateMode={startClientInCreate}
                  />
                )}

              {activeNav === 'cases' &&
                (canAccess('caseAccess', 'View') || canAccess('addCase', 'Add')) && (
                  <CasesView
                    username={user.username}
                    isAdmin={user.role === 'ADMIN'}
                    canAddCase={canAccess('addCase', 'Add')}
                    canEditDetails={
                      user.role === 'ADMIN' ||
                      canAccess('caseAccess', 'Add') ||
                      canAccess('addCase', 'Add')
                    }
                    canEditReferences={
                      user.role === 'ADMIN' ||
                      canAccess('caseAccess', 'Add') ||
                      canAccess('accounts', 'Add')
                    }
                    canEditFees={
                      user.role === 'ADMIN' ||
                      canAccess('caseAccess', 'Add') ||
                      canAccess('addCase', 'Add') ||
                      canAccess('accounts', 'Add')
                    }
                    selectedCaseId={selectedCaseId}
                    onSelectCase={setSelectedCaseId}
                    onOpenClient={openClient}
                    prefillClientId={caseCreateClientId}
                    startInCreateMode={startCaseInCreate}
                    onClearCreateIntent={() => {
                      setStartCaseInCreate(false);
                      setCaseCreateClientId(null);
                    }}
                  />
                )}

              {activeNav === 'accounts' && canAccess('accounts', 'View') && (
                <AccountsView
                  username={user.username}
                  isAdmin={user.role === 'ADMIN'}
                  canAdd={canAccess('accounts', 'Add')}
                  canTransfer={canAccess('financialAccounts', 'Add') || canAccess('accounts', 'Add')}
                />
              )}

              {activeNav === 'ledger' && canAccess('transactionLedger', 'View') && (
                <TransactionLedgerView
                  isAdmin={user.role === 'ADMIN'}
                  onOpenCase={openCase}
                />
              )}

              {activeNav === 'financialAccounts' && canAccess('financialAccounts', 'View') && (
                <FinancialAccountsView
                  canAddTransfer={
                    canAccess('financialAccounts', 'Add') || canAccess('accounts', 'Add')
                  }
                  onOpenCase={openCase}
                />
              )}

              {activeNav === 'reports' && canAccess('reports', 'View') && <ReportsView />}

              {activeNav === 'users' && canAccess('userManagement', 'View') && (
                <UserManagementView isAdmin={user.role === 'ADMIN'} />
              )}

              {activeNav === 'permissions' &&
                (canAccess('userManagement', 'View') || canAccess('settings', 'View')) &&
                (canAccess('userManagement', 'View') ? (
                  <UserManagementView isAdmin={user.role === 'ADMIN'} />
                ) : (
                  <SettingsView
                    isAdmin={user.role === 'ADMIN'}
                    user={user}
                    initialTab="user"
                    canManageUsers={false}
                    onOpenUserManagement={() => setActiveNav('users')}
                  />
                ))}

              {activeNav === 'audit' && canAccess('settings', 'View') && (
                <SettingsView
                  isAdmin={user.role === 'ADMIN'}
                  user={user}
                  initialTab="audit"
                  canManageUsers={canAccess('userManagement', 'View')}
                  onOpenUserManagement={() => setActiveNav('users')}
                />
              )}

              {activeNav === 'settings' && canAccess('settings', 'View') && (
                <SettingsView
                  isAdmin={user.role === 'ADMIN'}
                  user={user}
                  initialTab="general"
                  canManageUsers={canAccess('userManagement', 'View')}
                  onOpenUserManagement={() => setActiveNav('users')}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Section 26: 2-Minute Inactivity Timeout Warning Modal */}
      {timeoutWarningSeconds !== null && (
        <div className="no-print fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="inactivity-title"
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl animate-panel-enter"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 id="inactivity-title" className="text-base font-bold text-slate-900">
                  Session Inactivity Warning
                </h3>
                <p className="text-sm text-slate-600 mt-1">
                  For financial security, you will be signed out in{' '}
                  <span className="font-mono font-bold text-amber-700">
                    {timeoutWarningSeconds}s
                  </span>{' '}
                  due to inactivity. Any unsaved form drafts will be preserved.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => void handleSignOut('MANUAL')}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Sign Out Now
              </button>
              <button
                type="button"
                onClick={() => void handleStaySignedIn()}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 transition-colors"
              >
                Stay Signed In
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
