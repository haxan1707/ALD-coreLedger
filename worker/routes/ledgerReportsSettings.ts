import { Hono } from 'hono';
import {
  EXPENSE_CATEGORY_ORDER,
  computeClientOutstandingReceipt,
  computeDailyBalanceHistory,
  computeDailyBalanceSummary,
  getCaseChargePayableInfo,
  getOfficeExpensePortion,
  hasFinancialAccess,
  isNonCompanyFundingIncome,
  roundMoney,
  validateCaseChargePayment,
  validateOfficeAccountBalance,
  validateOfficeCashBankRunningBalances,
} from '../../src/shared/financialEngine.ts';
import type {
  CompanyInfo,
  ExpenseType,
  IncomeEntryType,
  LedgerTransaction,
  SystemSettings,
} from '../../src/shared/types.ts';
import {
  hasModulePermission,
  prepareAuditLogStmt,
  requireAdmin,
  requireAuth,
  requirePermission,
  writeAuditLog,
} from '../auth.ts';
import { hashSecret, verifySecret } from '../crypto.ts';
import {
  createDatabaseBackup,
  ensureDailyBackup,
  getBackupDownloadPayload,
  listBackups,
  restoreFromBackupFilename,
  restoreUploadedBackupBase64,
} from '../backupService.ts';
import {
  computeGlobalAccountBalances,
  getAllActiveTransactions,
  getAllTransactions,
  mapCaseRow,
  mapCaseRows,
  mapTxRow,
  recomputeAndValidateCaseLedger,
  syncDailyBalancesSnapshot,
} from '../ledgerService.ts';
import type { AppEnv, CaseRow, ClientRow, TxRow } from '../types.ts';

