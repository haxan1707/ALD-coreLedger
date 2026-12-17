import type {
  AccountBalances,
  AuditLogEntry,
  BackupFileInfo,
  CasePropertyHistoryEntry,
  CaseRecord,
  CaseStatus,
  ClientOutstandingReport,
  ClientProfile,
  CompanyInfo,
  DailyBalanceHistoryRow,
  DailyBalanceSummary,
  LedgerTransaction,
  PaymentPurpose,
  PermissionsMap,
  SystemSettings,
  UserProfile,
} from '../shared/types.ts';

let authToken: string | null = null;
let sessionExpiredHandler: ((message: string) => void) | null = null;

export class ApiError extends Error {
  status: number;
  code?: string;
  activeDevice?: string;
  lastActiveAt?: string;

  constructor(
    message: string,
    status: number,
    extra?: { code?: string; activeDevice?: string; lastActiveAt?: string }
  ) {
    super(message);
    this.status = status;
    this.code = extra?.code;
    this.activeDevice = extra?.activeDevice;
    this.lastActiveAt = extra?.lastActiveAt;
  }
}

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setSessionExpiredHandler(handler: ((message: string) => void) | null): void {
  sessionExpiredHandler = handler;
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  const hadToken = Boolean(authToken);
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const res = await fetch(url, { ...options, headers });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  if (res.status === 204) {
    return {} as T;
  }

  if (!contentType.includes('application/json')) {
    const rawPreview = await res.text().catch(() => '');
    const isHtml = contentType.includes('text/html') || rawPreview.trimStart().startsWith('<');
    throw new ApiError(
      isHtml
        ? `API endpoint "${url}" returned HTML instead of JSON (HTTP ${res.status}). Ensure the Cloudflare Worker API is routed for /api/*.`
        : `Unexpected non-JSON response from "${url}" (HTTP ${res.status}).`,
      res.status || 502
    );
  }

  let data: Record<string, unknown>;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new ApiError(`Invalid JSON response returned from "${url}".`, res.status || 502);
  }

  if (!res.ok) {
    const message = typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    if (res.status === 401 && hadToken && !url.startsWith('/api/auth/login')) {
      sessionExpiredHandler?.(message);
    }
    throw new ApiError(message, res.status, {
      code: typeof data.code === 'string' ? data.code : undefined,
      activeDevice: typeof data.activeDevice === 'string' ? data.activeDevice : undefined,
      lastActiveAt: typeof data.lastActiveAt === 'string' ? data.lastActiveAt : undefined,
    });
  }
  return data as T;
}

