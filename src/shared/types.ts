export type PermissionLevel = 'View' | 'Add' | 'No Access';

export type ModuleKey =
  | 'dashboard'
  | 'accounts'
  | 'clientProfiles'
  | 'addClient'
  | 'caseAccess'
  | 'addCase'
  | 'reports'
  | 'transactionLedger'
  | 'financialAccounts'
  | 'userManagement'
  | 'settings';

export type PermissionsMap = Record<ModuleKey, PermissionLevel>;

export const MODULE_DEFINITIONS: Array<{ key: ModuleKey; label: string; category: string }> = [
  { key: 'dashboard', label: 'Dashboard', category: 'Overview' },
  { key: 'accounts', label: 'Accounts (Income & Expense Entry)', category: 'Financial' },
  { key: 'clientProfiles', label: 'Client Profiles', category: 'Clients & Cases' },
  { key: 'addClient', label: 'Add Client', category: 'Clients & Cases' },
  { key: 'caseAccess', label: 'Case Access', category: 'Clients & Cases' },
  { key: 'addCase', label: 'Add Case', category: 'Clients & Cases' },
  { key: 'reports', label: 'Reports', category: 'Financial' },
  { key: 'transactionLedger', label: 'Transaction Ledger', category: 'Financial' },
  { key: 'financialAccounts', label: 'Financial Accounts', category: 'Financial' },
  { key: 'userManagement', label: 'User Management', category: 'Administration' },
  { key: 'settings', label: 'Settings', category: 'Administration' },
];

export type UserStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'DISABLED';
export type UserRole = 'ADMIN' | 'STAFF';

export interface UserProfile {
  id: number;
  fullName: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  permissions: PermissionsMap;
  createdAt: string;
  updatedAt: string;
}

export type FilerStatus = 'Filer' | 'Non-Filer';