function todayISO(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function getSettingJson<T>(db: D1Database, key: string, fallback: T): Promise<T> {
  const row = await db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .bind(key)
    .first<{ value: string }>();
  if (!row) return fallback;
  try {
    return { ...fallback, ...JSON.parse(row.value) };
  } catch {
    return fallback;
  }
}

async function getCompanyInfo(db: D1Database): Promise<CompanyInfo> {
  return getSettingJson<CompanyInfo>(db, 'company_info', {
    companyName: 'ALD CoreLedger Property & Land Transfer Services',
    registrationNumber: '',
    address: '',
    phone: '',
    email: '',
  });
}

async function getSystemSettings(db: D1Database): Promise<SystemSettings> {
  return getSettingJson<SystemSettings>(db, 'system_settings', {
    currencyLabel: 'PKR',
    inactivityTimeoutMinutes: 2,
    singleSessionPerUser: true,
    dailyAutoBackup: true,
  });
}

export function registerLedgerReportAndSettingRoutes(app: Hono<AppEnv>): void {
  // ---------------- TRANSACTIONS & LEDGER ROUTES ----------------

  app.get('/api/accounts/balances', requireAuth, async (c) => {
    const user = c.get('user')!;
    if (
      !hasModulePermission(user, 'accounts', 'View') &&
      !hasModulePermission(user, 'financialAccounts', 'View') &&
      !hasModulePermission(user, 'dashboard', 'View')
    ) {
      return c.json({ error: 'Not authorized to view account balances.' }, 403);
    }
    const asOfDate = c.req.query('date') ? String(c.req.query('date')).trim() : undefined;
    const balances = await computeGlobalAccountBalances(c.env.DB, asOfDate || undefined);
    return c.json({ balances });
  });

  app.post(
    '/api/transactions/income',
    requireAuth,
    requirePermission('accounts', 'Add'),
    async (c) => {
      const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
      const {
        txDate,
        entryType,
        clientId,
        caseId,
        walkinName,
        description,
        amount,
        paymentMethod,
        paymentPurpose,
        referenceNumber,
        remarks,
        confirmDuplicate,
      } = body || {};

      const validTypes: IncomeEntryType[] = [
        'Client Payment',
        'Walking Client Income',
        'Filer Fee Received',
        'Other Company Income',
        'CEO Funds Received',
        'Manager Funds Received',
      ];
      if (!validTypes.includes(entryType)) {
        return c.json({ error: 'Invalid Income Entry Type.' }, 400);
      }

      const cleanDate = String(txDate || todayISO()).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        return c.json({ error: 'Valid Date (YYYY-MM-DD) is required.' }, 400);
      }

      const cleanAmt = roundMoney(Number(amount));
      if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
        return c.json({ error: 'Amount must be greater than zero.' }, 400);
      }

      if (paymentMethod !== 'Cash' && paymentMethod !== 'Bank') {
        return c.json({ error: 'Received In must be Cash or Bank.' }, 400);
      }

      const cleanDesc = String(description || '').trim();
      if (!cleanDesc) {
        return c.json({ error: 'Description is required.' }, 400);
      }

      const cleanWalkinName = walkinName ? String(walkinName).trim() : null;
      const cleanRef = referenceNumber ? String(referenceNumber).trim() : null;
      const cleanRemarks = remarks ? String(remarks).trim() : null;

      if (cleanRef) {
        const dupRef = await c.env.DB.prepare(
          `SELECT id FROM transactions WHERE reference_number = ? AND status != 'DELETED'`
        )
          .bind(cleanRef)
          .first<{ id: number }>();
        if (dupRef) {
          return c.json(
            {
              error: `Duplicate Reference/Transaction Number "${cleanRef}" already exists on transaction #${dupRef.id}.`,
            },
            409
          );
        }
      }

      let linkedClientId: string | null = null;
      let linkedClientName: string | null = null;
      let linkedCaseId: string | null = null;
      let linkedAppId: string | null = null;
      let effectivePaymentPurpose: 'ORIGINAL_GRAND_TOTAL' | 'ADDITIONAL_EXPENSE' | null = null;

      if (entryType === 'Client Payment') {
        if (!clientId || !caseId) {
          return c.json({ error: 'Client ID and Case ID are mandatory for Client Payment.' }, 400);
        }
        const caseRow = await c.env.DB.prepare(
          `SELECT c.*, cl.client_name
           FROM cases c
           JOIN clients cl ON c.client_id = cl.client_id
           WHERE c.case_id = ? AND c.client_id = ?`
        )
          .bind(String(caseId).trim(), String(clientId).trim())
          .first<CaseRow>();
        if (!caseRow) {
          return c.json({ error: 'Selected Case ID does not belong to the selected Client ID.' }, 400);
        }

        const caseWithFin = await mapCaseRow(c.env.DB, caseRow, true);
        const requestedPurpose =
          paymentPurpose === 'ADDITIONAL_EXPENSE' ? 'ADDITIONAL_EXPENSE' : 'ORIGINAL_GRAND_TOTAL';

        if (caseRow.case_status === 'COMPLETED') {
          if (requestedPurpose !== 'ADDITIONAL_EXPENSE') {
            return c.json(
              {
                error: `Case ${caseRow.case_id} is marked Completed and locked for original case payments. You may only record Client Payment against unpaid Additional Client Expenses.`,
              },
              403
            );
          }
          const remainingAdditional = roundMoney(
            caseWithFin.financials?.additionalExpenseBalance || 0
          );
          if (remainingAdditional <= 0) {
            return c.json(
              {
                error: `Case ${caseRow.case_id} has no unpaid Additional Client Expenses remaining.`,
              },
              400
            );
          }
          if (cleanAmt > remainingAdditional + 0.001) {
            return c.json(
              {
                error: `Payment amount (PKR ${cleanAmt}) exceeds unpaid Additional Client Expense balance (PKR ${remainingAdditional}) on Completed case ${caseRow.case_id}.`,
              },
              400
            );
          }
        }

        effectivePaymentPurpose = requestedPurpose;
        linkedClientId = caseRow.client_id;
        linkedClientName = caseRow.client_name || '';
        linkedCaseId = caseRow.case_id;
        linkedAppId = caseRow.application_id;
      } else if (clientId) {
        const cl = await c.env.DB.prepare('SELECT client_id, client_name FROM clients WHERE client_id = ?')
          .bind(String(clientId).trim())
          .first<{ client_id: string; client_name: string }>();
        if (cl) {
          linkedClientId = cl.client_id;
          linkedClientName = cl.client_name;
        }
        if (caseId && linkedClientId) {
          const cs = await c.env.DB.prepare(
            'SELECT case_id, application_id, case_status FROM cases WHERE case_id = ? AND client_id = ?'
          )
            .bind(String(caseId).trim(), linkedClientId)
            .first<{ case_id: string; application_id: string; case_status: string }>();
          if (cs) {
            if (cs.case_status === 'COMPLETED') {
              return c.json({ error: `Case ${cs.case_id} is marked Completed and locked.` }, 403);
            }
            linkedCaseId = cs.case_id;
            linkedAppId = cs.application_id;
          }
        }
      }

      const dupTx = await c.env.DB.prepare(
        `SELECT id FROM transactions
         WHERE status != 'DELETED'
           AND tx_date = ?
           AND direction = 'INCOME'
           AND entry_type = ?
           AND COALESCE(case_id, '') = COALESCE(?, '')
           AND COALESCE(walkin_name, '') = COALESCE(?, '')
           AND amount = ?
           AND payment_method = ?
           AND description = ?`
      )
        .bind(cleanDate, entryType, linkedCaseId, cleanWalkinName, cleanAmt, paymentMethod, cleanDesc)
        .first<{ id: number }>();

      if (dupTx && !confirmDuplicate) {
        return c.json(
          {
            error: `Potential duplicate transaction detected (matches #${dupTx.id}). Add a distinct Reference Number or adjust description if intentional.`,
          },
          409
        );
      }

      let accountAffected = `Office ${paymentMethod}`;
      if (entryType === 'CEO Funds Received') accountAffected = `Office ${paymentMethod} + CEO Payable`;
      else if (entryType === 'Manager Funds Received') {
        accountAffected = `Office ${paymentMethod} + Manager Payable`;
      }

      const actor = c.get('user')!.username;
      const now = new Date().toISOString();

      const info = await c.env.DB.prepare(
        `INSERT INTO transactions (
          tx_date, direction, entry_type, client_id, client_name, walkin_name, case_id, application_id,
          description, other_charges_description, amount, paid_by, client_account_portion,
          company_account_portion, company_account_type, payment_method, account_affected,
          receivable_created, receivable_recovered, reference_number, remarks, payment_purpose, status,
          created_by, created_at
        ) VALUES (?, 'INCOME', ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, 0, 0, NULL, ?, ?, 0, 0, ?, ?, ?, 'ACTIVE', ?, ?)`
      )
        .bind(
          cleanDate,
          entryType,
          linkedClientId,
          linkedClientName,
          cleanWalkinName,
          linkedCaseId,
          linkedAppId,
          cleanDesc,
          cleanAmt,
          paymentMethod,
          accountAffected,
          cleanRef,
          cleanRemarks,
          effectivePaymentPurpose,
          actor,
          now
        )
        .run();

      const newId = info.meta?.last_row_id;
      if (linkedCaseId) {
        await recomputeAndValidateCaseLedger(c.env.DB, linkedCaseId);
      }
      await syncDailyBalancesSnapshot(c.env.DB);

      const saved = await c.env.DB.prepare('SELECT * FROM transactions WHERE id = ?')
        .bind(newId)
        .first<TxRow>();
      const mapped = mapTxRow(saved!);
      await writeAuditLog(c.env.DB, {
        entityType: 'TRANSACTION',
        entityId: String(newId),
        action: 'INCOME_RECORDED',
        newValues: mapped,
        performedBy: actor,
      });

      return c.json({ transaction: mapped }, 201);
    }
  );

  app.post(
    '/api/transactions/expense',
    requireAuth,
    requirePermission('accounts', 'Add'),
    async (c) => {
      const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
      const {
        txDate,
        entryType,
        clientId,
        caseId,
        walkinName,
        expenseScope,
        paymentPurpose,
        description,
        otherChargesDescription,
        amount,
        additionalCharges,
        paidBy,
        paymentMethod,
        referenceNumber,
        remarks,
        authorizedAdjustment,
        adjustmentReason,
      } = body || {};

      const mandatoryTaxCaseTypes: ExpenseType[] = ['Gain Tax', 'Advance Tax'];
      const additionalFeeCaseTypes: ExpenseType[] = [
        'Registration Fee',
        'Application Fee',
        'Verification Fee',
        'Other Charges',
      ];
      const companyOrFlexibleTypes: ExpenseType[] = [
        'Stamp Duty',
        'Filer Fee',
        'Office Expense',
        'CEO Repayment',
        'Manager Repayment',
        'Deposit to CEO',
        'Other Expense',
      ];
      const validTypes = [
        ...mandatoryTaxCaseTypes,
        ...additionalFeeCaseTypes,
        ...companyOrFlexibleTypes,
      ];
      if (!validTypes.includes(entryType)) {
        return c.json({ error: 'Invalid Expense Type.' }, 400);
      }

      const cleanDate = String(txDate || todayISO()).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        return c.json({ error: 'Valid Date (YYYY-MM-DD) is required.' }, 400);
      }

      const cleanAmt = roundMoney(Number(amount));
      if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
        return c.json({ error: 'Amount must be greater than zero.' }, 400);
      }

      const rawExtra =
        entryType === 'Stamp Duty' && additionalCharges !== undefined && additionalCharges !== ''
          ? Number(additionalCharges)
          : 0;
      const cleanAdditionalCharges = roundMoney(rawExtra);
      if (!Number.isFinite(cleanAdditionalCharges) || cleanAdditionalCharges < 0) {
        return c.json({ error: 'Additional Charges cannot be negative.' }, 400);
      }
      const baseChargeAmount =
        entryType === 'Stamp Duty' ? roundMoney(cleanAmt - cleanAdditionalCharges) : cleanAmt;
      if (entryType === 'Stamp Duty' && baseChargeAmount <= 0) {
        return c.json({ error: 'Stamp Duty base amount must be greater than zero.' }, 400);
      }

      const cleanDesc = String(description || '').trim();
      if (!cleanDesc) {
        return c.json({ error: 'Description is required.' }, 400);
      }

      const cleanWalkinName = walkinName ? String(walkinName).trim() : null;
      const cleanRef = referenceNumber ? String(referenceNumber).trim() : null;
      const cleanRemarks = remarks ? String(remarks).trim() : null;
      const cleanOtherDesc = otherChargesDescription ? String(otherChargesDescription).trim() : null;

      if (cleanRef) {
        const dupRef = await c.env.DB.prepare(
          `SELECT id FROM transactions WHERE reference_number = ? AND status != 'DELETED'`
        )
          .bind(cleanRef)
          .first<{ id: number }>();
        if (dupRef) {
          return c.json(
            {
              error: `Duplicate Reference/Receipt Number "${cleanRef}" already exists on transaction #${dupRef.id}.`,
            },
            409
          );
        }
      }

      const validSources = ['Office Account', 'CEO Account', 'Manager Account'];
      if (!validSources.includes(paidBy)) {
        return c.json(
          { error: 'Paid By must be Office Account, CEO Account, or Manager Account.' },
          400
        );
      }

      if (
        (entryType === 'CEO Repayment' ||
          entryType === 'Manager Repayment' ||
          entryType === 'Deposit to CEO') &&
        paidBy !== 'Office Account'
      ) {
        return c.json(
          { error: `${entryType} must be paid from Office Account (Cash or Bank).` },
          400
        );
      }

      const effectiveMethod: 'Cash' | 'Bank' | 'Direct' | null =
        paidBy === 'CEO Account' || paidBy === 'Manager Account'
          ? 'Direct'
          : paymentMethod === 'Cash' || paymentMethod === 'Bank'
            ? paymentMethod
            : null;

      if (!effectiveMethod) {
        return c.json(
          { error: 'Payment Method (Cash or Bank) is required for Office Account.' },
          400
        );
      }

      const isRegisteredStampDuty =
        entryType === 'Stamp Duty' &&
        expenseScope !== 'WALKIN' &&
        (expenseScope === 'REGISTERED' || Boolean(clientId || caseId));
      const isRegisteredFilerFee =
        entryType === 'Filer Fee' && expenseScope === 'REGISTERED' && Boolean(clientId || caseId);
      const isAdditionalFeeCaseType = additionalFeeCaseTypes.includes(entryType);
      const isCaseLinkedExpense =
        mandatoryTaxCaseTypes.includes(entryType) ||
        isAdditionalFeeCaseType ||
        isRegisteredStampDuty ||
        isRegisteredFilerFee;

      let linkedClientId: string | null = null;
      let linkedClientName: string | null = null;
      let linkedCaseId: string | null = null;
      let linkedAppId: string | null = null;
      let effectivePaymentPurpose: 'ORIGINAL_GRAND_TOTAL' | 'ADDITIONAL_EXPENSE' | null = null;
      let linkedCaseRow: CaseRow | null = null;

      if (isCaseLinkedExpense) {
        if (!clientId || !caseId) {
          return c.json({ error: `Client ID and Case ID are mandatory for ${entryType}.` }, 400);
        }
        const caseRow = await c.env.DB.prepare(
          `SELECT c.*, cl.client_name
           FROM cases c
           JOIN clients cl ON c.client_id = cl.client_id
           WHERE c.case_id = ? AND c.client_id = ?`
        )
          .bind(String(caseId).trim(), String(clientId).trim())
          .first<CaseRow>();
        if (!caseRow) {
          return c.json({ error: 'Selected Case ID does not belong to the selected Client ID.' }, 400);
        }

        const isLockedMandatoryTaxOrFiler =
          mandatoryTaxCaseTypes.includes(entryType) ||
          isRegisteredStampDuty ||
          isRegisteredFilerFee;
        if (caseRow.case_status === 'COMPLETED' && isLockedMandatoryTaxOrFiler) {
          return c.json(
            {
              error: `Case ${caseRow.case_id} is marked Completed. ${entryType} is permanently locked on Completed cases.`,
            },
            403
          );
        }

        if (isAdditionalFeeCaseType) {
          if (caseRow.case_status === 'COMPLETED') {
            effectivePaymentPurpose = 'ADDITIONAL_EXPENSE';
          } else if (paymentPurpose === 'ADDITIONAL_EXPENSE') {
            effectivePaymentPurpose = 'ADDITIONAL_EXPENSE';
          } else if (paymentPurpose === 'ORIGINAL_GRAND_TOTAL') {
            effectivePaymentPurpose = 'ORIGINAL_GRAND_TOTAL';
          } else {
            const budgetedOpt = roundMoney(caseRow.budgeted_optional_fees ?? 0);
            effectivePaymentPurpose =
              budgetedOpt <= 0 ? 'ADDITIONAL_EXPENSE' : 'ORIGINAL_GRAND_TOTAL';
          }
        }

        linkedCaseRow = caseRow;
        linkedClientId = caseRow.client_id;
        linkedClientName = caseRow.client_name || '';
        linkedCaseId = caseRow.case_id;
        linkedAppId = caseRow.application_id;
      } else if (entryType === 'Filer Fee' && !cleanWalkinName) {
        return c.json(
          {
            error:
              'Person Name / Short Identification is required for Walk-in / Unregistered Filer Fee.',
          },
          400
        );
      }

      const dupTx = await c.env.DB.prepare(
        `SELECT id FROM transactions
         WHERE status != 'DELETED'
           AND tx_date = ?
           AND direction = 'EXPENSE'
           AND entry_type = ?
           AND COALESCE(case_id, '') = COALESCE(?, '')
           AND COALESCE(walkin_name, '') = COALESCE(?, '')
           AND amount = ?
           AND payment_method = ?
           AND description = ?`
      )
        .bind(
          cleanDate,
          entryType,
          linkedCaseId,
          cleanWalkinName,
          cleanAmt,
          effectiveMethod,
          cleanDesc
        )
        .first<{ id: number }>();
      if (dupTx) {
        return c.json({ error: `Potential duplicate expense detected (matches #${dupTx.id}).` }, 409);
      }

      const user = c.get('user')!;
      const actor = user.username;
      const now = new Date().toISOString();

      try {
        const activeTxs = await getAllActiveTransactions(c.env.DB);
        const balancesAsOfDate = await computeGlobalAccountBalances(c.env.DB, cleanDate, activeTxs);
        const currentBalances = await computeGlobalAccountBalances(c.env.DB, undefined, activeTxs);

        if (paidBy === 'Office Account') {
          const balCheck = validateOfficeAccountBalance({
            paidBy,
            paymentMethod: effectiveMethod,
            amount: cleanAmt,
            availableCash: Math.min(balancesAsOfDate.officeCash, currentBalances.officeCash),
            availableBank: Math.min(balancesAsOfDate.officeBank, currentBalances.officeBank),
          });
          if (!balCheck.ok) {
            return c.json({ error: balCheck.error }, 400);
          }
        }

        let accountAffected =
          paidBy === 'Office Account' ? `Office Account (${effectiveMethod})` : paidBy;

        const shouldValidateCasePayable =
          mandatoryTaxCaseTypes.includes(entryType) ||
          isRegisteredStampDuty ||
          isAdditionalFeeCaseType;

        let adjustmentAuditMeta: Record<string, unknown> | null = null;
        if (shouldValidateCasePayable && linkedCaseId && linkedCaseRow) {
          const caseWithFin = await mapCaseRow(c.env.DB, linkedCaseRow, true);
          const payableInfo = getCaseChargePayableInfo(caseWithFin, entryType);
          if (payableInfo) {
            const chargeCheck = validateCaseChargePayment({
              payableInfo,
              amount: baseChargeAmount,
              isAdmin: user.role === 'ADMIN',
              authorizedAdjustment: Boolean(authorizedAdjustment),
              adjustmentReason: adjustmentReason ? String(adjustmentReason) : '',
            });
            if (!chargeCheck.ok) {
              return c.json({ error: chargeCheck.error }, 400);
            }
            if (
              chargeCheck.isAdjustment ||
              (payableInfo.isMandatoryTax &&
                Math.abs(baseChargeAmount - payableInfo.remainingBalance) > 0.001)
            ) {
              adjustmentAuditMeta = {
                caseId: linkedCaseId,
                entryType,
                recordedCaseAmount: payableInfo.recordedAmount,
                alreadyPaidBefore: payableInfo.alreadyPaid,
                remainingBalanceBefore: payableInfo.remainingBalance,
                submittedAmount: baseChargeAmount,
                additionalCharges: cleanAdditionalCharges,
                totalPayment: cleanAmt,
                authorizedAdjustment: chargeCheck.isAdjustment,
                reason: adjustmentReason
                  ? String(adjustmentReason).trim()
                  : 'Partial payment adjustment from auto-retrieved balance',
              };
            }
          }
        } else {
          if (entryType === 'CEO Repayment') {
            if (cleanAmt > currentBalances.ceoPayable + 0.001) {
              return c.json(
                {
                  error: `CEO Repayment (PKR ${cleanAmt}) exceeds outstanding CEO Payable Balance (PKR ${currentBalances.ceoPayable}).`,
                },
                400
              );
            }
            accountAffected = `Office ${effectiveMethod} → CEO Payable`;
          } else if (entryType === 'Manager Repayment') {
            if (cleanAmt > currentBalances.managerPayable + 0.001) {
              return c.json(
                {
                  error: `Manager Repayment (PKR ${cleanAmt}) exceeds outstanding Manager Payable Balance (PKR ${currentBalances.managerPayable}).`,
                },
                400
              );
            }
            accountAffected = `Office ${effectiveMethod} → Manager Payable`;
          } else if (entryType === 'Deposit to CEO') {
            accountAffected = `Office ${effectiveMethod} → Deposit to CEO`;
          } else if (paidBy === 'Office Account') {
            accountAffected = `Office ${effectiveMethod}`;
          }
        }

        // Pre-validate running timeline BEFORE inserting into D1
        const simulatedTx: LedgerTransaction = {
          id: Number.MAX_SAFE_INTEGER,
          txDate: cleanDate,
          direction: 'EXPENSE',
          entryType,
          clientId: linkedClientId,
          clientName: linkedClientName,
          walkinName: cleanWalkinName,
          caseId: linkedCaseId,
          applicationId: linkedAppId,
          description: cleanDesc,
          otherChargesDescription: entryType === 'Other Charges' ? cleanOtherDesc : null,
          amount: cleanAmt,
          paidBy,
          clientAccountPortion: 0,
          companyAccountPortion: cleanAmt,
          companyAccountType: paidBy,
          paymentMethod: effectiveMethod,
          accountAffected,
          receivableCreated: 0,
          receivableRecovered: 0,
          referenceNumber: cleanRef,
          remarks: cleanRemarks,
          paymentPurpose: effectivePaymentPurpose,
          additionalCharges: cleanAdditionalCharges,
          status: 'ACTIVE',
          correctionDetails: null,
          parentTxId: null,
          createdBy: actor,
          createdAt: now,
          modifiedBy: null,
          modifiedAt: null,
        };
        const timelineCheck = validateOfficeCashBankRunningBalances([...activeTxs, simulatedTx]);
        if (!timelineCheck.ok) {
          return c.json({ error: timelineCheck.error }, 400);
        }

        if (adjustmentAuditMeta && linkedCaseId) {
          await writeAuditLog(c.env.DB, {
            entityType: 'TRANSACTION',
            entityId: linkedCaseId,
            action: Boolean(authorizedAdjustment)
              ? 'AUTHORIZED_TAX_ADJUSTMENT'
              : 'TAX_AMOUNT_MODIFIED',
            oldValues: {
              recordedCaseAmount: adjustmentAuditMeta.recordedCaseAmount,
              alreadyPaidBefore: adjustmentAuditMeta.alreadyPaidBefore,
              expectedPayableRemaining: adjustmentAuditMeta.remainingBalanceBefore,
            },
            newValues: adjustmentAuditMeta,
            performedBy: actor,
          });
        }

        const info = await c.env.DB.prepare(
          `INSERT INTO transactions (
            tx_date, direction, entry_type, client_id, client_name, walkin_name, case_id, application_id,
            description, other_charges_description, amount, paid_by, client_account_portion,
            company_account_portion, company_account_type, payment_method, account_affected,
            receivable_created, receivable_recovered, reference_number, remarks, payment_purpose,
            additional_charges, status, created_by, created_at
          ) VALUES (?, 'EXPENSE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
        )
          .bind(
            cleanDate,
            entryType,
            linkedClientId,
            linkedClientName,
            cleanWalkinName,
            linkedCaseId,
            linkedAppId,
            cleanDesc,
            entryType === 'Other Charges' ? cleanOtherDesc : null,
            cleanAmt,
            paidBy,
            cleanAmt,
            paidBy,
            effectiveMethod,
            accountAffected,
            cleanRef,
            cleanRemarks,
            effectivePaymentPurpose,
            cleanAdditionalCharges,
            actor,
            now
          )
          .run();

        const newId = info.meta?.last_row_id;
        if (linkedCaseId) {
          await recomputeAndValidateCaseLedger(c.env.DB, linkedCaseId);
        }
        await syncDailyBalancesSnapshot(c.env.DB);

        const saved = await c.env.DB.prepare('SELECT * FROM transactions WHERE id = ?')
          .bind(newId)
          .first<TxRow>();
        const mapped = mapTxRow(saved!);
        await writeAuditLog(c.env.DB, {
          entityType: 'TRANSACTION',
          entityId: String(newId),
          action: 'EXPENSE_RECORDED',
          newValues: mapped,
          performedBy: actor,
        });

        const updatedCaseRow = linkedCaseId
          ? await c.env.DB.prepare(
              `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
            )
              .bind(linkedCaseId)
              .first<CaseRow>()
          : null;

        return c.json(
          {
            transaction: mapped,
            updatedCase: updatedCaseRow
              ? await mapCaseRow(
                  c.env.DB,
                  updatedCaseRow,
                  hasFinancialAccess(user.permissions, user.role)
                )
              : undefined,
          },
          201
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to record expense.';
        return c.json({ error: msg }, 400);
      }
    }
  );

  app.post('/api/transactions/transfer', requireAuth, async (c) => {
    const user = c.get('user')!;
    if (
      !hasModulePermission(user, 'financialAccounts', 'Add') &&
      !hasModulePermission(user, 'accounts', 'Add')
    ) {
      return c.json({ error: 'Not authorized to record Cash / Bank transfers.' }, 403);
    }

    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { txDate, transferType, amount, referenceNumber, remarks } = body || {};
    if (transferType !== 'Cash to Bank' && transferType !== 'Bank to Cash') {
      return c.json({ error: 'Transfer Type must be Cash to Bank or Bank to Cash.' }, 400);
    }

    const cleanDate = String(txDate || todayISO()).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      return c.json({ error: 'Valid Date (YYYY-MM-DD) is required.' }, 400);
    }
    const cleanAmt = roundMoney(Number(amount));
    if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
      return c.json({ error: 'Transfer amount must be greater than zero.' }, 400);
    }

    const activeTxs = await getAllActiveTransactions(c.env.DB);
    const balancesAsOfDate = await computeGlobalAccountBalances(c.env.DB, cleanDate, activeTxs);
    const currentBalances = await computeGlobalAccountBalances(c.env.DB, undefined, activeTxs);
    const availCash = Math.min(balancesAsOfDate.officeCash, currentBalances.officeCash);
    const availBank = Math.min(balancesAsOfDate.officeBank, currentBalances.officeBank);

    if (transferType === 'Cash to Bank' && cleanAmt > availCash + 0.001) {
      return c.json(
        {
          error: `Insufficient Office Cash balance for transfer. Available: PKR ${availCash}, Required: PKR ${cleanAmt}.`,
        },
        400
      );
    }
    if (transferType === 'Bank to Cash' && cleanAmt > availBank + 0.001) {
      return c.json(
        {
          error: `Insufficient Office Bank balance for transfer. Available: PKR ${availBank}, Required: PKR ${cleanAmt}.`,
        },
        400
      );
    }

    const cleanRef = referenceNumber ? String(referenceNumber).trim() : null;
    if (cleanRef) {
      const dupRef = await c.env.DB.prepare(
        `SELECT id FROM transactions WHERE reference_number = ? AND status != 'DELETED'`
      )
        .bind(cleanRef)
        .first<{ id: number }>();
      if (dupRef) {
        return c.json({ error: `Duplicate Reference Number "${cleanRef}".` }, 409);
      }
    }

    const now = new Date().toISOString();
    const actor = user.username;
    const desc =
      transferType === 'Cash to Bank'
        ? 'Internal Transfer: Office Cash deposited to Office Bank'
        : 'Internal Transfer: Office Bank withdrawn to Office Cash';
    const accountAffected =
      transferType === 'Cash to Bank' ? 'Office Cash → Office Bank' : 'Office Bank → Office Cash';

    const simulatedTx: LedgerTransaction = {
      id: Number.MAX_SAFE_INTEGER,
      txDate: cleanDate,
      direction: 'TRANSFER',
      entryType: transferType,
      clientId: null,
      clientName: null,
      walkinName: null,
      caseId: null,
      applicationId: null,
      description: desc,
      otherChargesDescription: null,
      amount: cleanAmt,
      paidBy: null,
      clientAccountPortion: 0,
      companyAccountPortion: 0,
      companyAccountType: null,
      paymentMethod: 'Direct',
      accountAffected,
      receivableCreated: 0,
      receivableRecovered: 0,
      referenceNumber: cleanRef,
      remarks: remarks ? String(remarks).trim() : null,
      paymentPurpose: null,
      additionalCharges: 0,
      status: 'ACTIVE',
      correctionDetails: null,
      parentTxId: null,
      createdBy: actor,
      createdAt: now,
      modifiedBy: null,
      modifiedAt: null,
    };

    const timelineCheck = validateOfficeCashBankRunningBalances([...activeTxs, simulatedTx]);
    if (!timelineCheck.ok) {
      return c.json({ error: timelineCheck.error }, 400);
    }

    const info = await c.env.DB.prepare(
      `INSERT INTO transactions (
        tx_date, direction, entry_type, client_id, client_name, walkin_name, case_id, application_id,
        description, other_charges_description, amount, paid_by, client_account_portion,
        company_account_portion, company_account_type, payment_method, account_affected,
        receivable_created, receivable_recovered, reference_number, remarks, status,
        created_by, created_at
      ) VALUES (?, 'TRANSFER', ?, NULL, NULL, NULL, NULL, NULL, ?, NULL, ?, NULL, 0, 0, NULL, 'Direct', ?, 0, 0, ?, ?, 'ACTIVE', ?, ?)`
    )
      .bind(
        cleanDate,
        transferType,
        desc,
        cleanAmt,
        accountAffected,
        cleanRef,
        remarks ? String(remarks).trim() : null,
        actor,
        now
      )
      .run();

    const newId = info.meta?.last_row_id;
    await syncDailyBalancesSnapshot(c.env.DB);
    const saved = await c.env.DB.prepare('SELECT * FROM transactions WHERE id = ?')
      .bind(newId)
      .first<TxRow>();
    const mapped = mapTxRow(saved!);

    await writeAuditLog(c.env.DB, {
      entityType: 'TRANSACTION',
      entityId: String(newId),
      action: 'INTERNAL_TRANSFER_RECORDED',
      newValues: mapped,
      performedBy: actor,
    });

    return c.json({ transaction: mapped }, 201);
  });

  app.get('/api/transactions/deposit-to-ceo', requireAuth, async (c) => {
    const user = c.get('user')!;
    const canView =
      hasModulePermission(user, 'accounts', 'View') ||
      hasModulePermission(user, 'financialAccounts', 'View') ||
      hasModulePermission(user, 'transactionLedger', 'View') ||
      hasModulePermission(user, 'reports', 'View');
    if (!canView) {
      return c.json({ error: 'Not authorized to view Deposit to CEO transactions.' }, 403);
    }

    const { results } = await c.env.DB.prepare(
      `SELECT * FROM transactions
       WHERE entry_type = 'Deposit to CEO' AND status != 'DELETED'
       ORDER BY tx_date DESC, id DESC`
    ).all<TxRow>();
    return c.json({ transactions: (results || []).map(mapTxRow) });
  });

  app.post(
    '/api/transactions/deposit-to-ceo',
    requireAuth,
    requirePermission('accounts', 'Add'),
    async (c) => {
      const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
      const { txDate, amount, paymentMethod, description, referenceNumber, remarks } = body || {};

      const cleanDate = String(txDate || todayISO()).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        return c.json({ error: 'Valid Date (YYYY-MM-DD) is required.' }, 400);
      }

      const cleanAmt = roundMoney(Number(amount));
      if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
        return c.json({ error: 'Amount must be greater than zero.' }, 400);
      }

      if (paymentMethod !== 'Cash' && paymentMethod !== 'Bank') {
        return c.json({ error: 'Payment Source must be Bank or Cash.' }, 400);
      }

      const cleanDesc = String(description || '').trim();
      if (!cleanDesc) {
        return c.json({ error: 'Description is required for Deposit to CEO.' }, 400);
      }

      const cleanRef = referenceNumber ? String(referenceNumber).trim() : null;
      const cleanRemarks = remarks ? String(remarks).trim() : null;

      if (cleanRef) {
        const dupRef = await c.env.DB.prepare(
          `SELECT id FROM transactions WHERE reference_number = ? AND status != 'DELETED'`
        )
          .bind(cleanRef)
          .first<{ id: number }>();
        if (dupRef) {
          return c.json(
            {
              error: `Duplicate Reference/Transaction Number "${cleanRef}" already exists on transaction #${dupRef.id}.`,
            },
            409
          );
        }
      }

      const activeTxs = await getAllActiveTransactions(c.env.DB);
      const balancesAsOfDate = await computeGlobalAccountBalances(c.env.DB, cleanDate, activeTxs);
      const currentBalances = await computeGlobalAccountBalances(c.env.DB, undefined, activeTxs);

      const balCheck = validateOfficeAccountBalance({
        paidBy: 'Office Account',
        paymentMethod,
        amount: cleanAmt,
        availableCash: Math.min(balancesAsOfDate.officeCash, currentBalances.officeCash),
        availableBank: Math.min(balancesAsOfDate.officeBank, currentBalances.officeBank),
      });
      if (!balCheck.ok) {
        return c.json({ error: balCheck.error }, 400);
      }

      const user = c.get('user')!;
      const actor = user.username;
      const now = new Date().toISOString();
      const accountAffected = `Office ${paymentMethod} → Deposit to CEO`;

      const simulatedTx: LedgerTransaction = {
        id: Number.MAX_SAFE_INTEGER,
        txDate: cleanDate,
        direction: 'EXPENSE',
        entryType: 'Deposit to CEO',
        clientId: null,
        clientName: null,
        walkinName: null,
        caseId: null,
        applicationId: null,
        description: cleanDesc,
        otherChargesDescription: null,
        amount: cleanAmt,
        paidBy: 'Office Account',
        clientAccountPortion: 0,
        companyAccountPortion: cleanAmt,
        companyAccountType: 'Office Account',
        paymentMethod,
        accountAffected,
        receivableCreated: 0,
        receivableRecovered: 0,
        referenceNumber: cleanRef,
        remarks: cleanRemarks,
        paymentPurpose: null,
        additionalCharges: 0,
        status: 'ACTIVE',
        correctionDetails: null,
        parentTxId: null,
        createdBy: actor,
        createdAt: now,
        modifiedBy: null,
        modifiedAt: null,
      };
      const timelineCheck = validateOfficeCashBankRunningBalances([...activeTxs, simulatedTx]);
      if (!timelineCheck.ok) {
        return c.json({ error: timelineCheck.error }, 400);
      }

      const info = await c.env.DB.prepare(
        `INSERT INTO transactions (
          tx_date, direction, entry_type, client_id, client_name, walkin_name, case_id, application_id,
          description, other_charges_description, amount, paid_by, client_account_portion,
          company_account_portion, company_account_type, payment_method, account_affected,
          receivable_created, receivable_recovered, reference_number, remarks, payment_purpose,
          additional_charges, status, created_by, created_at
        ) VALUES (?, 'EXPENSE', 'Deposit to CEO', NULL, NULL, NULL, NULL, NULL, ?, NULL, ?, 'Office Account', 0, ?, 'Office Account', ?, ?, 0, 0, ?, ?, NULL, 0, 'ACTIVE', ?, ?)`
      )
        .bind(
          cleanDate,
          cleanDesc,
          cleanAmt,
          cleanAmt,
          paymentMethod,
          accountAffected,
          cleanRef,
          cleanRemarks,
          actor,
          now
        )
        .run();

      const newId = info.meta?.last_row_id;
      await syncDailyBalancesSnapshot(c.env.DB);
      const saved = await c.env.DB.prepare('SELECT * FROM transactions WHERE id = ?')
        .bind(newId)
        .first<TxRow>();
      const mapped = mapTxRow(saved!);

      await writeAuditLog(c.env.DB, {
        entityType: 'TRANSACTION',
        entityId: String(newId),
        action: 'DEPOSIT_TO_CEO_RECORDED',
        newValues: mapped,
        performedBy: actor,
      });

      return c.json({ transaction: mapped }, 201);
    }
  );

  app.get(
    '/api/transactions',
    requireAuth,
    requirePermission('transactionLedger', 'View'),
    async (c) => {
      const q = String(c.req.query('q') || '').trim().toLowerCase();
      const date = String(c.req.query('date') || '').trim();
      const includeDeleted = c.req.query('includeDeleted') !== 'false';

      let txs = await getAllTransactions(c.env.DB, includeDeleted);
      if (date) {
        txs = txs.filter((t) => t.txDate === date);
      }
      if (q) {
        txs = txs.filter(
          (t) =>
            (t.clientId || '').toLowerCase().includes(q) ||
            (t.clientName || '').toLowerCase().includes(q) ||
            (t.walkinName || '').toLowerCase().includes(q) ||
            (t.caseId || '').toLowerCase().includes(q) ||
            (t.applicationId || '').toLowerCase().includes(q) ||
            t.description.toLowerCase().includes(q) ||
            t.entryType.toLowerCase().includes(q) ||
            (t.referenceNumber || '').toLowerCase().includes(q)
        );
      }

      return c.json({ transactions: txs });
    }
  );

  app.patch('/api/transactions/:id', requireAuth, requireAdmin, async (c) => {
    const txId = Number(c.req.param('id'));
    const existing = await c.env.DB.prepare('SELECT * FROM transactions WHERE id = ?')
      .bind(txId)
      .first<TxRow>();
    if (!existing) {
      return c.json({ error: 'Transaction not found.' }, 404);
    }

    const oldMapped = mapTxRow(existing);
    if (oldMapped.status === 'DELETED') {
      return c.json({ error: 'Cannot edit a soft-deleted transaction.' }, 400);
    }
    if (oldMapped.caseId) {
      const linkedCase = await c.env.DB.prepare('SELECT case_status FROM cases WHERE case_id = ?')
        .bind(oldMapped.caseId)
        .first<{ case_status: string }>();
      if (
        linkedCase?.case_status === 'COMPLETED' &&
        oldMapped.paymentPurpose !== 'ADDITIONAL_EXPENSE'
      ) {
        return c.json(
          {
            error: `Transaction belongs to Completed case ${oldMapped.caseId} and is locked. An Administrator must perform an exceptional reopen on the case before modifying its original tax or grand total entries.`,
          },
          403
        );
      }
    }

    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const {
      txDate,
      amount,
      additionalCharges,
      description,
      otherChargesDescription,
      paymentMethod,
      referenceNumber,
      remarks,
      reason,
      expectedModifiedAt,
    } = body || {};

    const currentVersion = oldMapped.modifiedAt || oldMapped.createdAt;
    if (expectedModifiedAt && currentVersion !== expectedModifiedAt) {
      return c.json(
        {
          error:
            'This transaction was modified elsewhere. Refresh the ledger before applying corrections.',
        },
        409
      );
    }

    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      return c.json({ error: 'A correction reason is required for the audit log.' }, 400);
    }

    const nextDate = txDate ? String(txDate).trim() : oldMapped.txDate;
    const nextAmount = amount !== undefined ? roundMoney(Number(amount)) : oldMapped.amount;
    const nextAdditionalCharges =
      oldMapped.entryType === 'Stamp Duty'
        ? additionalCharges !== undefined
          ? roundMoney(Number(additionalCharges || 0))
          : roundMoney(oldMapped.additionalCharges || 0)
        : 0;
    const nextDesc = description !== undefined ? String(description).trim() : oldMapped.description;
    const nextOtherDesc =
      otherChargesDescription !== undefined
        ? String(otherChargesDescription || '').trim() || null
        : oldMapped.otherChargesDescription;
    const nextMethod =
      paymentMethod && oldMapped.paymentMethod !== 'Direct'
        ? (paymentMethod as 'Cash' | 'Bank')
        : oldMapped.paymentMethod;
    const nextRef =
      referenceNumber !== undefined
        ? String(referenceNumber || '').trim() || null
        : oldMapped.referenceNumber;
    const nextRemarks =
      remarks !== undefined ? String(remarks || '').trim() || null : oldMapped.remarks;

    if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
      return c.json({ error: 'Amount must be greater than zero.' }, 400);
    }
    if (!Number.isFinite(nextAdditionalCharges) || nextAdditionalCharges < 0) {
      return c.json({ error: 'Additional Charges cannot be negative.' }, 400);
    }
    if (oldMapped.entryType === 'Stamp Duty' && roundMoney(nextAmount - nextAdditionalCharges) <= 0) {
      return c.json({ error: 'Stamp Duty base amount must remain greater than zero.' }, 400);
    }
    if (!nextDesc) {
      return c.json({ error: 'Description cannot be empty.' }, 400);
    }

    if (nextRef) {
      const dupRef = await c.env.DB.prepare(
        `SELECT id FROM transactions WHERE reference_number = ? AND id != ? AND status != 'DELETED'`
      )
        .bind(nextRef, txId)
        .first<{ id: number }>();
      if (dupRef) {
        return c.json({ error: `Duplicate Reference Number "${nextRef}" on #${dupRef.id}.` }, 409);
      }
    }

    // Pre-validate running timeline with simulated updated transaction BEFORE mutating D1
    const activeTxs = await getAllActiveTransactions(c.env.DB);
    const simulatedActive = activeTxs.map((t) =>
      t.id === txId
        ? {
            ...t,
            txDate: nextDate,
            amount: nextAmount,
            additionalCharges: nextAdditionalCharges,
            description: nextDesc,
            otherChargesDescription: nextOtherDesc,
            paymentMethod: nextMethod,
            referenceNumber: nextRef,
            remarks: nextRemarks,
            status: 'CORRECTED' as const,
          }
        : t
    );
    const timelineCheck = validateOfficeCashBankRunningBalances(simulatedActive);
    if (!timelineCheck.ok) {
      return c.json({ error: timelineCheck.error }, 400);
    }

    const addChgNote =
      oldMapped.entryType === 'Stamp Duty' &&
      Math.abs((oldMapped.additionalCharges || 0) - nextAdditionalCharges) > 0.001
        ? `, Add'l Charges: ${oldMapped.additionalCharges || 0} → ${nextAdditionalCharges}`
        : '';
    const correctionSummary = `Reason: ${cleanReason} (Amount: ${oldMapped.amount} → ${nextAmount}${addChgNote}, Date: ${oldMapped.txDate} → ${nextDate})`;
    const actor = c.get('user')!.username;
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      `UPDATE transactions
       SET tx_date = ?, amount = ?, additional_charges = ?, description = ?, other_charges_description = ?,
           payment_method = ?, reference_number = ?, remarks = ?, status = 'CORRECTED',
           correction_details = ?, modified_by = ?, modified_at = ?
       WHERE id = ?`
    )
      .bind(
        nextDate,
        nextAmount,
        nextAdditionalCharges,
        nextDesc,
        nextOtherDesc,
        nextMethod,
        nextRef,
        nextRemarks,
        correctionSummary,
        actor,
        now,
        txId
      )
      .run();

    if (oldMapped.caseId) {
      await recomputeAndValidateCaseLedger(c.env.DB, oldMapped.caseId);
    }
    await syncDailyBalancesSnapshot(c.env.DB);

    const newRow = await c.env.DB.prepare('SELECT * FROM transactions WHERE id = ?')
      .bind(txId)
      .first<TxRow>();
    const newMapped = mapTxRow(newRow!);
    await writeAuditLog(c.env.DB, {
      entityType: 'TRANSACTION',
      entityId: String(txId),
      action: 'TRANSACTION_CORRECTED',
      oldValues: oldMapped,
      newValues: newMapped,
      performedBy: actor,
    });

    return c.json({ transaction: newMapped });
  });

  app.delete('/api/transactions/:id', requireAuth, requireAdmin, async (c) => {
    const txId = Number(c.req.param('id'));
    const existing = await c.env.DB.prepare('SELECT * FROM transactions WHERE id = ?')
      .bind(txId)
      .first<TxRow>();
    if (!existing) {
      return c.json({ error: 'Transaction not found.' }, 404);
    }

    const oldMapped = mapTxRow(existing);
    if (oldMapped.status === 'DELETED') {
      return c.json({ error: 'Transaction is already deleted.' }, 400);
    }
    if (oldMapped.caseId) {
      const linkedCase = await c.env.DB.prepare('SELECT case_status FROM cases WHERE case_id = ?')
        .bind(oldMapped.caseId)
        .first<{ case_status: string }>();
      if (
        linkedCase?.case_status === 'COMPLETED' &&
        oldMapped.paymentPurpose !== 'ADDITIONAL_EXPENSE'
      ) {
        return c.json(
          {
            error: `Transaction belongs to Completed case ${oldMapped.caseId} and is locked. An Administrator must perform an exceptional reopen on the case before voiding its original tax or grand total entries.`,
          },
          403
        );
      }
    }

    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const expectedModifiedAt = body?.expectedModifiedAt;
    const currentVersion = oldMapped.modifiedAt || oldMapped.createdAt;
    if (expectedModifiedAt && currentVersion !== expectedModifiedAt) {
      return c.json(
        { error: 'This transaction was modified elsewhere. Refresh the ledger before deleting.' },
        409
      );
    }

    const reason = String(body?.reason || c.req.query('reason') || 'Voided by Administrator').trim();

    // Pre-validate running timeline without this transaction BEFORE mutating D1
    const activeTxs = await getAllActiveTransactions(c.env.DB);
    const timelineCheck = validateOfficeCashBankRunningBalances(
      activeTxs.filter((t) => t.id !== txId)
    );
    if (!timelineCheck.ok) {
      return c.json({ error: timelineCheck.error }, 400);
    }

    const actor = c.get('user')!.username;
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      `UPDATE transactions
       SET status = 'DELETED',
           correction_details = ?,
           modified_by = ?,
           modified_at = ?
       WHERE id = ?`
    )
      .bind(`Soft Deleted: ${reason}`, actor, now, txId)
      .run();

    if (oldMapped.caseId) {
      await recomputeAndValidateCaseLedger(c.env.DB, oldMapped.caseId);
    }
    await syncDailyBalancesSnapshot(c.env.DB);

    const updatedRow = await c.env.DB.prepare('SELECT * FROM transactions WHERE id = ?')
      .bind(txId)
      .first<TxRow>();
    const newMapped = mapTxRow(updatedRow!);
    await writeAuditLog(c.env.DB, {
      entityType: 'TRANSACTION',
      entityId: String(txId),
      action: 'TRANSACTION_SOFT_DELETED',
      oldValues: oldMapped,
      newValues: newMapped,
      performedBy: actor,
    });

    return c.json({ transaction: newMapped });
  });

  // ---------------- DASHBOARD, FINANCIAL ACCOUNTS & REPORTS ----------------

  app.get('/api/dashboard', requireAuth, requirePermission('dashboard', 'View'), async (c) => {
    const targetDate = String(c.req.query('date') || todayISO()).trim();
    const user = c.get('user')!;
    const includeFinancials = hasFinancialAccess(user.permissions, user.role);

    const [txs, allTxsIncludingDeleted, caseRes, auditRes] = await Promise.all([
      getAllActiveTransactions(c.env.DB),
      getAllTransactions(c.env.DB, true),
      c.env.DB.prepare(
        `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id ORDER BY c.created_at DESC`
      ).all<CaseRow>(),
      c.env.DB.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 15').all<{
        id: number;
        entity_type: string;
        entity_id: string;
        action: string;
        old_values: string | null;
        new_values: string | null;
        performed_by: string;
        performed_at: string;
      }>(),
    ]);

    const caseRows = caseRes.results || [];
    const dailyBalance = computeDailyBalanceSummary(targetDate, txs);
    const balances = await computeGlobalAccountBalances(c.env.DB, undefined, txs, caseRows);
    const todaysTxs = allTxsIncludingDeleted.filter((t) => t.txDate === targetDate);

    const mappedCases = await mapCaseRows(c.env.DB, caseRows, true, txs);
    const clientOutstandingList = mappedCases
      .filter((cs) => cs.financials && cs.financials.clientBalance > 0)
      .map((cs) => ({
        clientId: cs.clientId,
        clientName: cs.clientName,
        caseId: cs.caseId,
        applicationId: cs.applicationId,
        grandTotal: cs.financials!.latestGrandTotal,
        originalClientPaid: cs.financials!.originalClientPaid,
        additionalClientExpenses: cs.financials!.additionalClientExpenses,
        additionalExpensePaid: cs.financials!.additionalExpensePaid,
        clientPaid: cs.financials!.clientPaid,
        clientBalance: cs.financials!.clientBalance,
      }));

    const recentActivities = (auditRes.results || []).map((a) => ({
      id: a.id,
      entityType: a.entity_type,
      entityId: a.entity_id,
      action: a.action,
      oldValues: a.old_values,
      newValues: a.new_values,
      performedBy: a.performed_by,
      performedAt: a.performed_at,
    }));

    return c.json({
      date: targetDate,
      financialsVisible: includeFinancials,
      kpis: includeFinancials
        ? {
            todaysTotalIncome: dailyBalance.totalReceipts,
            todaysTotalReceipts: dailyBalance.totalReceipts,
            todaysTotalExpenses: dailyBalance.totalPayments,
            previousDayClosing: dailyBalance.previousDayClosing,
            todaysClosingBalance: dailyBalance.closingBalance,
            totalClientOutstanding: balances.totalClientOutstanding,
            officeCashBalance: balances.officeCash,
            officeBankBalance: balances.officeBank,
            combinedCashBankBalance: roundMoney(balances.officeCash + balances.officeBank),
            ceoPayableBalance: balances.ceoPayable,
            managerPayableBalance: balances.managerPayable,
          }
        : null,
      dailyBalance: includeFinancials ? dailyBalance : null,
      clientOutstandingList: includeFinancials ? clientOutstandingList : [],
      todaysTransactions: includeFinancials ? todaysTxs : [],
      recentActivities,
    });
  });

  const handleDailyBalanceHistory = async (c: any) => {
    const user = c.get('user')!;
    if (!hasFinancialAccess(user.permissions, user.role)) {
      return c.json(
        { error: 'Financial permissions are required to view Daily Balance History.' },
        403
      );
    }

    const { days, currentClosingBalance } = await syncDailyBalancesSnapshot(c.env.DB);
    const balances = await computeGlobalAccountBalances(c.env.DB);

    return c.json({
      days,
      currentClosingBalance,
      currentCashBalance: balances.officeCash,
      currentBankBalance: balances.officeBank,
      combinedBalance: roundMoney(balances.officeCash + balances.officeBank),
    });
  };

  const handleDailyBalanceDetail = async (c: any) => {
    const user = c.get('user')!;
    if (!hasFinancialAccess(user.permissions, user.role)) {
      return c.json(
        { error: 'Financial permissions are required to view Daily Balance details.' },
        403
      );
    }

    const targetDate = String(c.req.param('date') || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      return c.json({ error: 'Valid Date (YYYY-MM-DD) is required.' }, 400);
    }

    const [active, allTxs] = await Promise.all([
      getAllActiveTransactions(c.env.DB),
      getAllTransactions(c.env.DB, true),
    ]);
    const dailyBalance = computeDailyBalanceSummary(targetDate, active);
    const transactions = allTxs.filter((t) => t.txDate === targetDate);

    return c.json({
      date: targetDate,
      dailyBalance,
      transactions,
    });
  };

  app.get(
    '/api/dashboard/daily-history',
    requireAuth,
    requirePermission('dashboard', 'View'),
    handleDailyBalanceHistory
  );
  app.get(
    '/api/dashboard/daily-history/:date',
    requireAuth,
    requirePermission('dashboard', 'View'),
    handleDailyBalanceDetail
  );
  app.get(
    '/api/dashboard/gain-history',
    requireAuth,
    requirePermission('dashboard', 'View'),
    handleDailyBalanceHistory
  );
  app.get(
    '/api/dashboard/gain-history/:date',
    requireAuth,
    requirePermission('dashboard', 'View'),
    handleDailyBalanceDetail
  );

  app.get(
    '/api/financial-accounts',
    requireAuth,
    requirePermission('financialAccounts', 'View'),
    async (c) => {
      const [activeTxs, txsDesc, caseRes, fySetting] = await Promise.all([
        getAllActiveTransactions(c.env.DB),
        getAllTransactions(c.env.DB, false),
        c.env.DB.prepare(
          `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id ORDER BY c.created_at DESC`
        ).all<CaseRow>(),
        c.env.DB.prepare('SELECT value FROM settings WHERE key = ?')
          .bind('financial_year_closing_date')
          .first<{ value: string }>(),
      ]);

      const caseRows = caseRes.results || [];
      const balances = await computeGlobalAccountBalances(c.env.DB, undefined, activeTxs, caseRows);
      const mappedCases = await mapCaseRows(c.env.DB, caseRows, true, activeTxs);
      const caseLedgers = mappedCases.map((cs) => ({
        caseId: cs.caseId,
        applicationId: cs.applicationId,
        clientId: cs.clientId,
        clientName: cs.clientName,
        mouza: cs.mouza,
        grandTotal: cs.financials!.latestGrandTotal,
        originalClientPaid: cs.financials!.originalClientPaid,
        additionalClientExpenses: cs.financials!.additionalClientExpenses,
        additionalExpensePaid: cs.financials!.additionalExpensePaid,
        clientPaid: cs.financials!.clientPaid,
        expensesPaidByOffice: cs.financials!.totalExpensesPaid,
        companyProfit: cs.financials!.companyProfit,
        clientBalance: cs.financials!.clientBalance,
      }));

      return c.json({
        balances,
        caseLedgers,
        financialYearClosingDate: fySetting?.value || '2027-06-30',
        ceoLedger: txsDesc.filter(
          (t) =>
            t.entryType === 'CEO Funds Received' ||
            t.entryType === 'CEO Repayment' ||
            t.paidBy === 'CEO Account' ||
            t.companyAccountType === 'CEO Account'
        ),
        depositToCeoLedger: txsDesc.filter((t) => t.entryType === 'Deposit to CEO'),
        managerLedger: txsDesc.filter(
          (t) =>
            t.entryType === 'Manager Funds Received' ||
            t.entryType === 'Manager Repayment' ||
            t.paidBy === 'Manager Account' ||
            t.companyAccountType === 'Manager Account'
        ),
        officeCashBankLedger: txsDesc.filter(
          (t) => t.paymentMethod === 'Cash' || t.paymentMethod === 'Bank' || t.direction === 'TRANSFER'
        ),
      });
    }
  );

  // ---------------- PRINTABLE REPORTS ----------------

  app.get('/api/reports/daily', requireAuth, requirePermission('reports', 'View'), async (c) => {
    const targetDate = String(c.req.query('date') || todayISO()).trim();
    const [allActive, allIncludingCorrectedAndDeleted, companyInfo] = await Promise.all([
      getAllActiveTransactions(c.env.DB),
      getAllTransactions(c.env.DB, true),
      getCompanyInfo(c.env.DB),
    ]);

    const activeForDate = allActive.filter((t) => t.txDate === targetDate);
    const dailyBalance = computeDailyBalanceSummary(targetDate, allActive);

    const incomeItems = activeForDate.filter(
      (t) => t.direction === 'INCOME' && !isNonCompanyFundingIncome(t.entryType)
    );
    const clientFundsReceived = incomeItems.filter((t) => t.entryType === 'Client Payment');
    const companyIncome = incomeItems.filter((t) => t.entryType !== 'Client Payment');

    const expenseItems = activeForDate.filter(
      (t) => t.direction === 'EXPENSE' && getOfficeExpensePortion(t) > 0
    );
    const depositToCeoItems = expenseItems.filter((t) => t.entryType === 'Deposit to CEO');

    const categoryTotalsMap = new Map<string, { category: string; count: number; total: number }>();
    for (const cat of EXPENSE_CATEGORY_ORDER) {
      categoryTotalsMap.set(cat, { category: cat, count: 0, total: 0 });
    }
    for (const tx of expenseItems) {
      const amt = getOfficeExpensePortion(tx);
      const existing = categoryTotalsMap.get(tx.entryType);
      if (existing) {
        existing.count += 1;
        existing.total = roundMoney(existing.total + amt);
      } else {
        categoryTotalsMap.set(tx.entryType, { category: tx.entryType, count: 1, total: amt });
      }
    }
    const expenseCategoryTotals = Array.from(categoryTotalsMap.values());

    const officeExpenses = expenseItems.filter(
      (t) =>
        t.entryType === 'Office Expense' ||
        t.entryType === 'Other Expense' ||
        t.entryType === 'Filer Fee'
    );
    const taxesAndFeesPaid = expenseItems.filter((t) =>
      [
        'Gain Tax',
        'Advance Tax',
        'Stamp Duty',
        'Registration Fee',
        'Application Fee',
        'Verification Fee',
        'Other Charges',
      ].includes(t.entryType)
    );

    const ceoActivity = activeForDate.filter(
      (t) =>
        t.entryType === 'CEO Funds Received' ||
        t.entryType === 'CEO Repayment' ||
        t.paidBy === 'CEO Account' ||
        t.companyAccountType === 'CEO Account'
    );
    const managerActivity = activeForDate.filter(
      (t) =>
        t.entryType === 'Manager Funds Received' ||
        t.entryType === 'Manager Repayment' ||
        t.paidBy === 'Manager Account' ||
        t.companyAccountType === 'Manager Account'
    );
    const internalTransfers = activeForDate.filter((t) => t.direction === 'TRANSFER');

    const todayIncomeTotal = roundMoney(incomeItems.reduce((s, t) => s + t.amount, 0));
    const todayExpensesTotal = roundMoney(
      expenseItems.reduce((s, t) => s + getOfficeExpensePortion(t), 0)
    );
    const depositToCeoTotal = roundMoney(
      depositToCeoItems.reduce((s, t) => s + getOfficeExpensePortion(t), 0)
    );

    return c.json({
      date: targetDate,
      companyInfo,
      dailyBalance,
      dailyFinancialReceipt: {
        incomeItems,
        expenseItems,
        expenseCategoryTotals,
        depositToCeoItems,
        clientFundsReceived,
        companyIncome,
        officeExpenses,
        taxesAndFeesPaid,
        ceoActivity,
        managerActivity,
        internalTransfers,
        totals: {
          previousClosing: dailyBalance.previousDayClosing,
          todayIncomeTotal,
          todayExpensesTotal,
          todayClosing: dailyBalance.closingBalance,
          depositToCeoTotal,
          clientFundsReceivedTotal: roundMoney(
            clientFundsReceived.reduce((s, t) => s + t.amount, 0)
          ),
          companyIncomeTotal: roundMoney(companyIncome.reduce((s, t) => s + t.amount, 0)),
          officeExpensesTotal: roundMoney(
            officeExpenses.reduce((s, t) => s + getOfficeExpensePortion(t), 0)
          ),
          taxesAndFeesPaidTotal: roundMoney(
            taxesAndFeesPaid.reduce((s, t) => s + getOfficeExpensePortion(t), 0)
          ),
        },
      },
      dailyReportTransactions: allIncludingCorrectedAndDeleted.filter((t) => t.txDate === targetDate),
    });
  });

  app.get(
    '/api/reports/client-outstanding',
    requireAuth,
    requirePermission('reports', 'View'),
    async (c) => {
      const targetDate = String(c.req.query('date') || todayISO()).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
        return c.json({ error: 'Valid Date (YYYY-MM-DD) is required.' }, 400);
      }

      const [allActive, caseRes, clientRes, companyInfo] = await Promise.all([
        getAllActiveTransactions(c.env.DB),
        c.env.DB.prepare(
          `SELECT c.*, cl.client_name, cl.contact_number
           FROM cases c
           JOIN clients cl ON c.client_id = cl.client_id
           ORDER BY cl.client_name ASC, c.created_at ASC`
        ).all<CaseRow & { contact_number?: string }>(),
        c.env.DB.prepare('SELECT client_id, client_name, contact_number FROM clients').all<ClientRow>(),
        getCompanyInfo(c.env.DB),
      ]);

      const clientDirectory: Record<string, { clientName: string; contactNumber: string }> = {};
      for (const cl of clientRes.results || []) {
        clientDirectory[cl.client_id] = {
          clientName: cl.client_name,
          contactNumber: cl.contact_number,
        };
      }

      const mappedInput = (caseRes.results || []).map((row) => ({
        caseId: row.case_id,
        applicationId: row.application_id,
        clientId: row.client_id,
        clientName: row.client_name || '',
        contactNumber: row.contact_number || '',
        mouza: row.mouza,
        caseStatus: row.case_status === 'COMPLETED' ? ('COMPLETED' as const) : ('OPEN' as const),
        createdAt: row.created_at,
        completedAt: row.completed_at || '',
        sellerGainTax: row.seller_gain_tax,
        purchaserAdvanceTax: row.purchaser_advance_tax,
        stampDuty: row.stamp_duty,
        registrationFee: row.registration_fee,
        applicationFee: row.application_fee,
        verificationFee: row.verification_fee,
        otherCharges: row.other_charges,
        originalGrandTotal: row.original_grand_total,
        budgetedOptionalFees:
          row.budgeted_optional_fees != null
            ? roundMoney(row.budgeted_optional_fees)
            : roundMoney(
                Math.max(
                  0,
                  row.original_grand_total -
                    row.seller_gain_tax -
                    row.purchaser_advance_tax -
                    row.stamp_duty
                )
              ),
      }));

      const report = computeClientOutstandingReceipt({
        asOfDate: targetDate,
        utcToday: todayISO(),
        cases: mappedInput,
        transactions: allActive,
        clientDirectory,
      });

      return c.json({
        date: targetDate,
        companyInfo,
        clients: report.clients,
        overallTotals: report.overallTotals,
      });
    }
  );

  // ---------------- SETTINGS, AUDIT LOG & BACKUP/RESTORE ----------------

  app.get('/api/settings', requireAuth, requirePermission('settings', 'View'), async (c) => {
    const user = c.get('user')!;
    if (user.role === 'ADMIN') {
      await ensureDailyBackup(c.env.DB);
    }
    const [fy, auditRes, companyInfo, systemSettings, backups] = await Promise.all([
      c.env.DB.prepare('SELECT value, updated_by, updated_at FROM settings WHERE key = ?')
        .bind('financial_year_closing_date')
        .first<{ value: string; updated_by: string; updated_at: string }>(),
      c.env.DB.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 250').all<{
        id: number;
        entity_type: string;
        entity_id: string;
        action: string;
        old_values: string | null;
        new_values: string | null;
        performed_by: string;
        performed_at: string;
      }>(),
      getCompanyInfo(c.env.DB),
      getSystemSettings(c.env.DB),
      user.role === 'ADMIN' ? listBackups(c.env.DB) : Promise.resolve([]),
    ]);

    const q = String(c.req.query('q') || '').trim().toLowerCase();
    const entityType = String(c.req.query('entityType') || '').trim();

    let auditRows = auditRes.results || [];
    if (entityType) {
      auditRows = auditRows.filter((a) => a.entity_type === entityType);
    }
    if (q) {
      auditRows = auditRows.filter(
        (a) =>
          a.action.toLowerCase().includes(q) ||
          a.entity_type.toLowerCase().includes(q) ||
          a.entity_id.toLowerCase().includes(q) ||
          a.performed_by.toLowerCase().includes(q) ||
          (a.old_values || '').toLowerCase().includes(q) ||
          (a.new_values || '').toLowerCase().includes(q)
      );
    }

    const auditLogs = auditRows.map((a) => ({
      id: a.id,
      entityType: a.entity_type,
      entityId: a.entity_id,
      action: a.action,
      oldValues: a.old_values,
      newValues: a.new_values,
      performedBy: a.performed_by,
      performedAt: a.performed_at,
    }));

    return c.json({
      financialYearClosingDate: fy?.value || '2027-06-30',
      updatedBy: fy?.updated_by || 'SYSTEM',
      updatedAt: fy?.updated_at || '',
      companyInfo,
      systemSettings,
      auditLogs,
      backups,
    });
  });

  app.put('/api/settings/financial-year', requireAuth, requireAdmin, async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const cleanDate = String(body?.closingDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      return c.json({ error: 'Financial year closing date must be YYYY-MM-DD.' }, 400);
    }

    const prev = await c.env.DB.prepare('SELECT value FROM settings WHERE key = ?')
      .bind('financial_year_closing_date')
      .first<{ value: string }>();
    const now = new Date().toISOString();
    const actor = c.get('user')!.username;

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO settings (key, value, updated_by, updated_at)
         VALUES ('financial_year_closing_date', ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      ).bind(cleanDate, actor, now),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'SETTINGS',
        entityId: 'financial_year_closing_date',
        action: 'FINANCIAL_YEAR_CLOSING_DATE_UPDATED',
        oldValues: { closingDate: prev?.value },
        newValues: { closingDate: cleanDate },
        performedBy: actor,
      }),
    ]);

    return c.json({ financialYearClosingDate: cleanDate });
  });

  app.put('/api/settings/company', requireAuth, requireAdmin, async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { companyName, registrationNumber, address, phone, email } = body || {};
    const cleanName = String(companyName || '').trim();
    if (!cleanName) {
      return c.json({ error: 'Company Name is required.' }, 400);
    }

    const prev = await getCompanyInfo(c.env.DB);
    const next: CompanyInfo = {
      companyName: cleanName,
      registrationNumber: String(registrationNumber || '').trim(),
      address: String(address || '').trim(),
      phone: String(phone || '').trim(),
      email: String(email || '').trim(),
    };
    const now = new Date().toISOString();
    const actor = c.get('user')!.username;

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO settings (key, value, updated_by, updated_at)
         VALUES ('company_info', ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      ).bind(JSON.stringify(next), actor, now),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'SETTINGS',
        entityId: 'company_info',
        action: 'COMPANY_INFO_UPDATED',
        oldValues: prev,
        newValues: next,
        performedBy: actor,
      }),
    ]);

    return c.json({ companyInfo: next });
  });

  app.put('/api/settings/system', requireAuth, requireAdmin, async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { currencyLabel, singleSessionPerUser, dailyAutoBackup } = body || {};
    const prev = await getSystemSettings(c.env.DB);
    const next: SystemSettings = {
      currencyLabel: String(currencyLabel || prev.currencyLabel || 'PKR').trim() || 'PKR',
      inactivityTimeoutMinutes: 2,
      singleSessionPerUser:
        typeof singleSessionPerUser === 'boolean' ? singleSessionPerUser : prev.singleSessionPerUser,
      dailyAutoBackup:
        typeof dailyAutoBackup === 'boolean' ? dailyAutoBackup : prev.dailyAutoBackup,
    };
    const now = new Date().toISOString();
    const actor = c.get('user')!.username;

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO settings (key, value, updated_by, updated_at)
         VALUES ('system_settings', ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      ).bind(JSON.stringify(next), actor, now),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'SETTINGS',
        entityId: 'system_settings',
        action: 'SYSTEM_SETTINGS_UPDATED',
        oldValues: prev,
        newValues: next,
        performedBy: actor,
      }),
    ]);

    return c.json({ systemSettings: next });
  });

  app.post('/api/settings/change-password', requireAuth, async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { currentPassword, newPassword, confirmPassword } = body || {};
    if (!currentPassword || !newPassword || !confirmPassword) {
      return c.json(
        { error: 'Current password, new password, and confirmation are required.' },
        400
      );
    }
    if (String(newPassword).length < 6) {
      return c.json({ error: 'New password must be at least 6 characters.' }, 400);
    }
    if (String(newPassword) !== String(confirmPassword)) {
      return c.json({ error: 'New password and confirmation do not match.' }, 400);
    }

    const row = await c.env.DB.prepare('SELECT id, username, password_hash FROM users WHERE id = ?')
      .bind(c.get('user')!.id)
      .first<{ id: number; username: string; password_hash: string }>();

    if (!row || !(await verifySecret(String(currentPassword), row.password_hash))) {
      return c.json({ error: 'Current password is incorrect.' }, 401);
    }

    const now = new Date().toISOString();
    const newHash = await hashSecret(String(newPassword));
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(
        newHash,
        now,
        row.id
      ),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'USER',
        entityId: row.username,
        action: 'OWN_PASSWORD_CHANGED',
        performedBy: row.username,
      }),
    ]);

    return c.json({ message: 'Your password has been updated successfully.' });
  });

  app.get('/api/settings/backups', requireAuth, requireAdmin, async (c) => {
    return c.json({ backups: await listBackups(c.env.DB) });
  });

  app.post('/api/settings/backups', requireAuth, requireAdmin, async (c) => {
    try {
      const backup = await createDatabaseBackup(c.env.DB, 'MANUAL', c.get('user')!.username);
      return c.json({ backup, backups: await listBackups(c.env.DB) }, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to create backup.' },
        500
      );
    }
  });

  app.get('/api/settings/backups/:filename/download', requireAuth, requireAdmin, async (c) => {
    try {
      const filename = String(c.req.param('filename') || '').trim();
      const { filename: cleanName, payloadJson } = await getBackupDownloadPayload(c.env.DB, filename);
      return new Response(payloadJson, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="${cleanName}"`,
        },
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Backup not found.' }, 404);
    }
  });

  app.post('/api/settings/backups/:filename/restore', requireAuth, requireAdmin, async (c) => {
    try {
      const filename = String(c.req.param('filename') || '').trim();
      await restoreFromBackupFilename(
        c.env.DB,
        filename,
        c.get('user')!.username,
        c.get('sessionTokenHash')
      );
      return c.json({
        message: `Database restored successfully from ${filename}. A safety pre-restore backup was saved.`,
        backups: await listBackups(c.env.DB),
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Restore failed.' }, 400);
    }
  });

  app.post('/api/settings/backups/upload-restore', requireAuth, requireAdmin, async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { filename, base64Data } = body || {};
    if (!base64Data || typeof base64Data !== 'string') {
      return c.json({ error: 'Backup file data is required.' }, 400);
    }
    try {
      await restoreUploadedBackupBase64(
        c.env.DB,
        base64Data,
        String(filename || 'uploaded.json'),
        c.get('user')!.username,
        c.get('sessionTokenHash')
      );
      return c.json({
        message: `Database restored successfully from uploaded file (${filename || 'backup.json'}).`,
        backups: await listBackups(c.env.DB),
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Uploaded backup restore failed.' },
        400
      );
    }
  });
}