export const api = {
  // Auth
  bootstrapStatus: () => request<{ adminConfigured: boolean }>('/api/auth/bootstrap-status'),
  setupAdmin: (payload: {
    fullName: string;
    username: string;
    password: string;
    recoveryPin: string;
  }) =>
    request<{ token: string; user: UserProfile }>('/api/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  register: (payload: {
    fullName: string;
    username: string;
    password: string;
    confirmPassword: string;
  }) =>
    request<{ message: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { username: string; password: string; forceTakeover?: boolean }) =>
    request<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  recoverAdmin: (payload: { username: string; recoveryPin: string; newPassword: string }) =>
    request<{ message: string }>('/api/auth/recover-admin', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  me: () => request<{ user: UserProfile }>('/api/auth/me'),
  heartbeat: () =>
    request<{ ok: boolean; timeoutMs: number; user: UserProfile }>('/api/auth/heartbeat', {
      method: 'POST',
    }),
  logout: (reason: 'MANUAL' | 'INACTIVITY_TIMEOUT' = 'MANUAL') =>
    request<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // Users
  listUsers: () => request<{ users: UserProfile[] }>('/api/users'),
  updateUserPermissions: (
    userId: number,
    payload: { permissions?: PermissionsMap; status?: string; expectedUpdatedAt?: string }
  ) =>
    request<{ user: UserProfile }>(`/api/users/${userId}/permissions`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  resetUserPassword: (userId: number, newPassword: string) =>
    request<{ message: string }>(`/api/users/${userId}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    }),

  // Clients
  listClients: (q = '') =>
    request<{ clients: Array<ClientProfile & { caseCount: number }> }>(
      `/api/clients${q ? `?q=${encodeURIComponent(q)}` : ''}`
    ),
  createClient: (payload: {
    clientId: string;
    clientName: string;
    contactNumber: string;
    address: string;
    remarks?: string;
    externalPassword: string;
  }) =>
    request<{ client: ClientProfile }>('/api/clients', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getClient: (clientId: string) =>
    request<{ client: ClientProfile; cases: CaseRecord[]; financialsVisible: boolean }>(
      `/api/clients/${encodeURIComponent(clientId)}`
    ),
  updateClient: (
    currentClientId: string,
    payload: {
      clientId: string;
      clientName: string;
      contactNumber: string;
      address: string;
      remarks?: string;
      externalPassword?: string;
      expectedUpdatedAt?: string;
    }
  ) =>
    request<{ client: ClientProfile }>(`/api/clients/${encodeURIComponent(currentClientId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Cases
  listCases: (params?: { q?: string; clientId?: string }) => {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.clientId) sp.set('clientId', params.clientId);
    const qs = sp.toString();
    return request<{ cases: CaseRecord[]; financialsVisible: boolean }>(
      `/api/cases${qs ? `?${qs}` : ''}`
    );
  },
  createCase: (payload: {
    applicationId: string;
    clientId: string;
    referenceName?: string;
    referenceMobile?: string;
    sellerName: string;
    sellerCnic: string;
    sellerMobile: string;
    sellerRelation?: string;
    sellerAddress?: string;
    purchaserName: string;
    purchaserCnic: string;
    purchaserMobile: string;
    purchaserRelation?: string;
    purchaserAddress?: string;
    mouza: string;
    ratePerMarla: number;
    totalLand: number;
    sellerStatus: 'Filer' | 'Non-Filer';
    purchaserStatus: 'Filer' | 'Non-Filer';
    registrationFee?: number;
    applicationFee?: number;
    verificationFee?: number;
    otherCharges?: number;
    otherChargesDescription?: string;
    sellerGainTaxPsid?: string;
    purchaserAdvanceTaxPsid?: string;
    stampDutyNumber?: string;
  }) =>
    request<{ case: CaseRecord }>('/api/cases', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getCase: (caseId: string) =>
    request<{
      case: CaseRecord;
      transactions: LedgerTransaction[];
      propertyHistory: CasePropertyHistoryEntry[];
      financialsVisible: boolean;
    }>(`/api/cases/${encodeURIComponent(caseId)}`),
  updateCaseReferences: (
    caseId: string,
    payload: {
      sellerGainTaxPsid: string;
      purchaserAdvanceTaxPsid: string;
      stampDutyNumber: string;
      expectedUpdatedAt?: string;
    }
  ) =>
    request<{ case: CaseRecord }>(`/api/cases/${encodeURIComponent(caseId)}/references`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateCaseFees: (
    caseId: string,
    payload: {
      registrationFee: number;
      applicationFee: number;
      verificationFee: number;
      otherCharges: number;
      otherChargesDescription?: string;
      reason?: string;
      expectedUpdatedAt?: string;
    }
  ) =>
    request<{ case: CaseRecord }>(`/api/cases/${encodeURIComponent(caseId)}/fees`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateCaseDetails: (
    caseId: string,
    payload: {
      referenceName: string;
      referenceMobile: string;
      sellerName: string;
      sellerCnic: string;
      sellerMobile: string;
      sellerRelation?: string;
      sellerAddress?: string;
      purchaserName: string;
      purchaserCnic: string;
      purchaserMobile: string;
      purchaserRelation?: string;
      purchaserAddress?: string;
      expectedUpdatedAt?: string;
    }
  ) =>
    request<{ case: CaseRecord }>(`/api/cases/${encodeURIComponent(caseId)}/details`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateCaseProperty: (
    caseId: string,
    payload: {
      mouza: string;
      ratePerMarla: number;
      totalLand: number;
      reason?: string;
      confirmFinancialImpact?: boolean;
      expectedUpdatedAt?: string;
    }
  ) =>
    request<{
      status: 'APPLIED' | 'PENDING_APPROVAL';
      case: CaseRecord;
      propertyHistory: CasePropertyHistoryEntry[];
    }>(`/api/cases/${encodeURIComponent(caseId)}/property`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  reviewPropertyChange: (
    caseId: string,
    changeId: number,
    payload: { decision: 'APPROVE' | 'REJECT'; reviewNotes?: string }
  ) =>
    request<{ case: CaseRecord; propertyHistory: CasePropertyHistoryEntry[] }>(
      `/api/cases/${encodeURIComponent(caseId)}/property-changes/${changeId}/review`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  updateCaseStatus: (
    caseId: string,
    payload: { status: CaseStatus; reason?: string; expectedUpdatedAt?: string }
  ) =>
    request<{ case: CaseRecord }>(`/api/cases/${encodeURIComponent(caseId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Transactions & Balances
  getAccountBalances: (date?: string) =>
    request<{ balances: AccountBalances }>(
      `/api/accounts/balances${date ? `?date=${encodeURIComponent(date)}` : ''}`
    ),
  recordIncome: (payload: {
    txDate: string;
    entryType: string;
    clientId?: string;
    caseId?: string;
    walkinName?: string;
    description: string;
    amount: number;
    paymentMethod: 'Cash' | 'Bank';
    paymentPurpose?: PaymentPurpose;
    referenceNumber?: string;
    remarks?: string;
  }) =>
    request<{ transaction: LedgerTransaction }>('/api/transactions/income', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  recordExpense: (payload: {
    txDate: string;
    entryType: string;
    clientId?: string;
    caseId?: string;
    walkinName?: string;
    expenseScope?: 'REGISTERED' | 'WALKIN';
    paymentPurpose?: PaymentPurpose;
    description: string;
    otherChargesDescription?: string;
    amount: number;
    additionalCharges?: number;
    paidBy: string;
    paymentMethod: 'Cash' | 'Bank' | 'Direct';
    referenceNumber?: string;
    remarks?: string;
    authorizedAdjustment?: boolean;
    adjustmentReason?: string;
  }) =>
    request<{ transaction: LedgerTransaction; updatedCase?: CaseRecord }>('/api/transactions/expense', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  recordTransfer: (payload: {
    txDate: string;
    transferType: 'Cash to Bank' | 'Bank to Cash';
    amount: number;
    referenceNumber?: string;
    remarks?: string;
  }) =>
    request<{ transaction: LedgerTransaction }>('/api/transactions/transfer', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listDepositsToCeo: () =>
    request<{ transactions: LedgerTransaction[] }>('/api/transactions/deposit-to-ceo'),
  recordDepositToCeo: (payload: {
    txDate: string;
    paymentMethod: 'Cash' | 'Bank';
    amount: number;
    description: string;
    referenceNumber?: string;
    remarks?: string;
  }) =>
    request<{ transaction: LedgerTransaction }>('/api/transactions/deposit-to-ceo', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listTransactions: (params?: { q?: string; date?: string; includeDeleted?: boolean }) => {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.date) sp.set('date', params.date);
    if (params?.includeDeleted !== undefined) sp.set('includeDeleted', String(params.includeDeleted));
    const qs = sp.toString();
    return request<{ transactions: LedgerTransaction[] }>(`/api/transactions${qs ? `?${qs}` : ''}`);
  },
  correctTransaction: (
    id: number,
    payload: {
      txDate?: string;
      amount?: number;
      additionalCharges?: number;
      description?: string;
      otherChargesDescription?: string;
      paymentMethod?: 'Cash' | 'Bank';
      referenceNumber?: string;
      remarks?: string;
      reason: string;
      expectedModifiedAt?: string;
    }
  ) =>
    request<{ transaction: LedgerTransaction }>(`/api/transactions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  softDeleteTransaction: (id: number, reason: string, expectedModifiedAt?: string) =>
    request<{ transaction: LedgerTransaction }>(`/api/transactions/${id}`, {
      method: 'DELETE',
      body: JSON.stringify({ reason, expectedModifiedAt }),
    }),

  // Dashboard, Financial Accounts & Reports
  getDashboard: (date?: string) =>
    request<{
      date: string;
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
    }>(`/api/dashboard${date ? `?date=${encodeURIComponent(date)}` : ''}`),

  getDailyBalanceHistory: () =>
    request<{
      days: DailyBalanceHistoryRow[];
      currentClosingBalance: number;
      currentCashBalance: number;
      currentBankBalance: number;
      combinedBalance: number;
    }>('/api/dashboard/daily-history'),

  getDailyBalanceDetail: (date: string) =>
    request<{
      date: string;
      dailyBalance: DailyBalanceSummary;
      transactions: LedgerTransaction[];
    }>(`/api/dashboard/daily-history/${encodeURIComponent(date)}`),

  getFinancialAccounts: () =>
    request<{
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
    }>('/api/financial-accounts'),

  getDailyReports: (date: string) =>
    request<{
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
    }>(`/api/reports/daily?date=${encodeURIComponent(date)}`),

  getClientOutstandingReport: (date: string) =>
    request<ClientOutstandingReport & { companyInfo: CompanyInfo }>(
      `/api/reports/client-outstanding?date=${encodeURIComponent(date)}`
    ),

  // Settings & Backup
  getSettings: (params?: { q?: string; entityType?: string }) => {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.entityType) sp.set('entityType', params.entityType);
    const qs = sp.toString();
    return request<{
      financialYearClosingDate: string;
      updatedBy: string;
      updatedAt: string;
      companyInfo: CompanyInfo;
      systemSettings: SystemSettings;
      auditLogs: AuditLogEntry[];
      backups: BackupFileInfo[];
    }>(`/api/settings${qs ? `?${qs}` : ''}`);
  },
  updateFinancialYear: (closingDate: string) =>
    request<{ financialYearClosingDate: string }>('/api/settings/financial-year', {
      method: 'PUT',
      body: JSON.stringify({ closingDate }),
    }),
  updateCompanyInfo: (payload: CompanyInfo) =>
    request<{ companyInfo: CompanyInfo }>('/api/settings/company', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  updateSystemSettings: (payload: Partial<SystemSettings>) =>
    request<{ systemSettings: SystemSettings }>('/api/settings/system', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  changeOwnPassword: (payload: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) =>
    request<{ message: string }>('/api/settings/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createBackup: () =>
    request<{ backup: BackupFileInfo; backups: BackupFileInfo[] }>('/api/settings/backups', {
      method: 'POST',
    }),
  downloadBackupBlob: async (filename: string): Promise<Blob> => {
    const res = await fetch(`/api/settings/backups/${encodeURIComponent(filename)}/download`, {
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(err.error || 'Failed to download backup.', res.status);
    }
    return res.blob();
  },
  restoreBackup: (filename: string) =>
    request<{ message: string; backups: BackupFileInfo[] }>(
      `/api/settings/backups/${encodeURIComponent(filename)}/restore`,
      { method: 'POST' }
    ),
  uploadRestoreBackup: (filename: string, base64Data: string) =>
    request<{ message: string; backups: BackupFileInfo[] }>('/api/settings/backups/upload-restore', {
      method: 'POST',
      body: JSON.stringify({ filename, base64Data }),
    }),
};