export interface ClientProfile {
  clientId: string;
  clientName: string;
  contactNumber: string;
  address: string;
  remarks: string;
  hasExternalPassword?: boolean;
  externalPassword?: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface CaseValuationInput {
  ratePerMarla: number;
  totalLand: number;
  sellerStatus: FilerStatus;
  purchaserStatus: FilerStatus;
  registrationFee?: number;
  applicationFee?: number;
  verificationFee?: number;
  otherCharges?: number;
}

export interface CaseValuationResult {
  totalPropertyValue: number;
  sellerGainTax: number;
  purchaserAdvanceTax: number;
  stampDuty: number;
  registrationFee: number;
  applicationFee: number;
  verificationFee: number;
  otherCharges: number;
  grandTotal: number;
}

export type CaseStatus = 'OPEN' | 'COMPLETED';
export type PropertyChangeStatus = 'APPLIED' | 'PENDING_APPROVAL' | 'REJECTED';

export interface CasePropertyHistoryEntry {
  id: number;
  caseId: string;
  changeStatus: PropertyChangeStatus;
  oldMouza: string;
  newMouza: string;
  oldRatePerMarla: number;
  newRatePerMarla: number;
  oldTotalLand: number;
  newTotalLand: number;
  oldTotalPropertyValue: number;
  newTotalPropertyValue: number;
  oldSellerGainTax: number;
  newSellerGainTax: number;
  oldPurchaserAdvanceTax: number;
  newPurchaserAdvanceTax: number;
  oldStampDuty: number;
  newStampDuty: number;
  oldGrandTotal: number;
  newGrandTotal: number;
  financialImpactConfirmed: boolean;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

export interface CaseRecord {
  caseId: string;
  applicationId: string;
  clientId: string;
  clientName: string;
  referenceName: string;
  referenceMobile: string;
  sellerName: string;
  sellerCnic: string;
  sellerMobile: string;
  sellerRelation: string;
  sellerAddress: string;
  purchaserName: string;
  purchaserCnic: string;
  purchaserMobile: string;
  purchaserRelation: string;
  purchaserAddress: string;
  mouza: string;
  ratePerMarla: number;
  totalLand: number;
  totalPropertyValue: number;
  sellerStatus: FilerStatus;
  purchaserStatus: FilerStatus;
  sellerGainTax?: number;
  purchaserAdvanceTax?: number;
  stampDuty?: number;
  registrationFee?: number;
  applicationFee?: number;
  verificationFee?: number;
  otherCharges?: number;
  otherChargesDescription: string;
  originalGrandTotal?: number;
  budgetedOptionalFees?: number;
  sellerGainTaxPsid: string;
  purchaserAdvanceTaxPsid: string;
  stampDutyNumber: string;
  caseStatus: CaseStatus;
  completedBy: string;
  completedAt: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  financials?: CaseFinancialSummary | null;
}

export interface CaseFinancialSummary {
  originalGrandTotal: number;
  latestGrandTotal: number;
  originalClientPaid: number;
  originalClientBalance: number;
  additionalClientExpenses: number;
  additionalExpensePaid: number;
  additionalExpenseBalance: number;
  clientPaid: number;
  clientBalance: number;
  totalExpensesPaid: number;
  companyProfit: number;
  gainTaxPaid: number;
  advanceTaxPaid: number;
  stampDutyPaid: number;
  registrationFeePaid: number;
  applicationFeePaid: number;
  verificationFeePaid: number;
  otherChargesPaid: number;
  allMandatoryTaxesPaid: boolean;
  fullGrandTotalPaid: boolean;
}

export type IncomeEntryType =
  | 'Client Payment'
  | 'Walking Client Income'
  | 'Filer Fee Received'
  | 'Other Company Income'
  | 'CEO Funds Received'
  | 'Manager Funds Received';

export type ExpenseType =
  | 'Gain Tax'
  | 'Advance Tax'
  | 'Stamp Duty'
  | 'Registration Fee'
  | 'Application Fee'
  | 'Verification Fee'
  | 'Other Charges'
  | 'Filer Fee'
  | 'Office Expense'
  | 'CEO Repayment'
  | 'Manager Repayment'
  | 'Deposit to CEO'
  | 'Other Expense';

export type TransactionDirection = 'INCOME' | 'EXPENSE' | 'TRANSFER';
export type PaymentMethod = 'Cash' | 'Bank' | 'Direct';
export type FundingSource = 'Office Account' | 'CEO Account' | 'Manager Account';
export type TransactionStatus = 'ACTIVE' | 'CORRECTED' | 'DELETED';
export type PaymentPurpose = 'ORIGINAL_GRAND_TOTAL' | 'ADDITIONAL_EXPENSE';

export interface LedgerTransaction {
  id: number;
  txDate: string;
  direction: TransactionDirection;
  entryType: string;
  clientId: string | null;
  clientName: string | null;
  walkinName: string | null;
  caseId: string | null;
  applicationId: string | null;
  description: string;
  otherChargesDescription: string | null;
  amount: number;
  paidBy: FundingSource | 'Client Account' | null;
  clientAccountPortion: number;
  companyAccountPortion: number;
  companyAccountType: 'Office Account' | 'CEO Account' | 'Manager Account' | null;
  paymentMethod: PaymentMethod;
  accountAffected: string;
  receivableCreated: number;
  receivableRecovered: number;
  referenceNumber: string | null;
  remarks: string | null;
  paymentPurpose?: PaymentPurpose | null;
  additionalCharges?: number;
  status: TransactionStatus;
  correctionDetails: string | null;
  parentTxId: number | null;
  createdBy: string;
  createdAt: string;
  modifiedBy: string | null;
  modifiedAt: string | null;
}

export interface DailyBalanceSummary {
  date: string;
  previousDayClosing: number;
  openingBalance: number;
  totalReceipts: number;
  totalPayments: number;
  closingBalance: number;
  ceoFundingCash: number;
  ceoFundingBank: number;
  ceoFundingTotal: number;
  cashOpening: number;
  cashReceipts: number;
  cashPayments: number;
  cashTransfersIn: number;
  cashTransfersOut: number;
  cashClosing: number;
  bankOpening: number;
  bankReceipts: number;
  bankPayments: number;
  bankTransfersIn: number;
  bankTransfersOut: number;
  bankClosing: number;
}

export interface DailyBalanceHistoryRow {
  date: string;
  openingBalance: number;
  closingBalance: number;
  totalReceipts: number;
  totalExpenses: number;
  ceoFundingTotal: number;
  cashOpening: number;
  cashClosing: number;
  bankOpening: number;
  bankClosing: number;
  transactionCount: number;
}

export interface ClientOutstandingCaseRow {
  caseId: string;
  applicationId: string;
  clientId: string;
  clientName: string;
  mouza: string;
  caseStatus: CaseStatus;
  createdAt: string;
  completedAt: string;
  caseTotalAmount: number;
  clientTotalPaid: number;
  clientRemainingBalance: number;
  totalTaxesFees: number;
  taxesFeesPaid: number;
  taxesFeesRemaining: number;
}

export interface ClientOutstandingClientGroup {
  clientId: string;
  clientName: string;
  contactNumber: string;
  cases: ClientOutstandingCaseRow[];
  combinedTotals: {
    caseCount: number;
    caseTotalAmount: number;
    clientTotalPaid: number;
    clientRemainingBalance: number;
    totalTaxesFees: number;
    taxesFeesPaid: number;
    taxesFeesRemaining: number;
  };
}

export interface ClientOutstandingReport {
  date: string;
  clients: ClientOutstandingClientGroup[];
  overallTotals: {
    clientCount: number;
    caseCount: number;
    caseTotalAmount: number;
    clientTotalPaid: number;
    clientRemainingBalance: number;
    totalTaxesFees: number;
    taxesFeesPaid: number;
    taxesFeesRemaining: number;
  };
}

export interface AccountBalances {
  officeCash: number;
  officeBank: number;
  ceoPayable: number;
  managerPayable: number;
  totalClientOutstanding: number;
  aggregateCaseProfit: number;
  aggregateCompanyProfit: number;
}

export interface AuditLogEntry {
  id: number;
  entityType: string;
  entityId: string;
  action: string;
  oldValues: string | null;
  newValues: string | null;
  performedBy: string;
  performedAt: string;
}

export interface CompanyInfo {
  companyName: string;
  registrationNumber: string;
  address: string;
  phone: string;
  email: string;
}

export interface SystemSettings {
  currencyLabel: string;
  inactivityTimeoutMinutes: number;
  singleSessionPerUser: boolean;
  dailyAutoBackup: boolean;
}

export interface BackupFileInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  type: 'DAILY' | 'MANUAL' | 'PRE_RESTORE';
}

