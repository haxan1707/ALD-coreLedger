import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeftRight, CheckCircle2, ShieldAlert, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { clearDraft, loadDraft, saveDraft } from '../lib/draftStorage.ts';
import {
  formatCurrency,
  getCaseChargePayableInfo,
  validateCaseChargePayment,
  validateOfficeAccountBalance,
} from '../shared/financialEngine.ts';
import type {
  AccountBalances,
  CaseRecord,
  ClientProfile,
  ExpenseType,
  FundingSource,
  IncomeEntryType,
  LedgerTransaction,
  PaymentPurpose,
} from '../shared/types.ts';
import { SearchableSelect, type SearchableSelectOption } from './SearchableSelect.tsx';

interface AccountsViewProps {
  username: string;
  isAdmin: boolean;
  canAdd: boolean;
  canTransfer?: boolean;
  onTransactionRecorded?: () => void;
}

interface AccountsDraft {
  activeForm: 'income' | 'expense' | 'depositToCeo';
  incDate: string;
  incType: IncomeEntryType;
  incClientId: string;
  incCaseId: string;
  incPaymentPurpose: PaymentPurpose;
  incWalkinName: string;
  incDesc: string;
  incAmount: string;
  incMethod: 'Cash' | 'Bank';
  incRef: string;
  incRemarks: string;
  expDate: string;
  expType: ExpenseType;
  expScope: 'REGISTERED' | 'WALKIN';
  expPaymentPurpose: PaymentPurpose;
  expClientId: string;
  expCaseId: string;
  expWalkinName: string;
  expDesc: string;
  expOtherDesc: string;
  expAmount: string;
  expAdditionalCharges: string;
  expPaidBy: FundingSource;
  expMethod: 'Cash' | 'Bank';
  expRef: string;
  expRemarks: string;
}

function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

const INCOME_TYPES: IncomeEntryType[] = [
  'Client Payment',
  'Walking Client Income',
  'Filer Fee Received',
  'Other Company Income',
  'CEO Funds Received',
  'Manager Funds Received',
];

const CLIENT_EXPENSE_TYPES: ExpenseType[] = [
  'Gain Tax',
  'Advance Tax',
  'Stamp Duty',
  'Registration Fee',
  'Application Fee',
  'Verification Fee',
  'Other Charges',
];

const ADDITIONAL_FEE_EXPENSE_TYPES: ExpenseType[] = [
  'Registration Fee',
  'Application Fee',
  'Verification Fee',
  'Other Charges',
];

const COMPANY_EXPENSE_TYPES: ExpenseType[] = [
  'Filer Fee',
  'Office Expense',
  'CEO Repayment',
  'Manager Repayment',
  'Other Expense',
];

function sanitizeFundingSource(val: unknown): FundingSource {
  if (val === 'Office Account' || val === 'CEO Account' || val === 'Manager Account') {
    return val;
  }
  return 'Office Account';
}

export const AccountsView: React.FC<AccountsViewProps> = ({
  username,
  isAdmin,
  canAdd,
  canTransfer = false,
  onTransactionRecorded,
}) => {
  const savedDraft = loadDraft<AccountsDraft>(username, 'accountsEntry');
  const [activeForm, setActiveForm] = useState<'income' | 'expense' | 'depositToCeo'>(
    savedDraft?.activeForm === 'expense' || savedDraft?.activeForm === 'depositToCeo'
      ? savedDraft.activeForm
      : 'income'
  );
  const [clients, setClients] = useState<Array<ClientProfile & { caseCount: number }>>([]);
  const [allCases, setAllCases] = useState<CaseRecord[]>([]);
  const [balances, setBalances] = useState<AccountBalances | null>(null);
  const [depositHistory, setDepositHistory] = useState<LedgerTransaction[]>([]);
  const [liveExpCase, setLiveExpCase] = useState<CaseRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Income form state
  const [incDate, setIncDate] = useState(savedDraft?.incDate || todayISO());
  const [incType, setIncType] = useState<IncomeEntryType>(savedDraft?.incType || 'Client Payment');
  const [incClientId, setIncClientId] = useState(savedDraft?.incClientId || '');
  const [incCaseId, setIncCaseId] = useState(savedDraft?.incCaseId || '');
  const [incPaymentPurpose, setIncPaymentPurpose] = useState<PaymentPurpose>(
    savedDraft?.incPaymentPurpose || 'ORIGINAL_GRAND_TOTAL'
  );
  const [incWalkinName, setIncWalkinName] = useState(savedDraft?.incWalkinName || '');
  const [incDesc, setIncDesc] = useState(savedDraft?.incDesc || '');
  const [incAmount, setIncAmount] = useState(savedDraft?.incAmount || '');
  const [incMethod, setIncMethod] = useState<'Cash' | 'Bank'>(savedDraft?.incMethod || 'Cash');
  const [incRef, setIncRef] = useState(savedDraft?.incRef || '');
  const [incRemarks, setIncRemarks] = useState(savedDraft?.incRemarks || '');

  // Expense form state
  const [expDate, setExpDate] = useState(savedDraft?.expDate || todayISO());
  const [expType, setExpType] = useState<ExpenseType>(savedDraft?.expType || 'Gain Tax');
  const [expScope, setExpScope] = useState<'REGISTERED' | 'WALKIN'>(
    savedDraft?.expScope || 'REGISTERED'
  );
  const [expPaymentPurpose, setExpPaymentPurpose] = useState<PaymentPurpose>(
    savedDraft?.expPaymentPurpose || 'ADDITIONAL_EXPENSE'
  );
  const [expClientId, setExpClientId] = useState(savedDraft?.expClientId || '');
  const [expCaseId, setExpCaseId] = useState(savedDraft?.expCaseId || '');
  const [expWalkinName, setExpWalkinName] = useState(savedDraft?.expWalkinName || '');
  const [expDesc, setExpDesc] = useState(savedDraft?.expDesc || '');
  const [expOtherDesc, setExpOtherDesc] = useState(savedDraft?.expOtherDesc || '');
  const [expAmount, setExpAmount] = useState(savedDraft?.expAmount || '');
  const [expAdditionalCharges, setExpAdditionalCharges] = useState(
    savedDraft?.expAdditionalCharges || ''
  );
  const [expPaidBy, setExpPaidBy] = useState<FundingSource>(
    sanitizeFundingSource(savedDraft?.expPaidBy)
  );
  const [expMethod, setExpMethod] = useState<'Cash' | 'Bank'>(savedDraft?.expMethod || 'Cash');
  const [expRef, setExpRef] = useState(savedDraft?.expRef || '');
  const [expRemarks, setExpRemarks] = useState(savedDraft?.expRemarks || '');
  const [authorizedAdjustment, setAuthorizedAdjustment] = useState(false);
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const lastAutoFillKeyRef = useRef<string>('');

  // Deposit to CEO (Bank or Cash) form state
  const [ceoDepDate, setCeoDepDate] = useState(todayISO());
  const [ceoDepMethod, setCeoDepMethod] = useState<'Bank' | 'Cash'>('Bank');
  const [ceoDepAmount, setCeoDepAmount] = useState('');
  const [ceoDepDesc, setCeoDepDesc] = useState('Deposit to CEO');
  const [ceoDepRef, setCeoDepRef] = useState('');
  const [ceoDepRemarks, setCeoDepRemarks] = useState('');

  // Cash <-> Bank transfer modal directly inside Daily Accounts
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferDate, setTransferDate] = useState(todayISO());
  const [transferType, setTransferType] = useState<'Cash to Bank' | 'Bank to Cash'>('Cash to Bank');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferRef, setTransferRef] = useState('');
  const [transferRemarks, setTransferRemarks] = useState('');
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferring, setTransferring] = useState(false);

  useEffect(() => {
    const hasDraftContent = Boolean(
      incDesc ||
        incAmount ||
        incWalkinName ||
        incRef ||
        incRemarks ||
        expDesc ||
        expOtherDesc ||
        expWalkinName ||
        expAmount ||
        expAdditionalCharges ||
        expRef ||
        expRemarks
    );
    if (hasDraftContent) {
      saveDraft<AccountsDraft>(username, 'accountsEntry', {
        activeForm,
        incDate,
        incType,
        incClientId,
        incCaseId,
        incPaymentPurpose,
        incWalkinName,
        incDesc,
        incAmount,
        incMethod,
        incRef,
        incRemarks,
        expDate,
        expType,
        expScope,
        expPaymentPurpose,
        expClientId,
        expCaseId,
        expWalkinName,
        expDesc,
        expOtherDesc,
        expAmount,
        expAdditionalCharges,
        expPaidBy,
        expMethod,
        expRef,
        expRemarks,
      });
    } else {
      clearDraft(username, 'accountsEntry');
    }
  }, [
    username,
    activeForm,
    incDate,
    incType,
    incClientId,
    incCaseId,
    incPaymentPurpose,
    incWalkinName,
    incDesc,
    incAmount,
    incMethod,
    incRef,
    incRemarks,
    expDate,
    expType,
    expScope,
    expPaymentPurpose,
    expClientId,
    expCaseId,
    expWalkinName,
    expDesc,
    expOtherDesc,
    expAmount,
    expAdditionalCharges,
    expPaidBy,
    expMethod,
    expRef,
    expRemarks,
  ]);

  const reloadData = async () => {
    try {
      const [clRes, csRes, balRes, depRes] = await Promise.all([
        api.listClients(),
        api.listCases(),
        api.getAccountBalances(),
        api.listDepositsToCeo().catch(() => ({ transactions: [] as LedgerTransaction[] })),
      ]);
      setClients(clRes.clients);
      setAllCases(csRes.cases);
      setBalances(balRes.balances);
      setDepositHistory(depRes.transactions);
    } catch {
      // handled gracefully
    }
  };

  useEffect(() => {
    reloadData();
  }, []);

  const clientSearchOptions: SearchableSelectOption[] = useMemo(
    () =>
      clients.map((cl) => ({
        value: cl.clientId,
        label: `${cl.clientId} — ${cl.clientName}`,
        subLabel: `${cl.contactNumber} · ${cl.caseCount} case(s)`,
        searchText: `${cl.clientId} ${cl.clientName} ${cl.contactNumber}`,
      })),
    [clients]
  );

  const incClientName = useMemo(
    () => clients.find((c) => c.clientId === incClientId)?.clientName || '',
    [clients, incClientId]
  );

  const incClientCases = useMemo(
    () => allCases.filter((c) => c.clientId === incClientId),
    [allCases, incClientId]
  );

  const incCaseOptions: SearchableSelectOption[] = useMemo(
    () =>
      incClientCases.map((cs) => ({
        value: cs.caseId,
        label: `${cs.caseId} (App: ${cs.applicationId})${
          cs.caseStatus === 'COMPLETED' ? ' [Completed]' : ''
        }`,
        subLabel: `${cs.mouza} · Seller: ${cs.sellerName}`,
        searchText: `${cs.caseId} ${cs.applicationId} ${cs.mouza}`,
      })),
    [incClientCases]
  );

  const incSelectedCase = useMemo(
    () => incClientCases.find((c) => c.caseId === incCaseId) || null,
    [incClientCases, incCaseId]
  );

  // Sync Client Payment purpose intelligently when selected case changes
  useEffect(() => {
    if (incType !== 'Client Payment' || !incSelectedCase) return;
    const origDue = incSelectedCase.financials?.originalClientBalance || 0;
    const addDue = incSelectedCase.financials?.additionalExpenseBalance || 0;
    if (incSelectedCase.caseStatus === 'COMPLETED') {
      setIncPaymentPurpose('ADDITIONAL_EXPENSE');
    } else if (origDue <= 0 && addDue > 0) {
      setIncPaymentPurpose('ADDITIONAL_EXPENSE');
    } else {
      setIncPaymentPurpose('ORIGINAL_GRAND_TOTAL');
    }
  }, [incType, incSelectedCase?.caseId, incSelectedCase?.caseStatus]);

  const isStampDuty = expType === 'Stamp Duty';
  const isFilerFee = expType === 'Filer Fee';
  const hasScopeToggle = isStampDuty || isFilerFee;
  const isAdditionalFeeType = ADDITIONAL_FEE_EXPENSE_TYPES.includes(expType);
  const isRegisteredStampDuty = isStampDuty && expScope === 'REGISTERED';
  const isRegisteredFilerFee = isFilerFee && expScope === 'REGISTERED';
  const isCaseChargePayable =
    expType === 'Gain Tax' ||
    expType === 'Advance Tax' ||
    isAdditionalFeeType ||
    isRegisteredStampDuty;
  const showRegisteredClientFields = isCaseChargePayable || isRegisteredFilerFee;

  const expClientName = useMemo(
    () => clients.find((c) => c.clientId === expClientId)?.clientName || '',
    [clients, expClientId]
  );

  const expClientCases = useMemo(
    () => allCases.filter((c) => c.clientId === expClientId),
    [allCases, expClientId]
  );

  const expCaseOptions: SearchableSelectOption[] = useMemo(
    () =>
      expClientCases.map((cs) => ({
        value: cs.caseId,
        label: `${cs.caseId} (App: ${cs.applicationId})${
          cs.caseStatus === 'COMPLETED' ? ' [Completed]' : ''
        }`,
        subLabel: `${cs.mouza} · Seller: ${cs.sellerName}`,
        searchText: `${cs.caseId} ${cs.applicationId} ${cs.mouza}`,
      })),
    [expClientCases]
  );

  const expSelectedCase = useMemo(() => {
    if (!expCaseId) return null;
    if (liveExpCase && liveExpCase.caseId === expCaseId) return liveExpCase;
    return expClientCases.find((c) => c.caseId === expCaseId) || null;
  }, [expClientCases, expCaseId, liveExpCase]);

  const isBlockedByCompletedCase = Boolean(
    showRegisteredClientFields &&
      expSelectedCase?.caseStatus === 'COMPLETED' &&
      !isAdditionalFeeType
  );

  // Sync Additional Fee Expense purpose when case or expense type changes
  useEffect(() => {
    if (!isAdditionalFeeType || !expSelectedCase) return;
    if (expSelectedCase.caseStatus === 'COMPLETED') {
      setExpPaymentPurpose('ADDITIONAL_EXPENSE');
    } else {
      const budgetedOpt = expSelectedCase.budgetedOptionalFees ?? 0;
      setExpPaymentPurpose(budgetedOpt <= 0 ? 'ADDITIONAL_EXPENSE' : 'ORIGINAL_GRAND_TOTAL');
    }
  }, [isAdditionalFeeType, expType, expSelectedCase?.caseId, expSelectedCase?.caseStatus, expSelectedCase?.budgetedOptionalFees]);

  // Retrieve fresh financial record whenever Case ID changes for the Expense Form
  useEffect(() => {
    if (!showRegisteredClientFields || !expCaseId) {
      setLiveExpCase(null);
      return;
    }
    let active = true;
    api
      .getCase(expCaseId)
      .then((res) => {
        if (active) setLiveExpCase(res.case);
      })
      .catch(() => {
        // Fallback to cached case list
      });
    return () => {
      active = false;
    };
  }, [showRegisteredClientFields, expCaseId]);

  const payableInfo = useMemo(() => {
    if (!isCaseChargePayable || !expSelectedCase) return null;
    return getCaseChargePayableInfo(expSelectedCase, expType);
  }, [isCaseChargePayable, expSelectedCase, expType]);

  // Auto-retrieve and populate remaining unpaid balance when Client / Case / Expense Type or paid balance updates
  useEffect(() => {
    if (!isCaseChargePayable || !expSelectedCase || !payableInfo) {
      lastAutoFillKeyRef.current = '';
      if (isCaseChargePayable && !expCaseId) {
        setExpAmount('');
        setAuthorizedAdjustment(false);
        setAdjustmentReason('');
      }
      return;
    }

    const autoKey = `${expSelectedCase.caseId}|${expType}|${expScope}|${payableInfo.alreadyPaid}|${payableInfo.recordedAmount}`;
    if (lastAutoFillKeyRef.current === autoKey) return;

    lastAutoFillKeyRef.current = autoKey;
    setAuthorizedAdjustment(false);
    setAdjustmentReason('');

    if (payableInfo.isMandatoryTax || payableInfo.hasRecordedBudget) {
      if (payableInfo.remainingBalance > 0) {
        setExpAmount(String(payableInfo.remainingBalance));
      } else {
        setExpAmount('');
      }
    } else {
      setExpAmount('');
    }
  }, [isCaseChargePayable, expSelectedCase, expCaseId, expType, expScope, payableInfo]);

  useEffect(() => {
    if (expType === 'Other Charges' && expSelectedCase?.otherChargesDescription) {
      setExpOtherDesc((prev) => prev || expSelectedCase.otherChargesDescription);
    }
  }, [expType, expSelectedCase]);

  const taxReferenceInfo = useMemo(() => {
    if (!showRegisteredClientFields || !expSelectedCase) return null;
    if (expType === 'Gain Tax') {
      return {
        label: 'Seller Gain Tax: PSID',
        value: expSelectedCase.sellerGainTaxPsid || 'Not entered',
        entered: Boolean(expSelectedCase.sellerGainTaxPsid),
      };
    }
    if (expType === 'Advance Tax') {
      return {
        label: 'Purchaser Advance Tax: PSID',
        value: expSelectedCase.purchaserAdvanceTaxPsid || 'Not entered',
        entered: Boolean(expSelectedCase.purchaserAdvanceTaxPsid),
      };
    }
    if (isRegisteredStampDuty) {
      return {
        label: 'Stamp Duty: Stamp Number',
        value: expSelectedCase.stampDutyNumber || 'Not entered',
        entered: Boolean(expSelectedCase.stampDutyNumber),
      };
    }
    return null;
  }, [showRegisteredClientFields, expSelectedCase, expType, isRegisteredStampDuty]);

  const chargeValidation = useMemo(() => {
    if (!payableInfo) return null;
    const amt = Number(expAmount) || 0;
    if (payableInfo.isMandatoryTax && payableInfo.isFullyPaid && !authorizedAdjustment) {
      return validateCaseChargePayment({
        payableInfo,
        amount: amt,
        isAdmin,
        authorizedAdjustment: false,
      });
    }
    if (!expAmount && !authorizedAdjustment) return null;
    return validateCaseChargePayment({
      payableInfo,
      amount: amt,
      isAdmin,
      authorizedAdjustment,
      adjustmentReason,
    });
  }, [payableInfo, expAmount, isAdmin, authorizedAdjustment, adjustmentReason]);

  const parsedAdditionalCharges = useMemo(() => {
    if (!isStampDuty) return 0;
    const n = Number(expAdditionalCharges);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [isStampDuty, expAdditionalCharges]);

  const totalExpensePayment = useMemo(() => {
    const baseAmt = Number(expAmount) || 0;
    return isStampDuty ? Math.round((baseAmt + parsedAdditionalCharges) * 100) / 100 : baseAmt;
  }, [isStampDuty, expAmount, parsedAdditionalCharges]);

  const balanceValidation = useMemo(() => {
    if (!balances || expPaidBy !== 'Office Account') return null;
    if (totalExpensePayment <= 0) return null;
    return validateOfficeAccountBalance({
      paidBy: 'Office Account',
      paymentMethod: expMethod,
      amount: totalExpensePayment,
      availableCash: balances.officeCash,
      availableBank: balances.officeBank,
    });
  }, [balances, expPaidBy, expMethod, totalExpensePayment]);

  const ceoDepBalanceValidation = useMemo(() => {
    if (!balances) return null;
    const amt = Number(ceoDepAmount) || 0;
    if (amt <= 0) return null;
    return validateOfficeAccountBalance({
      paidBy: 'Office Account',
      paymentMethod: ceoDepMethod,
      amount: amt,
      availableCash: balances.officeCash,
      availableBank: balances.officeBank,
    });
  }, [balances, ceoDepMethod, ceoDepAmount]);

  const handleSubmitIncome = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (incType === 'Client Payment' && (!incClientId || !incCaseId)) {
      setError('Client ID and Case ID are required for Client Payment.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.recordIncome({
        txDate: incDate,
        entryType: incType,
        clientId: incType === 'Client Payment' ? incClientId || undefined : undefined,
        caseId: incType === 'Client Payment' ? incCaseId || undefined : undefined,
        paymentPurpose: incType === 'Client Payment' ? incPaymentPurpose : undefined,
        walkinName:
          incType === 'Walking Client Income' || incType === 'Filer Fee Received'
            ? incWalkinName.trim() || undefined
            : undefined,
        description: incDesc,
        amount: Number(incAmount),
        paymentMethod: incMethod,
        referenceNumber: incRef || undefined,
        remarks: incRemarks || undefined,
      });
      setSuccess(
        `Income entry #${res.transaction.id} recorded (${res.transaction.entryType}: PKR ${formatCurrency(
          res.transaction.amount
        )}).`
      );
      setIncWalkinName('');
      setIncDesc('');
      setIncAmount('');
      setIncRef('');
      setIncRemarks('');
      await reloadData();
      onTransactionRecorded?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record income.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (showRegisteredClientFields && (!expClientId || !expCaseId)) {
      setError(`Client ID and Case ID are required for ${expType}.`);
      return;
    }
    if (isStampDuty) {
      const rawAdd = Number(expAdditionalCharges || 0);
      if (!Number.isFinite(rawAdd) || rawAdd < 0) {
        setError('Additional Charges cannot be negative.');
        return;
      }
      if ((Number(expAmount) || 0) <= 0) {
        setError('Stamp Duty Amount must be greater than zero.');
        return;
      }
    }
    if (chargeValidation && !chargeValidation.ok) {
      setError(chargeValidation.error);
      return;
    }
    if (balanceValidation && !balanceValidation.ok) {
      setError(balanceValidation.error);
      return;
    }
    if (isFilerFee && expScope === 'WALKIN' && !expWalkinName.trim()) {
      setError('Person Name / Short Identification is required for Walk-in Filer Fee expense.');
      return;
    }

    setSubmitting(true);
    try {
      const methodToSend: 'Cash' | 'Bank' | 'Direct' =
        expPaidBy === 'CEO Account' || expPaidBy === 'Manager Account' ? 'Direct' : expMethod;
      const res = await api.recordExpense({
        txDate: expDate,
        entryType: expType,
        expenseScope: hasScopeToggle ? expScope : undefined,
        paymentPurpose: isAdditionalFeeType ? expPaymentPurpose : undefined,
        clientId: showRegisteredClientFields ? expClientId : undefined,
        caseId: showRegisteredClientFields ? expCaseId : undefined,
        walkinName:
          !showRegisteredClientFields && expWalkinName.trim()
            ? expWalkinName.trim()
            : undefined,
        description: expDesc,
        otherChargesDescription: expType === 'Other Charges' ? expOtherDesc : undefined,
        amount: isStampDuty ? totalExpensePayment : Number(expAmount),
        additionalCharges: isStampDuty ? parsedAdditionalCharges : undefined,
        paidBy: expPaidBy,
        paymentMethod: methodToSend,
        referenceNumber: expRef || undefined,
        remarks: expRemarks || undefined,
        authorizedAdjustment: authorizedAdjustment || undefined,
        adjustmentReason: authorizedAdjustment ? adjustmentReason.trim() : undefined,
      });
      setSuccess(
        `Expense entry #${res.transaction.id} recorded (${res.transaction.entryType}: PKR ${formatCurrency(
          res.transaction.amount
        )} · ${res.transaction.accountAffected}).`
      );
      setExpWalkinName('');
      setExpDesc('');
      setExpOtherDesc('');
      setExpAdditionalCharges('');
      setExpRef('');
      setExpRemarks('');
      setAuthorizedAdjustment(false);
      setAdjustmentReason('');
      if (res.updatedCase) {
        setLiveExpCase(res.updatedCase);
      } else {
        setExpAmount('');
      }
      await reloadData();
      onTransactionRecorded?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record expense.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitDepositToCeo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const amt = Number(ceoDepAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Deposit to CEO amount must be greater than zero.');
      return;
    }
    if (!ceoDepDesc.trim()) {
      setError('Description is required for Deposit to CEO.');
      return;
    }
    if (ceoDepBalanceValidation && !ceoDepBalanceValidation.ok) {
      setError(ceoDepBalanceValidation.error);
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.recordDepositToCeo({
        txDate: ceoDepDate,
        paymentMethod: ceoDepMethod,
        amount: amt,
        description: ceoDepDesc.trim(),
        referenceNumber: ceoDepRef.trim() || undefined,
        remarks: ceoDepRemarks.trim() || undefined,
      });
      setSuccess(
        `Deposit to CEO #${res.transaction.id} recorded (${ceoDepMethod}: PKR ${formatCurrency(
          res.transaction.amount
        )}). Deducted from Office ${ceoDepMethod} and included in Today's Expenses; CEO Payable unchanged.`
      );
      setCeoDepAmount('');
      setCeoDepDesc('Deposit to CEO');
      setCeoDepRef('');
      setCeoDepRemarks('');
      await reloadData();
      onTransactionRecorded?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record Deposit to CEO.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setTransferError(null);
    setTransferring(true);
    try {
      const res = await api.recordTransfer({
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
      setSuccess(
        `Internal transfer #${res.transaction.id} recorded (${transferType}: PKR ${formatCurrency(
          res.transaction.amount
        )}).`
      );
      await reloadData();
      onTransactionRecorded?.();
    } catch (err) {
      setTransferError(err instanceof Error ? err.message : 'Internal transfer failed.');
    } finally {
      setTransferring(false);
    }
  };

  if (!canAdd) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
        Your account has View-only permission for Accounts. Transaction entry forms require Add
        permission. Use Transaction Ledger to inspect recorded entries.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Daily Accounts — Financial Entries</h2>
          <p className="text-sm text-slate-500">
            Record receipts, client payments, filer fees, taxes, and office expenses
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {canTransfer && (
            <button
              type="button"
              onClick={() => {
                setTransferError(null);
                setShowTransferModal(true);
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs font-medium text-blue-800 hover:bg-blue-100 whitespace-nowrap transition-colors"
            >
              <ArrowLeftRight className="w-4 h-4" />
              <span>Cash ↔ Bank Transfer</span>
            </button>
          )}

          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setActiveForm('income');
                setError(null);
                setSuccess(null);
              }}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeForm === 'income'
                  ? 'bg-white text-blue-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Income Entry Form
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveForm('expense');
                setError(null);
                setSuccess(null);
              }}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeForm === 'expense'
                  ? 'bg-white text-violet-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Expense &amp; Payment Form
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveForm('depositToCeo');
                setError(null);
                setSuccess(null);
              }}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeForm === 'depositToCeo'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Deposit to CEO (Bank or Cash)
            </button>
          </div>
        </div>
      </div>

      {/* Live Office Cash & Bank Availability Strip */}
      {balances && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">Available Office Cash</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
              PKR {formatCurrency(balances.officeCash)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">Available Office Bank</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
              PKR {formatCurrency(balances.officeBank)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">CEO Payable</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
              PKR {formatCurrency(balances.ceoPayable)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">Manager Payable</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
              PKR {formatCurrency(balances.managerPayable)}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-800 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {activeForm === 'income' ? (
        <form
          onSubmit={handleSubmitIncome}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-base font-semibold text-slate-900">Income Entry Form</h3>
            <p className="text-xs text-slate-500">
              Client payments deposit into Office Cash or Office Bank and update Client Paid. CEO
              and Manager Funds Received increase payable liabilities, not company income.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="inc-date" className="block text-sm font-medium text-slate-700 mb-1.5">
                Date
              </label>
              <input
                id="inc-date"
                type="date"
                required
                value={incDate}
                onChange={(e) => setIncDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="inc-type" className="block text-sm font-medium text-slate-700 mb-1.5">
                Entry Type
              </label>
              <select
                id="inc-type"
                value={incType}
                onChange={(e) => {
                  const val = e.target.value as IncomeEntryType;
                  setIncType(val);
                  if (val !== 'Client Payment') {
                    setIncClientId('');
                    setIncCaseId('');
                  }
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                {INCOME_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="inc-method" className="block text-sm font-medium text-slate-700 mb-1.5">
                Received In
              </label>
              <select
                id="inc-method"
                value={incMethod}
                onChange={(e) => setIncMethod(e.target.value as 'Cash' | 'Bank')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                <option value="Cash">Cash</option>
                <option value="Bank">Bank</option>
              </select>
            </div>
          </div>

          {incType === 'CEO Funds Received' && (
            <div role="status" className="rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-950">
              <strong>CEO Payable Notice:</strong> CEO Funds Received increases Office{' '}
              {incMethod} Balance and <strong>CEO Payable Balance</strong>. It is{' '}
              <strong>excluded</strong> from Today&apos;s Income and Daily Closing in the Daily
              Financial Receipt.
            </div>
          )}

          {incType === 'Client Payment' && (
            <div className="space-y-4 border-t border-slate-100 pt-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="inc-client" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Client ID (Mandatory)
                  </label>
                  <SearchableSelect
                    id="inc-client"
                    value={incClientId}
                    options={clientSearchOptions}
                    placeholder="Select Client CNIC..."
                    searchPlaceholder="Search by Client ID / CNIC or Name..."
                    emptyText="No clients registered."
                    noResultsText="No matching client found."
                    onChange={(nextVal) => {
                      setIncClientId(nextVal);
                      setIncCaseId('');
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="inc-client-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Client Name (Auto-filled)
                  </label>
                  <input
                    id="inc-client-name"
                    type="text"
                    readOnly
                    value={incClientName}
                    placeholder="Auto-filled"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-700"
                  />
                </div>

                <div>
                  <label htmlFor="inc-case" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Case ID (Selected Client&apos;s Cases Only)
                  </label>
                  <SearchableSelect
                    id="inc-case"
                    value={incCaseId}
                    options={incCaseOptions}
                    disabled={!incClientId}
                    placeholder={incClientId ? 'Select Case ID...' : 'Select Client ID first'}
                    searchPlaceholder="Search by Case ID or Application ID..."
                    emptyText="No cases registered for this client."
                    noResultsText="No matching case found."
                    onChange={(nextVal) => setIncCaseId(nextVal)}
                  />
                </div>
              </div>

              {incSelectedCase && incSelectedCase.caseStatus === 'COMPLETED' && (
                (incSelectedCase.financials?.additionalExpenseBalance || 0) > 0 ? (
                  <div role="status" className="rounded-lg bg-blue-50 border border-blue-200 px-3.5 py-2.5 text-xs text-blue-900">
                    Case {incSelectedCase.caseId} is marked <strong>Completed</strong>. Original case
                    payments are locked, while Client Payment against unpaid{' '}
                    <strong>Additional Client Expenses</strong> (Due: PKR{' '}
                    {formatCurrency(incSelectedCase.financials?.additionalExpenseBalance || 0)})
                    remains permitted.
                  </div>
                ) : (
                  <div role="alert" className="rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
                    Case {incSelectedCase.caseId} is marked <strong>Completed</strong> and has no
                    unpaid Additional Client Expenses remaining.
                  </div>
                )
              )}

              {incSelectedCase && (
                <div className="space-y-3">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <div className="text-slate-500">Original Grand Total</div>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5">
                        PKR {formatCurrency(incSelectedCase.financials?.originalGrandTotal || 0)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        Orig Due: PKR {formatCurrency(incSelectedCase.financials?.originalClientBalance || 0)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Add&apos;l Client Expenses</div>
                      <div className="font-mono font-semibold text-violet-700 mt-0.5">
                        PKR {formatCurrency(incSelectedCase.financials?.additionalClientExpenses || 0)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        Add&apos;l Due: PKR {formatCurrency(incSelectedCase.financials?.additionalExpenseBalance || 0)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Total Client Paid</div>
                      <div className="font-mono font-semibold text-emerald-700 mt-0.5">
                        PKR {formatCurrency(incSelectedCase.financials?.clientPaid || 0)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Total Client Balance</div>
                      <div className="font-mono font-semibold text-amber-700 mt-0.5">
                        PKR {formatCurrency(incSelectedCase.financials?.clientBalance || 0)}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="inc-payment-purpose"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Payment Applied To
                    </label>
                    <select
                      id="inc-payment-purpose"
                      value={incPaymentPurpose}
                      onChange={(e) => setIncPaymentPurpose(e.target.value as PaymentPurpose)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    >
                      <option
                        value="ORIGINAL_GRAND_TOTAL"
                        disabled={incSelectedCase.caseStatus === 'COMPLETED'}
                      >
                        Original Case Grand Total (Due: PKR{' '}
                        {formatCurrency(incSelectedCase.financials?.originalClientBalance || 0)}
                        {incSelectedCase.caseStatus === 'COMPLETED' ? ' — Locked on Completed' : ''})
                      </option>
                      <option value="ADDITIONAL_EXPENSE">
                        Additional Client Expenses (Due: PKR{' '}
                        {formatCurrency(incSelectedCase.financials?.additionalExpenseBalance || 0)})
                      </option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          {(incType === 'Walking Client Income' || incType === 'Filer Fee Received') && (
            <div className="border-t border-slate-100 pt-4">
              <label htmlFor="inc-walkin-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                Person Name / Short Identification (Optional)
              </label>
              <input
                id="inc-walkin-name"
                type="text"
                value={incWalkinName}
                onChange={(e) => setIncWalkinName(e.target.value)}
                placeholder="Walk-in client name or short identification"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="inc-desc" className="block text-sm font-medium text-slate-700 mb-1.5">
                Description
              </label>
              <input
                id="inc-desc"
                type="text"
                required
                value={incDesc}
                onChange={(e) => setIncDesc(e.target.value)}
                placeholder="Payment or receipt description"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="inc-amount" className="block text-sm font-medium text-slate-700 mb-1.5">
                Amount (PKR)
              </label>
              <input
                id="inc-amount"
                type="number"
                min="0.01"
                step="any"
                required
                value={incAmount}
                onChange={(e) => setIncAmount(e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="inc-ref" className="block text-sm font-medium text-slate-700 mb-1.5">
                Reference / Transaction Number (Optional)
              </label>
              <input
                id="inc-ref"
                type="text"
                value={incRef}
                onChange={(e) => setIncRef(e.target.value)}
                placeholder="Bank slip / receipt reference"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="inc-remarks" className="block text-sm font-medium text-slate-700 mb-1.5">
                Remarks (Optional)
              </label>
              <input
                id="inc-remarks"
                type="text"
                value={incRemarks}
                onChange={(e) => setIncRemarks(e.target.value)}
                placeholder="Optional notes"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={
                submitting ||
                (incType === 'Client Payment' &&
                  incSelectedCase?.caseStatus === 'COMPLETED' &&
                  (incPaymentPurpose !== 'ADDITIONAL_EXPENSE' ||
                    (incSelectedCase.financials?.additionalExpenseBalance || 0) <= 0))
              }
              className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {submitting ? 'Recording...' : 'Record Income Entry'}
            </button>
          </div>
        </form>
      ) : activeForm === 'expense' ? (
        <form
          onSubmit={handleSubmitExpense}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-base font-semibold text-slate-900">
              Expense &amp; Payment Entry Form
            </h3>
            <p className="text-xs text-slate-500">
              Pay from Office Account (Cash/Bank), CEO Account, or Manager Account. Office Account
              expenses validate live Cash and Bank balances before saving.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="exp-date" className="block text-sm font-medium text-slate-700 mb-1.5">
                Date
              </label>
              <input
                id="exp-date"
                type="date"
                required
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="exp-type" className="block text-sm font-medium text-slate-700 mb-1.5">
                Expense Type
              </label>
              <select
                id="exp-type"
                value={expType}
                onChange={(e) => {
                  const nextType = e.target.value as ExpenseType;
                  const nextIsClient = CLIENT_EXPENSE_TYPES.includes(nextType);
                  setExpType(nextType);
                  setExpAdditionalCharges('');
                  setAuthorizedAdjustment(false);
                  setAdjustmentReason('');
                  if (nextType === 'Stamp Duty') {
                    setExpScope('REGISTERED');
                  } else if (nextType === 'Filer Fee') {
                    setExpScope('WALKIN');
                  }
                  if (!nextIsClient) {
                    lastAutoFillKeyRef.current = '';
                    setExpAmount('');
                  }
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                <optgroup label="Client & Case Taxes / Fees">
                  {CLIENT_EXPENSE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Filer Fee, Company & Repayments">
                  {COMPANY_EXPENSE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div>
              <label htmlFor="exp-paidby" className="block text-sm font-medium text-slate-700 mb-1.5">
                Paid By
              </label>
              <select
                id="exp-paidby"
                value={expPaidBy}
                onChange={(e) => setExpPaidBy(e.target.value as FundingSource)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                <option value="Office Account">Office Account</option>
                <option value="CEO Account">CEO Account</option>
                <option value="Manager Account">Manager Account</option>
              </select>
            </div>
          </div>

          {/* Registered vs Walk-in / Unregistered Client toggle for Stamp Duty and Filer Fee */}
          {hasScopeToggle && (
            <div className="border-t border-slate-100 pt-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <div className="text-sm font-medium text-slate-800">
                    {isStampDuty ? 'Stamp Duty Client Type' : 'Filer Fee Expense Party'}
                  </div>
                  <div className="text-xs text-slate-500">
                    {isStampDuty
                      ? 'Choose Registered Client / Case to link and update case Stamp Duty, or Walk-in / Unregistered Client for standalone stamp duty payment.'
                      : 'Choose Registered Client / Case or Walk-in / Unregistered person.'}
                  </div>
                </div>
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
                  <button
                    type="button"
                    onClick={() => {
                      setExpScope('REGISTERED');
                      lastAutoFillKeyRef.current = '';
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      expScope === 'REGISTERED'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Registered Client / Case
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExpScope('WALKIN');
                      lastAutoFillKeyRef.current = '';
                      setAuthorizedAdjustment(false);
                      setAdjustmentReason('');
                      if (isStampDuty) setExpAmount('');
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      expScope === 'WALKIN'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Walk-in / Unregistered Client
                  </button>
                </div>
              </div>
            </div>
          )}

          {showRegisteredClientFields && (
            <div className="space-y-4 border-t border-slate-100 pt-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="exp-client" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Client ID (Mandatory)
                  </label>
                  <SearchableSelect
                    id="exp-client"
                    value={expClientId}
                    options={clientSearchOptions}
                    placeholder="Select Client CNIC..."
                    searchPlaceholder="Search by Client ID / CNIC or Name..."
                    emptyText="No clients registered."
                    noResultsText="No matching client found."
                    onChange={(nextVal) => {
                      setExpClientId(nextVal);
                      setExpCaseId('');
                      if (isCaseChargePayable) setExpAmount('');
                      setAuthorizedAdjustment(false);
                      setAdjustmentReason('');
                      lastAutoFillKeyRef.current = '';
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="exp-client-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Client Name (Auto-filled)
                  </label>
                  <input
                    id="exp-client-name"
                    type="text"
                    readOnly
                    value={expClientName}
                    placeholder="Auto-filled"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-700"
                  />
                </div>

                <div>
                  <label htmlFor="exp-case" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Case ID (Selected Client&apos;s Cases Only)
                  </label>
                  <SearchableSelect
                    id="exp-case"
                    value={expCaseId}
                    options={expCaseOptions}
                    disabled={!expClientId}
                    placeholder={expClientId ? 'Select Case ID...' : 'Select Client ID first'}
                    searchPlaceholder="Search by Case ID or Application ID..."
                    emptyText="No cases registered for this client."
                    noResultsText="No matching case found."
                    onChange={(nextVal) => setExpCaseId(nextVal)}
                  />
                </div>
              </div>

              {showRegisteredClientFields && expSelectedCase?.caseStatus === 'COMPLETED' && (
                isBlockedByCompletedCase ? (
                  <div role="alert" className="rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
                    Case {expSelectedCase.caseId} is marked <strong>Completed</strong>.{' '}
                    <strong>{expType}</strong> is permanently locked on Completed cases.
                  </div>
                ) : (
                  <div role="status" className="rounded-lg bg-violet-50 border border-violet-200 px-3.5 py-2.5 text-xs text-violet-900">
                    Case {expSelectedCase.caseId} is marked <strong>Completed</strong>. Mandatory
                    taxes remain locked, while <strong>{expType}</strong> is permitted as a
                    post-completion <strong>Additional Client Expense</strong> (added to Remaining
                    Client Balance without changing Original Grand Total).
                  </div>
                )
              )}

              {isAdditionalFeeType && expSelectedCase && (
                <div>
                  <label
                    htmlFor="exp-payment-purpose"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    Expense Allocation
                  </label>
                  {expSelectedCase.caseStatus === 'COMPLETED' ? (
                    <div className="rounded-lg border border-violet-200 bg-violet-50/70 px-3.5 py-2 text-xs font-medium text-violet-900">
                      Additional Client Expense — Added to Remaining Client Balance (Original Grand Total unchanged)
                    </div>
                  ) : (
                    <select
                      id="exp-payment-purpose"
                      value={expPaymentPurpose}
                      onChange={(e) => setExpPaymentPurpose(e.target.value as PaymentPurpose)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    >
                      <option value="ADDITIONAL_EXPENSE">
                        Additional Client Expense (Added to Client Balance; Original Grand Total unchanged)
                      </option>
                      <option value="ORIGINAL_GRAND_TOTAL">
                        Part of Original Case Charges (Included in Original Grand Total / Margin)
                      </option>
                    </select>
                  )}
                </div>
              )}

              {isCaseChargePayable && expSelectedCase && expSelectedCase.financials && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    <div>
                      <div className="text-slate-500">Original Grand Total</div>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5">
                        PKR {formatCurrency(expSelectedCase.financials.originalGrandTotal)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Add&apos;l Client Expenses</div>
                      <div className="font-mono font-semibold text-violet-700 mt-0.5">
                        PKR {formatCurrency(expSelectedCase.financials.additionalClientExpenses)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Total Client Paid</div>
                      <div className="font-mono font-semibold text-emerald-700 mt-0.5">
                        PKR {formatCurrency(expSelectedCase.financials.clientPaid)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Remaining Balance</div>
                      <div className="font-mono font-semibold text-amber-700 mt-0.5">
                        PKR {formatCurrency(expSelectedCase.financials.clientBalance)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Company Profit</div>
                      <div className="font-mono font-semibold text-emerald-700 mt-0.5">
                        PKR {formatCurrency(expSelectedCase.financials.companyProfit)}
                      </div>
                    </div>
                  </div>

                  {payableInfo && (
                    <div className="border-t border-slate-200 pt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <div className="text-slate-500">Case {expType} Schedule</div>
                        <div className="font-mono font-semibold text-slate-900 mt-0.5">
                          PKR {formatCurrency(payableInfo.recordedAmount)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Already Paid</div>
                        <div className="font-mono font-semibold text-slate-800 mt-0.5">
                          PKR {formatCurrency(payableInfo.alreadyPaid)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Remaining Unpaid Balance</div>
                        <div
                          className={`font-mono font-semibold mt-0.5 ${
                            payableInfo.isFullyPaid
                              ? 'text-emerald-700'
                              : payableInfo.remainingBalance > 0
                                ? 'text-blue-700'
                                : 'text-slate-600'
                          }`}
                        >
                          {payableInfo.isFullyPaid
                            ? 'PKR 0 — Paid in Full (No balance due)'
                            : payableInfo.hasRecordedBudget
                              ? `PKR ${formatCurrency(payableInfo.remainingBalance)}`
                              : 'Unscheduled — enter additional fee amount'}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {!showRegisteredClientFields &&
            (isFilerFee || isStampDuty || expType === 'Other Expense' || expType === 'Office Expense') && (
              <div className="border-t border-slate-100 pt-4">
                <label
                  htmlFor="exp-walkin-name"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  {isFilerFee
                    ? 'Person Name / Short Identification (Mandatory for Walk-in Filer Fee)'
                    : isStampDuty
                      ? 'Walk-in Client Name / Short Identification (Optional)'
                      : 'Person / Vendor Identification (Optional)'}
                </label>
                <input
                  id="exp-walkin-name"
                  type="text"
                  required={isFilerFee}
                  value={expWalkinName}
                  onChange={(e) => setExpWalkinName(e.target.value)}
                  placeholder="Enter person name or short identification"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
            )}

          {/* Description, Amount (+ Additional Charges for Stamp Duty & Auto Tax Reference), Payment Method */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className={taxReferenceInfo ? 'md:col-span-4' : 'md:col-span-5'}>
              <label htmlFor="exp-desc" className="block text-sm font-medium text-slate-700 mb-1.5">
                Description
              </label>
              <input
                id="exp-desc"
                type="text"
                required
                value={expDesc}
                onChange={(e) => setExpDesc(e.target.value)}
                placeholder="Payment description"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className={taxReferenceInfo ? 'md:col-span-3' : 'md:col-span-4'}>
              <label htmlFor="exp-amount" className="block text-sm font-medium text-slate-700 mb-1.5">
                {isStampDuty ? 'Stamp Duty Amount (PKR)' : 'Amount (PKR)'}
              </label>
              <input
                id="exp-amount"
                type="number"
                min="0.01"
                step="any"
                required
                disabled={Boolean(
                  payableInfo?.isMandatoryTax && payableInfo.isFullyPaid && !authorizedAdjustment
                )}
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
              />
              {payableInfo?.isMandatoryTax &&
                !payableInfo.isFullyPaid &&
                Number(expAmount) > 0 &&
                Number(expAmount) < payableInfo.remainingBalance - 0.001 && (
                  <p className="text-[11px] text-slate-500 mt-1 font-mono">
                    Partial payment: PKR{' '}
                    {formatCurrency(payableInfo.remainingBalance - Number(expAmount))} will remain
                    due.
                  </p>
                )}
            </div>

            {taxReferenceInfo && (
              <div className="md:col-span-3">
                <div className="block text-sm font-medium text-slate-700 mb-1.5">
                  {taxReferenceInfo.label}
                </div>
                <div
                  data-testid="auto-tax-reference"
                  className={`rounded-lg border px-3.5 py-2 text-sm font-mono truncate ${
                    taxReferenceInfo.entered
                      ? 'border-blue-200 bg-blue-50/70 text-blue-900 font-medium'
                      : 'border-slate-200 bg-slate-50 text-slate-500'
                  }`}
                  title={taxReferenceInfo.value}
                >
                  {taxReferenceInfo.value}
                </div>
              </div>
            )}

            <div className={taxReferenceInfo ? 'md:col-span-2' : 'md:col-span-3'}>
              {expPaidBy === 'Office Account' ? (
                <>
                  <label htmlFor="exp-method" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Payment Method
                  </label>
                  <select
                    id="exp-method"
                    value={expMethod}
                    onChange={(e) => setExpMethod(e.target.value as 'Cash' | 'Bank')}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  >
                    <option value="Cash">Cash</option>
                    <option value="Bank">Bank</option>
                  </select>
                </>
              ) : (
                <>
                  <div className="block text-sm font-medium text-slate-700 mb-1.5">Payment Method</div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-600">
                    Direct ({expPaidBy})
                  </div>
                </>
              )}
            </div>
          </div>

          {isStampDuty && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-slate-50/80 p-4">
              <div>
                <label
                  htmlFor="exp-additional-charges"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Additional Charges (Optional · PKR)
                </label>
                <input
                  id="exp-additional-charges"
                  type="number"
                  min="0"
                  step="any"
                  value={expAdditionalCharges}
                  onChange={(e) => setExpAdditionalCharges(e.target.value)}
                  placeholder="0 (empty = zero)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  {expScope === 'REGISTERED'
                    ? 'Recorded separately as Additional Client Expenses (increases Remaining Client Balance without changing Original Grand Total).'
                    : 'Included in Walk-in total payment without affecting any registered client or case balance.'}
                </p>
              </div>
              <div>
                <div className="block text-sm font-medium text-slate-700 mb-1.5">
                  Total Payment (Stamp Duty + Additional Charges)
                </div>
                <div
                  data-testid="stamp-total-payment"
                  className="rounded-lg border border-blue-200 bg-white px-3.5 py-2 text-base font-bold font-mono tabular-nums text-blue-700"
                >
                  PKR {formatCurrency(totalExpensePayment)}
                </div>
                <p className="mt-1 text-[11px] font-mono text-slate-600">
                  Stamp Duty: PKR {formatCurrency(Number(expAmount) || 0)} + Additional Charges: PKR{' '}
                  {formatCurrency(parsedAdditionalCharges)}
                </p>
              </div>
            </div>
          )}

          {expType === 'Other Charges' && (
            <div>
              <label htmlFor="exp-other-desc" className="block text-sm font-medium text-slate-700 mb-1.5">
                Other Charges Description
              </label>
              <input
                id="exp-other-desc"
                type="text"
                value={expOtherDesc}
                onChange={(e) => setExpOtherDesc(e.target.value)}
                placeholder="e.g. Document Preparation Charges"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}

          {/* Mandatory Tax Paid / Adjustment Validation & Admin Override */}
          {payableInfo?.isMandatoryTax &&
            (payableInfo.isFullyPaid ||
              Number(expAmount) > payableInfo.remainingBalance + 0.001) && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-4 py-3 text-xs space-y-2.5">
                <div className="flex items-start gap-2 text-slate-800">
                  <ShieldAlert className="w-4 h-4 text-violet-600 shrink-0 mt-0.5" />
                  <div>
                    {payableInfo.isFullyPaid ? (
                      <span>
                        <strong className="font-semibold">No Balance Due:</strong> {expType} (PKR{' '}
                        {formatCurrency(payableInfo.recordedAmount)}) is already fully paid. Another
                        payment is prevented unless an Administrator records an authorized
                        adjustment.
                      </span>
                    ) : (
                      <span>
                        <strong className="font-semibold">Amount Exceeds Unpaid Balance:</strong>{' '}
                        Remaining {expType} balance is PKR{' '}
                        {formatCurrency(payableInfo.remainingBalance)}.
                      </span>
                    )}
                  </div>
                </div>

                {isAdmin && (
                  <div className="space-y-2 pt-1 border-t border-slate-200">
                    <label className="inline-flex items-center gap-2 font-medium text-slate-900 cursor-pointer">
                      <input
                        id="exp-auth-adjustment"
                        type="checkbox"
                        checked={authorizedAdjustment}
                        onChange={(e) => setAuthorizedAdjustment(e.target.checked)}
                        className="accent-violet-600"
                      />
                      <span>Authorized Adjustment / Correction (Logged in Audit Log)</span>
                    </label>
                    {authorizedAdjustment && (
                      <div>
                        <label
                          htmlFor="exp-adjustment-reason"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          Adjustment / Correction Reason (Mandatory)
                        </label>
                        <input
                          id="exp-adjustment-reason"
                          type="text"
                          required
                          value={adjustmentReason}
                          onChange={(e) => setAdjustmentReason(e.target.value)}
                          placeholder="State reason for adjustment beyond recorded case balance"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-violet-600 focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

          {chargeValidation &&
            !chargeValidation.ok &&
            !(payableInfo?.isMandatoryTax && payableInfo.isFullyPaid && !authorizedAdjustment) && (
              <div role="alert" className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                {chargeValidation.error}
              </div>
            )}

          {/* Insufficient Office Cash / Bank Balance Alert */}
          {balanceValidation && !balanceValidation.ok && (
            <div
              role="alert"
              className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
            >
              <span>{balanceValidation.error}</span>
              {canTransfer && (
                <button
                  type="button"
                  onClick={() => {
                    setTransferType(expMethod === 'Cash' ? 'Bank to Cash' : 'Cash to Bank');
                    setTransferError(null);
                    setShowTransferModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-50 whitespace-nowrap self-start sm:self-auto"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>Transfer {expMethod === 'Cash' ? 'Bank to Cash' : 'Cash to Bank'}</span>
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="exp-ref" className="block text-sm font-medium text-slate-700 mb-1.5">
                {isStampDuty && expScope === 'WALKIN'
                  ? 'Stamp / Receipt Reference Number (Optional)'
                  : 'Reference / Receipt Number (Optional)'}
              </label>
              <input
                id="exp-ref"
                type="text"
                value={expRef}
                onChange={(e) => setExpRef(e.target.value)}
                placeholder={
                  isStampDuty && expScope === 'WALKIN'
                    ? 'Stamp Number or Receipt Reference'
                    : 'Receipt / PSID / Voucher number'
                }
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="exp-remarks" className="block text-sm font-medium text-slate-700 mb-1.5">
                Remarks (Optional)
              </label>
              <input
                id="exp-remarks"
                type="text"
                value={expRemarks}
                onChange={(e) => setExpRemarks(e.target.value)}
                placeholder="Optional notes"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={
                submitting ||
                isBlockedByCompletedCase ||
                (chargeValidation !== null && !chargeValidation.ok) ||
                (balanceValidation !== null && !balanceValidation.ok)
              }
              className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {submitting ? 'Recording...' : 'Record Expense / Payment'}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-6">
          <form
            onSubmit={handleSubmitDepositToCeo}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-base font-semibold text-slate-900">
                Deposit to CEO (Bank or Cash)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Transfer available company Cash or Bank funds directly to the CEO. Deducted from
                Office Cash or Office Bank and recorded under Expenses &amp; Daily Financial Receipt.
                Strictly separate from CEO Payable (does not reduce CEO Payable Balance).
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="ceo-dep-date" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Date
                </label>
                <input
                  id="ceo-dep-date"
                  type="date"
                  required
                  value={ceoDepDate}
                  onChange={(e) => setCeoDepDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="ceo-dep-method" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Payment Source (Bank or Cash)
                </label>
                <select
                  id="ceo-dep-method"
                  value={ceoDepMethod}
                  onChange={(e) => setCeoDepMethod(e.target.value as 'Bank' | 'Cash')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
                >
                  <option value="Bank">Bank (Office Bank)</option>
                  <option value="Cash">Cash (Office Cash)</option>
                </select>
              </div>

              <div>
                <label htmlFor="ceo-dep-amount" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Amount (PKR)
                </label>
                <input
                  id="ceo-dep-amount"
                  type="number"
                  min="0.01"
                  step="any"
                  required
                  value={ceoDepAmount}
                  onChange={(e) => setCeoDepAmount(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="ceo-dep-desc" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Description
                </label>
                <input
                  id="ceo-dep-desc"
                  type="text"
                  required
                  value={ceoDepDesc}
                  onChange={(e) => setCeoDepDesc(e.target.value)}
                  placeholder="Deposit to CEO"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="ceo-dep-ref" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Reference Number (Optional)
                </label>
                <input
                  id="ceo-dep-ref"
                  type="text"
                  value={ceoDepRef}
                  onChange={(e) => setCeoDepRef(e.target.value)}
                  placeholder="Bank transfer / slip / voucher ref"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="ceo-dep-remarks" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Remarks (Optional)
                </label>
                <input
                  id="ceo-dep-remarks"
                  type="text"
                  value={ceoDepRemarks}
                  onChange={(e) => setCeoDepRemarks(e.target.value)}
                  placeholder="Optional notes"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            {ceoDepBalanceValidation && !ceoDepBalanceValidation.ok && (
              <div
                role="alert"
                className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <span>{ceoDepBalanceValidation.error}</span>
                {canTransfer && (
                  <button
                    type="button"
                    onClick={() => {
                      setTransferType(ceoDepMethod === 'Cash' ? 'Bank to Cash' : 'Cash to Bank');
                      setTransferError(null);
                      setShowTransferModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-50 whitespace-nowrap self-start sm:self-auto"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>Transfer {ceoDepMethod === 'Cash' ? 'Bank to Cash' : 'Cash to Bank'}</span>
                  </button>
                )}
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={
                  submitting || (ceoDepBalanceValidation !== null && !ceoDepBalanceValidation.ok)
                }
                className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {submitting ? 'Recording...' : 'Record Deposit to CEO'}
              </button>
            </div>
          </form>

          {/* Deposit to CEO History Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Deposit to CEO Transaction History
                </h3>
                <p className="text-xs text-slate-500">
                  Separate from CEO Payable · Included in Today&apos;s Expenses &amp; Daily Closing
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500">
                {depositHistory.length} entries · Total PKR{' '}
                {formatCurrency(depositHistory.reduce((s, t) => s + t.amount, 0))}
              </span>
            </div>
            {depositHistory.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">
                No Deposit to CEO transactions recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">ID / Date</th>
                      <th className="py-2.5 px-4 font-medium">Source</th>
                      <th className="py-2.5 px-4 font-medium">Description</th>
                      <th className="py-2.5 px-4 font-medium">Reference</th>
                      <th className="py-2.5 px-4 font-medium text-right">Amount (PKR)</th>
                      <th className="py-2.5 px-4 font-medium">Recorded By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {depositHistory.map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50/75">
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-700">
                          #{tx.id} · {tx.txDate}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-900">{tx.paymentMethod}</td>
                        <td className="py-2.5 px-4 text-slate-700">
                          <div>{tx.description}</div>
                          {tx.remarks && <div className="text-xs text-slate-500">{tx.remarks}</div>}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-600">
                          {tx.referenceNumber || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatCurrency(tx.amount)}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-500">{tx.createdBy}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Internal Cash <-> Bank Transfer Modal */}
      {showTransferModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="accounts-transfer-title"
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 id="accounts-transfer-title" className="text-base font-bold text-slate-900">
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
              Updates only Office Cash and Office Bank balances. Not recorded as company income or
              expense.
            </p>
            {balances && (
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
            )}

            {transferError && (
              <div role="alert" className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                {transferError}
              </div>
            )}

            <form onSubmit={handleTransfer} className="space-y-3">
              <div>
                <label htmlFor="acc-tr-date" className="block text-xs font-medium text-slate-700 mb-1">
                  Date
                </label>
                <input
                  id="acc-tr-date"
                  type="date"
                  required
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="acc-tr-type" className="block text-xs font-medium text-slate-700 mb-1">
                  Transfer Direction
                </label>
                <select
                  id="acc-tr-type"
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
                <label htmlFor="acc-tr-amount" className="block text-xs font-medium text-slate-700 mb-1">
                  Amount (PKR)
                </label>
                <input
                  id="acc-tr-amount"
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
                <label htmlFor="acc-tr-ref" className="block text-xs font-medium text-slate-700 mb-1">
                  Reference Number (Optional)
                </label>
                <input
                  id="acc-tr-ref"
                  type="text"
                  value={transferRef}
                  onChange={(e) => setTransferRef(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="acc-tr-remarks" className="block text-xs font-medium text-slate-700 mb-1">
                  Remarks (Optional)
                </label>
                <input
                  id="acc-tr-remarks"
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
