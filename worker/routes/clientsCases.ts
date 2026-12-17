import { Hono } from 'hono';
import {
  calculateCaseValuation,
  calculatePropertyChangeImpact,
  formatCNICDisplay,
  formatMobileDisplay,
  hasFinancialAccess,
  isValidCNIC,
  isValidPakistaniMobile,
  normalizeDigits,
  roundMoney,
} from '../../src/shared/financialEngine.ts';
import {
  hasModulePermission,
  prepareAuditLogStmt,
  requireAdmin,
  requireAuth,
  requirePermission,
  writeAuditLog,
} from '../auth.ts';
import {
  decryptClientSecret,
  encryptClientSecret,
  resolveClientEncryptionSecret,
} from '../crypto.ts';
import {
  generateNextCaseId,
  getCasePropertyHistory,
  mapCaseRow,
  mapCaseRows,
  mapClientRow,
  mapTxRow,
} from '../ledgerService.ts';
import type { AppEnv, CaseRow, ClientRow, TxRow } from '../types.ts';

export function registerClientAndCaseRoutes(app: Hono<AppEnv>): void {
  // ---------------- CLIENT MANAGEMENT ROUTES ----------------

  app.get('/api/clients', requireAuth, async (c) => {
    const user = c.get('user')!;
    const canViewClients =
      hasModulePermission(user, 'clientProfiles', 'View') ||
      hasModulePermission(user, 'accounts', 'Add') ||
      hasModulePermission(user, 'addCase', 'Add');

    if (!canViewClients) {
      return c.json({ error: 'Access denied to Client Profiles.' }, 403);
    }

    const query = String(c.req.query('q') || '').trim();
    let rows: Array<ClientRow & { case_count: number }>;

    if (query) {
      const like = `%${query}%`;
      const { results } = await c.env.DB.prepare(
        `SELECT DISTINCT cl.*,
           (SELECT COUNT(*) FROM cases cs2 WHERE cs2.client_id = cl.client_id) AS case_count
         FROM clients cl
         LEFT JOIN cases cs ON cs.client_id = cl.client_id
         WHERE cl.client_id LIKE ?
            OR cl.client_name LIKE ?
            OR cs.case_id LIKE ?
            OR cs.application_id LIKE ?
         ORDER BY cl.created_at DESC`
      )
        .bind(like, like, like, like)
        .all<ClientRow & { case_count: number }>();
      rows = results || [];
    } else {
      const { results } = await c.env.DB.prepare(
        `SELECT cl.*,
           (SELECT COUNT(*) FROM cases cs WHERE cs.client_id = cl.client_id) AS case_count
         FROM clients cl
         ORDER BY cl.created_at DESC`
      ).all<ClientRow & { case_count: number }>();
      rows = results || [];
    }

    const clients = rows.map((r) => ({
      ...mapClientRow(r),
      caseCount: Number(r.case_count || 0),
    }));

    return c.json({ clients });
  });

  app.post('/api/clients', requireAuth, requirePermission('addClient', 'Add'), async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { clientId, clientName, contactNumber, address, remarks, externalPassword, password } =
      body || {};
    const cleanId = formatCNICDisplay(String(clientId || '').trim());
    const cleanName = String(clientName || '').trim();
    const cleanContact = formatMobileDisplay(String(contactNumber || '').trim());
    const cleanAddress = String(address || '').trim();
    const cleanRemarks = String(remarks || '').trim();
    const rawPassword =
      typeof externalPassword === 'string'
        ? externalPassword
        : typeof password === 'string'
          ? password
          : '';

    if (!isValidCNIC(cleanId)) {
      return c.json(
        { error: 'Client ID must be a valid 13-digit Pakistani CNIC (XXXXX-XXXXXXX-X).' },
        400
      );
    }
    if (!rawPassword.trim()) {
      return c.json({ error: 'Password is required when creating a Client Profile.' }, 400);
    }
    if (!isValidPakistaniMobile(cleanContact)) {
      return c.json(
        { error: 'Contact Number must be a valid Pakistani mobile number (03XX-XXXXXXX).' },
        400
      );
    }
    if (!cleanName || !cleanAddress) {
      return c.json({ error: 'Client Name, Contact Number, and Address are required.' }, 400);
    }

    const existing = await c.env.DB.prepare('SELECT client_id FROM clients WHERE client_id = ?')
      .bind(cleanId)
      .first<{ client_id: string }>();
    if (existing) {
      return c.json({ error: `A Client Profile with CNIC ${cleanId} already exists.` }, 409);
    }

    const masterSecret = await resolveClientEncryptionSecret(c.env.DB, c.env.CLIENT_SECRET_KEY);
    const encPassword = await encryptClientSecret(rawPassword, masterSecret);

    const now = new Date().toISOString();
    const actor = c.get('user')!.username;

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO clients (client_id, client_name, contact_number, address, remarks, external_password_enc, created_by, created_at, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        cleanId,
        cleanName,
        cleanContact,
        cleanAddress,
        cleanRemarks,
        encPassword,
        actor,
        now,
        actor,
        now
      ),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'CLIENT',
        entityId: cleanId,
        action: 'CLIENT_CREATED',
        newValues: {
          clientId: cleanId,
          clientName: cleanName,
          contactNumber: cleanContact,
          passwordConfigured: true,
        },
        performedBy: actor,
      }),
    ]);

    const created = await c.env.DB.prepare('SELECT * FROM clients WHERE client_id = ?')
      .bind(cleanId)
      .first<ClientRow>();
    return c.json({ client: mapClientRow(created!, rawPassword) }, 201);
  });

  app.get('/api/clients/:clientId', requireAuth, async (c) => {
    const user = c.get('user')!;
    const canViewProfile =
      hasModulePermission(user, 'clientProfiles', 'View') ||
      hasModulePermission(user, 'accounts', 'Add') ||
      hasModulePermission(user, 'caseAccess', 'View');
    if (!canViewProfile) {
      return c.json({ error: 'Access denied to Client Profile.' }, 403);
    }

    const clientId = String(c.req.param('clientId') || '').trim();
    const clientRow = await c.env.DB.prepare('SELECT * FROM clients WHERE client_id = ?')
      .bind(clientId)
      .first<ClientRow>();
    if (!clientRow) {
      return c.json({ error: 'Client profile not found.' }, 404);
    }

    const canViewCases =
      hasModulePermission(user, 'caseAccess', 'View') ||
      hasModulePermission(user, 'clientProfiles', 'View') ||
      hasModulePermission(user, 'accounts', 'Add');
    const includeFinancials = hasFinancialAccess(user.permissions, user.role);

    const canViewExternalPassword =
      user.role === 'ADMIN' ||
      hasModulePermission(user, 'clientProfiles', 'View') ||
      hasModulePermission(user, 'addClient', 'Add');
    let decryptedExternalPassword: string | undefined;
    if (canViewExternalPassword) {
      if (clientRow.external_password_enc) {
        const masterSecret = await resolveClientEncryptionSecret(
          c.env.DB,
          c.env.CLIENT_SECRET_KEY
        );
        decryptedExternalPassword = await decryptClientSecret(
          clientRow.external_password_enc,
          masterSecret
        );
      } else {
        decryptedExternalPassword = '';
      }
    }

    let cases: Awaited<ReturnType<typeof mapCaseRows>> = [];
    if (canViewCases) {
      const { results } = await c.env.DB.prepare(
        `SELECT c.*, cl.client_name
         FROM cases c
         JOIN clients cl ON c.client_id = cl.client_id
         WHERE c.client_id = ?
         ORDER BY c.created_at DESC`
      )
        .bind(clientId)
        .all<CaseRow>();
      cases = await mapCaseRows(c.env.DB, results || [], includeFinancials);
    }

    return c.json({
      client: mapClientRow(clientRow, decryptedExternalPassword),
      cases,
      financialsVisible: includeFinancials,
    });
  });

  app.patch('/api/clients/:clientId', requireAuth, async (c) => {
    const user = c.get('user')!;
    const canEditClient =
      user.role === 'ADMIN' ||
      hasModulePermission(user, 'addClient', 'Add') ||
      hasModulePermission(user, 'clientProfiles', 'Add');
    if (!canEditClient) {
      return c.json({ error: 'Not authorized to edit Client Profiles.' }, 403);
    }

    const currentClientId = String(c.req.param('clientId') || '').trim();
    const existing = await c.env.DB.prepare('SELECT * FROM clients WHERE client_id = ?')
      .bind(currentClientId)
      .first<ClientRow>();
    if (!existing) {
      return c.json({ error: 'Client profile not found.' }, 404);
    }

    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const expectedUpdatedAt = body?.expectedUpdatedAt;
    if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
      return c.json(
        { error: 'Client profile was modified in another session. Please reload before saving.' },
        409
      );
    }

    const nextIdRaw = body?.clientId !== undefined ? String(body.clientId) : existing.client_id;
    const nextClientId = formatCNICDisplay(nextIdRaw.trim());
    const nextName = String(body?.clientName ?? '').trim();
    const nextContact = formatMobileDisplay(String(body?.contactNumber ?? '').trim());
    const nextAddress = String(body?.address ?? '').trim();
    const nextRemarks = String(body?.remarks ?? '').trim();

    if (!isValidCNIC(nextClientId)) {
      return c.json(
        { error: 'CNIC must contain exactly 13 numeric digits formatted as XXXXX-XXXXXXX-X.' },
        400
      );
    }
    if (!isValidPakistaniMobile(nextContact)) {
      return c.json(
        {
          error:
            'Mobile Number must contain exactly 11 numeric digits starting with 03 (03XX-XXXXXXX).',
        },
        400
      );
    }
    if (!nextName || !nextAddress) {
      return c.json({ error: 'Client Name, Mobile Number, and Address are required.' }, 400);
    }

    const hasIncomingPasswordField =
      body?.externalPassword !== undefined || body?.password !== undefined;
    const incomingPasswordRaw =
      body?.externalPassword !== undefined
        ? String(body.externalPassword)
        : body?.password !== undefined
          ? String(body.password)
          : undefined;

    let nextEncryptedPassword = existing.external_password_enc ?? null;
    let passwordUpdated = false;
    let plainPasswordForResponse: string | undefined;

    const masterSecret = await resolveClientEncryptionSecret(c.env.DB, c.env.CLIENT_SECRET_KEY);
    if (hasIncomingPasswordField && incomingPasswordRaw !== undefined) {
      if (incomingPasswordRaw.trim()) {
        const previousPlain = existing.external_password_enc
          ? await decryptClientSecret(existing.external_password_enc, masterSecret)
          : '';
        if (incomingPasswordRaw !== previousPlain) {
          nextEncryptedPassword = await encryptClientSecret(incomingPasswordRaw, masterSecret);
          passwordUpdated = true;
        }
        plainPasswordForResponse = incomingPasswordRaw;
      } else if (existing.external_password_enc) {
        return c.json({ error: 'Client Password cannot be blank.' }, 400);
      } else {
        plainPasswordForResponse = '';
      }
    } else if (existing.external_password_enc) {
      plainPasswordForResponse = await decryptClientSecret(
        existing.external_password_enc,
        masterSecret
      );
    } else {
      plainPasswordForResponse = '';
    }

    const idChanged = nextClientId !== existing.client_id;
    if (idChanged) {
      const duplicate = await c.env.DB.prepare('SELECT client_id FROM clients WHERE client_id = ?')
        .bind(nextClientId)
        .first<{ client_id: string }>();
      if (duplicate) {
        return c.json({ error: `A Client Profile with CNIC ${nextClientId} already exists.` }, 409);
      }
    }

    const actor = user.username;
    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [];

    if (idChanged) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO clients (client_id, client_name, contact_number, address, remarks, external_password_enc, created_by, created_at, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          nextClientId,
          nextName,
          nextContact,
          nextAddress,
          nextRemarks,
          nextEncryptedPassword,
          existing.created_by,
          existing.created_at,
          actor,
          now
        ),
        c.env.DB.prepare('UPDATE cases SET client_id = ? WHERE client_id = ?').bind(
          nextClientId,
          existing.client_id
        ),
        c.env.DB.prepare('UPDATE transactions SET client_id = ? WHERE client_id = ?').bind(
          nextClientId,
          existing.client_id
        ),
        c.env.DB.prepare('DELETE FROM clients WHERE client_id = ?').bind(existing.client_id)
      );
    } else {
      stmts.push(
        c.env.DB.prepare(
          `UPDATE clients
           SET client_name = ?, contact_number = ?, address = ?, remarks = ?, external_password_enc = ?, updated_by = ?, updated_at = ?
           WHERE client_id = ?`
        ).bind(
          nextName,
          nextContact,
          nextAddress,
          nextRemarks,
          nextEncryptedPassword,
          actor,
          now,
          existing.client_id
        )
      );
    }

    stmts.push(
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'CLIENT',
        entityId: nextClientId,
        action: 'CLIENT_UPDATED',
        oldValues: {
          clientId: existing.client_id,
          clientName: existing.client_name,
          contactNumber: existing.contact_number,
          address: existing.address,
          remarks: existing.remarks || '',
          passwordConfigured: Boolean(existing.external_password_enc),
        },
        newValues: {
          clientId: nextClientId,
          clientName: nextName,
          contactNumber: nextContact,
          address: nextAddress,
          remarks: nextRemarks,
          passwordConfigured: Boolean(nextEncryptedPassword),
          passwordUpdated,
        },
        performedBy: actor,
      })
    );

    await c.env.DB.batch(stmts);

    const updatedRow = await c.env.DB.prepare('SELECT * FROM clients WHERE client_id = ?')
      .bind(nextClientId)
      .first<ClientRow>();
    return c.json({ client: mapClientRow(updatedRow!, plainPasswordForResponse) });
  });

  // ---------------- CASE MANAGEMENT ROUTES ----------------

  app.get('/api/cases', requireAuth, async (c) => {
    const user = c.get('user')!;
    const canViewCases =
      hasModulePermission(user, 'caseAccess', 'View') ||
      hasModulePermission(user, 'accounts', 'Add') ||
      hasModulePermission(user, 'reports', 'View') ||
      hasModulePermission(user, 'financialAccounts', 'View');

    if (!canViewCases) {
      return c.json({ error: 'Access denied to Cases.' }, 403);
    }

    const q = String(c.req.query('q') || '').trim();
    const clientId = String(c.req.query('clientId') || '').trim();
    const includeFinancials = hasFinancialAccess(user.permissions, user.role);

    let rows: CaseRow[] = [];
    if (clientId) {
      const { results } = await c.env.DB.prepare(
        `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.client_id = ? ORDER BY c.created_at DESC`
      )
        .bind(clientId)
        .all<CaseRow>();
      rows = results || [];
    } else if (q) {
      const like = `%${q}%`;
      const digitsQ = normalizeDigits(q);
      const digitsLike = digitsQ ? `%${digitsQ}%` : like;
      const { results } = await c.env.DB.prepare(
        `SELECT c.*, cl.client_name
         FROM cases c
         JOIN clients cl ON c.client_id = cl.client_id
         WHERE c.case_id LIKE ?
            OR c.application_id LIKE ?
            OR c.client_id LIKE ?
            OR cl.client_name LIKE ?
            OR c.reference_name LIKE ?
            OR c.reference_mobile LIKE ?
            OR c.seller_name LIKE ?
            OR c.seller_cnic LIKE ?
            OR c.seller_mobile LIKE ?
            OR c.seller_relation LIKE ?
            OR c.seller_address LIKE ?
            OR c.purchaser_name LIKE ?
            OR c.purchaser_cnic LIKE ?
            OR c.purchaser_mobile LIKE ?
            OR c.purchaser_relation LIKE ?
            OR c.purchaser_address LIKE ?
         ORDER BY c.created_at DESC`
      )
        .bind(
          like,
          like,
          like,
          like,
          like,
          digitsLike,
          like,
          digitsLike,
          digitsLike,
          like,
          like,
          like,
          digitsLike,
          digitsLike,
          like,
          like
        )
        .all<CaseRow>();
      rows = results || [];
    } else {
      const { results } = await c.env.DB.prepare(
        `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id ORDER BY c.created_at DESC`
      ).all<CaseRow>();
      rows = results || [];
    }

    const cases = await mapCaseRows(c.env.DB, rows, includeFinancials);
    return c.json({ cases, financialsVisible: includeFinancials });
  });

  app.post('/api/cases', requireAuth, requirePermission('addCase', 'Add'), async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const {
      applicationId,
      clientId,
      referenceName,
      referenceMobile,
      sellerName,
      sellerCnic,
      sellerMobile,
      sellerRelation,
      sellerAddress,
      purchaserName,
      purchaserCnic,
      purchaserMobile,
      purchaserRelation,
      purchaserAddress,
      mouza,
      ratePerMarla,
      totalLand,
      sellerStatus,
      purchaserStatus,
      registrationFee,
      applicationFee,
      verificationFee,
      otherCharges,
      otherChargesDescription,
      sellerGainTaxPsid,
      purchaserAdvanceTaxPsid,
      stampDutyNumber,
    } = body || {};

    const cleanAppId = String(applicationId || '').trim();
    const cleanClientId = String(clientId || '').trim();
    const cleanRefName = String(referenceName || '').trim();
    const cleanRefMobile = String(referenceMobile || '').trim();
    const cleanSellerName = String(sellerName || '').trim();
    const cleanSellerCnic = String(sellerCnic || '').trim();
    const cleanSellerMobile = String(sellerMobile || '').trim();
    const cleanSellerRelation = String(sellerRelation || '').trim();
    const cleanSellerAddress = String(sellerAddress || '').trim();
    const cleanPurchaserName = String(purchaserName || '').trim();
    const cleanPurchaserCnic = String(purchaserCnic || '').trim();
    const cleanPurchaserMobile = String(purchaserMobile || '').trim();
    const cleanPurchaserRelation = String(purchaserRelation || '').trim();
    const cleanPurchaserAddress = String(purchaserAddress || '').trim();
    const cleanMouza = String(mouza || '').trim();
    const cleanOtherDesc = String(otherChargesDescription || '').trim();
    const cleanSellerPsid = String(sellerGainTaxPsid || '').trim();
    const cleanPurchaserPsid = String(purchaserAdvanceTaxPsid || '').trim();
    const cleanStampNo = String(stampDutyNumber || '').trim();

    if (cleanRefMobile && !isValidPakistaniMobile(cleanRefMobile)) {
      return c.json(
        { error: 'Reference Mobile Number must follow valid Pakistani mobile format (03XX-XXXXXXX).' },
        400
      );
    }
    if (!cleanSellerName || !cleanSellerCnic || !cleanSellerMobile) {
      return c.json(
        { error: 'Seller Name, Seller CNIC, and Seller Mobile Number are mandatory.' },
        400
      );
    }
    if (!isValidCNIC(cleanSellerCnic)) {
      return c.json({ error: 'Seller CNIC must be a valid 13-digit CNIC (XXXXX-XXXXXXX-X).' }, 400);
    }
    if (!isValidPakistaniMobile(cleanSellerMobile)) {
      return c.json(
        { error: 'Seller Mobile Number must follow valid Pakistani mobile format (03XX-XXXXXXX).' },
        400
      );
    }
    if (!cleanPurchaserName || !cleanPurchaserCnic || !cleanPurchaserMobile) {
      return c.json(
        { error: 'Purchaser Name, Purchaser CNIC, and Purchaser Mobile Number are mandatory.' },
        400
      );
    }
    if (!isValidCNIC(cleanPurchaserCnic)) {
      return c.json(
        { error: 'Purchaser CNIC must be a valid 13-digit CNIC (XXXXX-XXXXXXX-X).' },
        400
      );
    }
    if (!isValidPakistaniMobile(cleanPurchaserMobile)) {
      return c.json(
        { error: 'Purchaser Mobile Number must follow valid Pakistani mobile format (03XX-XXXXXXX).' },
        400
      );
    }
    if (!cleanAppId || !cleanClientId || !cleanMouza) {
      return c.json({ error: 'Application ID, Client ID, and Mouza are required.' }, 400);
    }

    const rate = Number(ratePerMarla);
    const land = Number(totalLand);
    if (!Number.isFinite(rate) || rate <= 0 || !Number.isFinite(land) || land <= 0) {
      return c.json({ error: 'Rate per Marla and Total Land must be positive numbers.' }, 400);
    }

    if (sellerStatus !== 'Filer' && sellerStatus !== 'Non-Filer') {
      return c.json({ error: 'Seller Status must be Filer or Non-Filer.' }, 400);
    }
    if (purchaserStatus !== 'Filer' && purchaserStatus !== 'Non-Filer') {
      return c.json({ error: 'Purchaser Status must be Filer or Non-Filer.' }, 400);
    }

    const regFee = Number(registrationFee) || 0;
    const appFee = Number(applicationFee) || 0;
    const verFee = Number(verificationFee) || 0;
    const othFee = Number(otherCharges) || 0;
    if (regFee < 0 || appFee < 0 || verFee < 0 || othFee < 0) {
      return c.json({ error: 'Optional charges cannot be negative.' }, 400);
    }

    const client = await c.env.DB.prepare('SELECT client_id FROM clients WHERE client_id = ?')
      .bind(cleanClientId)
      .first<{ client_id: string }>();
    if (!client) {
      return c.json({ error: `Client Profile ${cleanClientId} not found.` }, 404);
    }

    const dupApp = await c.env.DB.prepare('SELECT case_id FROM cases WHERE application_id = ?')
      .bind(cleanAppId)
      .first<{ case_id: string }>();
    if (dupApp) {
      return c.json(
        {
          error: `Application ID "${cleanAppId}" already exists on case ${dupApp.case_id}. Application ID must be unique.`,
        },
        409
      );
    }

    const valuation = calculateCaseValuation({
      ratePerMarla: rate,
      totalLand: land,
      sellerStatus,
      purchaserStatus,
      registrationFee: regFee,
      applicationFee: appFee,
      verificationFee: verFee,
      otherCharges: othFee,
    });

    const caseId = await generateNextCaseId(c.env.DB);
    const now = new Date().toISOString();
    const actor = c.get('user')!.username;

    const normRefMobile = cleanRefMobile ? normalizeDigits(cleanRefMobile) : '';
    const normSellerCnic = normalizeDigits(cleanSellerCnic);
    const normSellerMobile = normalizeDigits(cleanSellerMobile);
    const normPurchaserCnic = normalizeDigits(cleanPurchaserCnic);
    const normPurchaserMobile = normalizeDigits(cleanPurchaserMobile);

    const budgetedOptionalFees = roundMoney(
      valuation.registrationFee +
        valuation.applicationFee +
        valuation.verificationFee +
        valuation.otherCharges
    );

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO cases (
          case_id, application_id, client_id,
          reference_name, reference_mobile,
          seller_name, seller_cnic, seller_mobile, seller_relation, seller_address,
          purchaser_name, purchaser_cnic, purchaser_mobile, purchaser_relation, purchaser_address,
          mouza, rate_per_marla, total_land, total_property_value,
          seller_status, purchaser_status, seller_gain_tax, purchaser_advance_tax, stamp_duty,
          registration_fee, application_fee, verification_fee, other_charges, other_charges_description,
          original_grand_total, budgeted_optional_fees,
          seller_gain_tax_psid, purchaser_advance_tax_psid, stamp_duty_number,
          case_status, completed_by, completed_at,
          created_by, created_at, updated_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', '', '', ?, ?, ?, ?)`
      ).bind(
        caseId,
        cleanAppId,
        cleanClientId,
        cleanRefName,
        normRefMobile,
        cleanSellerName,
        normSellerCnic,
        normSellerMobile,
        cleanSellerRelation,
        cleanSellerAddress,
        cleanPurchaserName,
        normPurchaserCnic,
        normPurchaserMobile,
        cleanPurchaserRelation,
        cleanPurchaserAddress,
        cleanMouza,
        roundMoney(rate),
        roundMoney(land),
        valuation.totalPropertyValue,
        sellerStatus,
        purchaserStatus,
        valuation.sellerGainTax,
        valuation.purchaserAdvanceTax,
        valuation.stampDuty,
        valuation.registrationFee,
        valuation.applicationFee,
        valuation.verificationFee,
        valuation.otherCharges,
        othFee > 0 ? cleanOtherDesc : '',
        valuation.grandTotal,
        budgetedOptionalFees,
        cleanSellerPsid,
        cleanPurchaserPsid,
        cleanStampNo,
        actor,
        now,
        actor,
        now
      ),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'CASE',
        entityId: caseId,
        action: 'CASE_CREATED',
        newValues: {
          caseId,
          applicationId: cleanAppId,
          clientId: cleanClientId,
          referenceName: cleanRefName,
          referenceMobile: cleanRefMobile,
          sellerName: cleanSellerName,
          sellerCnic: cleanSellerCnic,
          sellerMobile: cleanSellerMobile,
          sellerRelation: cleanSellerRelation,
          sellerAddress: cleanSellerAddress,
          purchaserName: cleanPurchaserName,
          purchaserCnic: cleanPurchaserCnic,
          purchaserMobile: cleanPurchaserMobile,
          purchaserRelation: cleanPurchaserRelation,
          purchaserAddress: cleanPurchaserAddress,
          mouza: cleanMouza,
          grandTotal: valuation.grandTotal,
          otherChargesDescription: othFee > 0 ? cleanOtherDesc : '',
          sellerGainTaxPsid: cleanSellerPsid,
          purchaserAdvanceTaxPsid: cleanPurchaserPsid,
          stampDutyNumber: cleanStampNo,
          caseStatus: 'OPEN',
        },
        performedBy: actor,
      }),
    ]);

    const created = await c.env.DB.prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
      .bind(caseId)
      .first<CaseRow>();
    const includeFinancials = hasFinancialAccess(c.get('user')!.permissions, c.get('user')!.role);
    return c.json({ case: await mapCaseRow(c.env.DB, created!, includeFinancials) }, 201);
  });

  app.get('/api/cases/:caseId', requireAuth, async (c) => {
    const user = c.get('user')!;
    const canViewCase =
      hasModulePermission(user, 'caseAccess', 'View') ||
      hasModulePermission(user, 'accounts', 'Add') ||
      hasModulePermission(user, 'reports', 'View') ||
      hasModulePermission(user, 'financialAccounts', 'View');

    if (!canViewCase) {
      return c.json({ error: 'Access denied to Case Details.' }, 403);
    }

    const caseId = String(c.req.param('caseId') || '').trim();
    const row = await c.env.DB.prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
      .bind(caseId)
      .first<CaseRow>();
    if (!row) {
      return c.json({ error: 'Case not found.' }, 404);
    }

    const includeFinancials = hasFinancialAccess(user.permissions, user.role);
    const caseData = await mapCaseRow(c.env.DB, row, includeFinancials);

    let transactions: ReturnType<typeof mapTxRow>[] = [];
    if (includeFinancials) {
      const { results } = await c.env.DB.prepare(
        `SELECT * FROM transactions WHERE case_id = ? ORDER BY tx_date DESC, id DESC`
      )
        .bind(caseId)
        .all<TxRow>();
      transactions = (results || []).map(mapTxRow);
    }

    const rawHistory = await getCasePropertyHistory(c.env.DB, caseId);
    const propertyHistory = includeFinancials
      ? rawHistory
      : rawHistory.map((h) => ({
          ...h,
          oldSellerGainTax: 0,
          newSellerGainTax: 0,
          oldPurchaserAdvanceTax: 0,
          newPurchaserAdvanceTax: 0,
          oldStampDuty: 0,
          newStampDuty: 0,
          oldGrandTotal: 0,
          newGrandTotal: 0,
        }));

    return c.json({
      case: caseData,
      transactions,
      propertyHistory,
      financialsVisible: includeFinancials,
    });
  });

  app.patch('/api/cases/:caseId/references', requireAuth, async (c) => {
    const user = c.get('user')!;
    const canEditRefs =
      user.role === 'ADMIN' ||
      hasModulePermission(user, 'caseAccess', 'Add') ||
      hasModulePermission(user, 'accounts', 'Add');
    if (!canEditRefs) {
      return c.json({ error: 'Not authorized to edit Tax & Fee References.' }, 403);
    }

    const caseId = String(c.req.param('caseId') || '').trim();
    const existing = await c.env.DB.prepare('SELECT * FROM cases WHERE case_id = ?')
      .bind(caseId)
      .first<CaseRow>();
    if (!existing) {
      return c.json({ error: 'Case not found.' }, 404);
    }
    if (existing.case_status === 'COMPLETED') {
      return c.json(
        { error: 'Tax & Fee References are locked because this case is marked Completed.' },
        403
      );
    }

    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const expectedUpdatedAt = body?.expectedUpdatedAt;
    if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
      return c.json(
        {
          error:
            'Tax & Fee References were modified in another session. Please reload this case before saving.',
        },
        409
      );
    }

    const sellerGainTaxPsid = String(body?.sellerGainTaxPsid ?? '').trim();
    const purchaserAdvanceTaxPsid = String(body?.purchaserAdvanceTaxPsid ?? '').trim();
    const stampDutyNumber = String(body?.stampDutyNumber ?? '').trim();
    const now = new Date().toISOString();

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE cases
         SET seller_gain_tax_psid = ?, purchaser_advance_tax_psid = ?, stamp_duty_number = ?, updated_by = ?, updated_at = ?
         WHERE case_id = ?`
      ).bind(sellerGainTaxPsid, purchaserAdvanceTaxPsid, stampDutyNumber, user.username, now, caseId),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'CASE_REFERENCES',
        entityId: caseId,
        action: 'TAX_REFERENCES_UPDATED',
        oldValues: {
          sellerGainTaxPsid: existing.seller_gain_tax_psid,
          purchaserAdvanceTaxPsid: existing.purchaser_advance_tax_psid,
          stampDutyNumber: existing.stamp_duty_number,
        },
        newValues: {
          sellerGainTaxPsid,
          purchaserAdvanceTaxPsid,
          stampDutyNumber,
        },
        performedBy: user.username,
      }),
    ]);

    const updated = await c.env.DB.prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
      .bind(caseId)
      .first<CaseRow>();
    const includeFinancials = hasFinancialAccess(user.permissions, user.role);
    return c.json({ case: await mapCaseRow(c.env.DB, updated!, includeFinancials) });
  });

  app.patch('/api/cases/:caseId/fees', requireAuth, async (c) => {
    const user = c.get('user')!;
    const canEditFees =
      user.role === 'ADMIN' ||
      hasModulePermission(user, 'caseAccess', 'Add') ||
      hasModulePermission(user, 'addCase', 'Add') ||
      hasModulePermission(user, 'accounts', 'Add');
    if (!canEditFees) {
      return c.json({ error: 'Not authorized to edit Additional Fees and Charges.' }, 403);
    }

    const caseId = String(c.req.param('caseId') || '').trim();
    const existing = await c.env.DB.prepare('SELECT * FROM cases WHERE case_id = ?')
      .bind(caseId)
      .first<CaseRow>();
    if (!existing) {
      return c.json({ error: 'Case not found.' }, 404);
    }

    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const expectedUpdatedAt = body?.expectedUpdatedAt;
    if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
      return c.json(
        {
          error:
            'Additional Fees were modified in another session. Please reload this case before saving.',
        },
        409
      );
    }

    const nextRegFee = roundMoney(Number(body?.registrationFee ?? 0));
    const nextAppFee = roundMoney(Number(body?.applicationFee ?? 0));
    const nextVerFee = roundMoney(Number(body?.verificationFee ?? 0));
    const nextOtherCharges = roundMoney(Number(body?.otherCharges ?? 0));
    const nextOtherDesc = String(body?.otherChargesDescription ?? '').trim();
    const cleanReason = String(body?.reason ?? '').trim();

    if (
      !Number.isFinite(nextRegFee) ||
      !Number.isFinite(nextAppFee) ||
      !Number.isFinite(nextVerFee) ||
      !Number.isFinite(nextOtherCharges) ||
      nextRegFee < 0 ||
      nextAppFee < 0 ||
      nextVerFee < 0 ||
      nextOtherCharges < 0
    ) {
      return c.json({ error: 'Additional fees and charges cannot be negative.' }, 400);
    }

    const effectiveOtherDesc = nextOtherCharges > 0 ? nextOtherDesc : '';
    const changed =
      Math.abs(nextRegFee - roundMoney(existing.registration_fee)) > 0.001 ||
      Math.abs(nextAppFee - roundMoney(existing.application_fee)) > 0.001 ||
      Math.abs(nextVerFee - roundMoney(existing.verification_fee)) > 0.001 ||
      Math.abs(nextOtherCharges - roundMoney(existing.other_charges)) > 0.001 ||
      effectiveOtherDesc !== (existing.other_charges_description || '');

    if (!changed) {
      return c.json({ error: 'No changes detected in Additional Fees & Charges.' }, 400);
    }

    const actor = user.username;
    const now = new Date().toISOString();

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE cases
         SET registration_fee = ?,
             application_fee = ?,
             verification_fee = ?,
             other_charges = ?,
             other_charges_description = ?,
             updated_by = ?,
             updated_at = ?
         WHERE case_id = ?`
      ).bind(
        nextRegFee,
        nextAppFee,
        nextVerFee,
        nextOtherCharges,
        effectiveOtherDesc,
        actor,
        now,
        caseId
      ),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'CASE_FEES',
        entityId: caseId,
        action: 'ADDITIONAL_FEES_UPDATED',
        oldValues: {
          caseStatus: existing.case_status,
          registrationFee: roundMoney(existing.registration_fee),
          applicationFee: roundMoney(existing.application_fee),
          verificationFee: roundMoney(existing.verification_fee),
          otherCharges: roundMoney(existing.other_charges),
          otherChargesDescription: existing.other_charges_description || '',
        },
        newValues: {
          caseStatus: existing.case_status,
          registrationFee: nextRegFee,
          applicationFee: nextAppFee,
          verificationFee: nextVerFee,
          otherCharges: nextOtherCharges,
          otherChargesDescription: effectiveOtherDesc,
          reason: cleanReason || undefined,
        },
        performedBy: actor,
      }),
    ]);

    const updated = await c.env.DB.prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
      .bind(caseId)
      .first<CaseRow>();
    const includeFinancials = hasFinancialAccess(user.permissions, user.role);
    return c.json({ case: await mapCaseRow(c.env.DB, updated!, includeFinancials) });
  });

  app.patch('/api/cases/:caseId/details', requireAuth, async (c) => {
    const user = c.get('user')!;
    const canEditDetails =
      user.role === 'ADMIN' ||
      hasModulePermission(user, 'caseAccess', 'Add') ||
      hasModulePermission(user, 'addCase', 'Add');
    if (!canEditDetails) {
      return c.json({ error: 'Not authorized to edit Case Party & Reference Details.' }, 403);
    }

    const caseId = String(c.req.param('caseId') || '').trim();
    const existing = await c.env.DB.prepare('SELECT * FROM cases WHERE case_id = ?')
      .bind(caseId)
      .first<CaseRow>();
    if (!existing) {
      return c.json({ error: 'Case not found.' }, 404);
    }
    if (existing.case_status === 'COMPLETED') {
      return c.json(
        { error: 'Party & Reference Details are locked because this case is marked Completed.' },
        403
      );
    }

    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const expectedUpdatedAt = body?.expectedUpdatedAt;
    if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
      return c.json(
        { error: 'Case details were modified in another session. Please reload this case before saving.' },
        409
      );
    }

    const cleanRefName = String(body?.referenceName ?? '').trim();
    const cleanRefMobile = String(body?.referenceMobile ?? '').trim();
    const cleanSellerName = String(body?.sellerName ?? '').trim();
    const cleanSellerCnic = String(body?.sellerCnic ?? '').trim();
    const cleanSellerMobile = String(body?.sellerMobile ?? '').trim();
    const cleanSellerRelation = String(body?.sellerRelation ?? '').trim();
    const cleanSellerAddress = String(body?.sellerAddress ?? '').trim();
    const cleanPurchaserName = String(body?.purchaserName ?? '').trim();
    const cleanPurchaserCnic = String(body?.purchaserCnic ?? '').trim();
    const cleanPurchaserMobile = String(body?.purchaserMobile ?? '').trim();
    const cleanPurchaserRelation = String(body?.purchaserRelation ?? '').trim();
    const cleanPurchaserAddress = String(body?.purchaserAddress ?? '').trim();

    if (cleanRefMobile && !isValidPakistaniMobile(cleanRefMobile)) {
      return c.json(
        { error: 'Reference Mobile Number must follow valid Pakistani mobile format (03XX-XXXXXXX).' },
        400
      );
    }
    if (!cleanSellerName || !cleanSellerCnic || !cleanSellerMobile) {
      return c.json(
        { error: 'Seller Name, Seller CNIC, and Seller Mobile Number are mandatory.' },
        400
      );
    }
    if (!isValidCNIC(cleanSellerCnic) || !isValidPakistaniMobile(cleanSellerMobile)) {
      return c.json(
        { error: 'Seller CNIC (XXXXX-XXXXXXX-X) and Mobile (03XX-XXXXXXX) must be valid.' },
        400
      );
    }
    if (!cleanPurchaserName || !cleanPurchaserCnic || !cleanPurchaserMobile) {
      return c.json(
        { error: 'Purchaser Name, Purchaser CNIC, and Purchaser Mobile Number are mandatory.' },
        400
      );
    }
    if (!isValidCNIC(cleanPurchaserCnic) || !isValidPakistaniMobile(cleanPurchaserMobile)) {
      return c.json(
        { error: 'Purchaser CNIC (XXXXX-XXXXXXX-X) and Mobile (03XX-XXXXXXX) must be valid.' },
        400
      );
    }

    const normRefMobile = cleanRefMobile ? normalizeDigits(cleanRefMobile) : '';
    const normSellerCnic = normalizeDigits(cleanSellerCnic);
    const normSellerMobile = normalizeDigits(cleanSellerMobile);
    const normPurchaserCnic = normalizeDigits(cleanPurchaserCnic);
    const normPurchaserMobile = normalizeDigits(cleanPurchaserMobile);
    const now = new Date().toISOString();

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE cases
         SET reference_name = ?, reference_mobile = ?,
             seller_name = ?, seller_cnic = ?, seller_mobile = ?, seller_relation = ?, seller_address = ?,
             purchaser_name = ?, purchaser_cnic = ?, purchaser_mobile = ?, purchaser_relation = ?, purchaser_address = ?,
             updated_by = ?, updated_at = ?
         WHERE case_id = ?`
      ).bind(
        cleanRefName,
        normRefMobile,
        cleanSellerName,
        normSellerCnic,
        normSellerMobile,
        cleanSellerRelation,
        cleanSellerAddress,
        cleanPurchaserName,
        normPurchaserCnic,
        normPurchaserMobile,
        cleanPurchaserRelation,
        cleanPurchaserAddress,
        user.username,
        now,
        caseId
      ),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'CASE_DETAILS',
        entityId: caseId,
        action: 'CASE_PARTY_DETAILS_UPDATED',
        oldValues: {
          referenceName: existing.reference_name,
          referenceMobile: existing.reference_mobile ? formatMobileDisplay(existing.reference_mobile) : '',
          sellerName: existing.seller_name,
          sellerCnic: existing.seller_cnic ? formatCNICDisplay(existing.seller_cnic) : '',
          sellerMobile: existing.seller_mobile ? formatMobileDisplay(existing.seller_mobile) : '',
          sellerRelation: existing.seller_relation || '',
          sellerAddress: existing.seller_address || '',
          purchaserName: existing.purchaser_name,
          purchaserCnic: existing.purchaser_cnic ? formatCNICDisplay(existing.purchaser_cnic) : '',
          purchaserMobile: existing.purchaser_mobile ? formatMobileDisplay(existing.purchaser_mobile) : '',
          purchaserRelation: existing.purchaser_relation || '',
          purchaserAddress: existing.purchaser_address || '',
        },
        newValues: {
          referenceName: cleanRefName,
          referenceMobile: cleanRefMobile,
          sellerName: cleanSellerName,
          sellerCnic: cleanSellerCnic,
          sellerMobile: cleanSellerMobile,
          sellerRelation: cleanSellerRelation,
          sellerAddress: cleanSellerAddress,
          purchaserName: cleanPurchaserName,
          purchaserCnic: cleanPurchaserCnic,
          purchaserMobile: cleanPurchaserMobile,
          purchaserRelation: cleanPurchaserRelation,
          purchaserAddress: cleanPurchaserAddress,
        },
        performedBy: user.username,
      }),
    ]);

    const updated = await c.env.DB.prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
      .bind(caseId)
      .first<CaseRow>();
    const includeFinancials = hasFinancialAccess(user.permissions, user.role);
    return c.json({ case: await mapCaseRow(c.env.DB, updated!, includeFinancials) });
  });

  app.patch('/api/cases/:caseId/property', requireAuth, async (c) => {
    const user = c.get('user')!;
    const canEditProperty =
      user.role === 'ADMIN' ||
      hasModulePermission(user, 'caseAccess', 'Add') ||
      hasModulePermission(user, 'addCase', 'Add');
    if (!canEditProperty) {
      return c.json({ error: 'Not authorized to edit Property Information.' }, 403);
    }

    const caseId = String(c.req.param('caseId') || '').trim();
    const existing = await c.env.DB.prepare('SELECT * FROM cases WHERE case_id = ?')
      .bind(caseId)
      .first<CaseRow>();
    if (!existing) {
      return c.json({ error: 'Case not found.' }, 404);
    }
    if (existing.case_status === 'COMPLETED') {
      return c.json(
        { error: 'Property Information is locked because this case is marked Completed.' },
        403
      );
    }

    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const expectedUpdatedAt = body?.expectedUpdatedAt;
    if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
      return c.json(
        {
          error:
            'Case property information was modified in another session. Please reload this case before saving.',
        },
        409
      );
    }

    const cleanMouza = String(body?.mouza ?? '').trim();
    const nextRate = roundMoney(Number(body?.ratePerMarla));
    const nextLand = roundMoney(Number(body?.totalLand));
    const cleanReason = String(body?.reason ?? '').trim();
    const confirmFinancialImpact = Boolean(body?.confirmFinancialImpact);

    if (!cleanMouza) {
      return c.json({ error: 'Mouza cannot be empty.' }, 400);
    }
    if (!Number.isFinite(nextRate) || nextRate <= 0 || !Number.isFinite(nextLand) || nextLand <= 0) {
      return c.json(
        { error: 'Rate per Marla and Total Land (Marla) must be positive numbers.' },
        400
      );
    }

    const caseWithFin = await mapCaseRow(c.env.DB, existing, true);
    const impact = calculatePropertyChangeImpact({
      oldMouza: existing.mouza,
      oldRatePerMarla: existing.rate_per_marla,
      oldTotalLand: existing.total_land,
      oldTotalPropertyValue: existing.total_property_value,
      oldSellerGainTax: existing.seller_gain_tax,
      oldPurchaserAdvanceTax: existing.purchaser_advance_tax,
      oldStampDuty: existing.stamp_duty,
      oldGrandTotal: existing.original_grand_total,
      newMouza: cleanMouza,
      newRatePerMarla: nextRate,
      newTotalLand: nextLand,
      sellerStatus: existing.seller_status,
      purchaserStatus: existing.purchaser_status,
      registrationFee: existing.registration_fee,
      applicationFee: existing.application_fee,
      verificationFee: existing.verification_fee,
      otherCharges: existing.other_charges,
      financials: caseWithFin.financials,
    });

    if (!impact.hasChanges) {
      return c.json({ error: 'No changes detected in Mouza, Rate per Marla, or Total Land.' }, 400);
    }

    if (impact.hasFinancialImpact && user.role === 'ADMIN' && !confirmFinancialImpact) {
      return c.json(
        {
          error:
            'Updating Rate per Marla or Total Land changes Property Value, Taxes, and Grand Total. Review the financial impact and confirm before saving.',
        },
        400
      );
    }

    const pendingRow = await c.env.DB.prepare(
      `SELECT id FROM case_property_history WHERE case_id = ? AND change_status = 'PENDING_APPROVAL'`
    )
      .bind(caseId)
      .first<{ id: number }>();
    if (pendingRow) {
      return c.json(
        {
          error:
            'A pending Property Information change request is already awaiting Administrator approval on this case. Review it before making another property change.',
        },
        409
      );
    }

    const now = new Date().toISOString();
    const actor = user.username;
    const includeFinancials = hasFinancialAccess(user.permissions, user.role);
    const applyImmediately =
      !impact.hasFinancialImpact || (user.role === 'ADMIN' && confirmFinancialImpact);

    let resultStatus: 'APPLIED' | 'PENDING_APPROVAL';
    if (applyImmediately) {
      resultStatus = 'APPLIED';
      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE cases
           SET mouza = ?,
               rate_per_marla = ?,
               total_land = ?,
               total_property_value = ?,
               seller_gain_tax = ?,
               purchaser_advance_tax = ?,
               stamp_duty = ?,
               original_grand_total = ?,
               updated_by = ?,
               updated_at = ?
           WHERE case_id = ?`
        ).bind(
          cleanMouza,
          nextRate,
          nextLand,
          impact.newPropertyValue,
          impact.newSellerGainTax,
          impact.newPurchaserAdvanceTax,
          impact.newStampDuty,
          impact.newGrandTotal,
          actor,
          now,
          caseId
        ),
        c.env.DB.prepare(
          `INSERT INTO case_property_history (
            case_id, change_status,
            old_mouza, new_mouza,
            old_rate_per_marla, new_rate_per_marla,
            old_total_land, new_total_land,
            old_total_property_value, new_total_property_value,
            old_seller_gain_tax, new_seller_gain_tax,
            old_purchaser_advance_tax, new_purchaser_advance_tax,
            old_stamp_duty, new_stamp_duty,
            old_grand_total, new_grand_total,
            financial_impact_confirmed, reason,
            requested_by, requested_at, reviewed_by, reviewed_at
          ) VALUES (?, 'APPLIED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          caseId,
          existing.mouza,
          cleanMouza,
          roundMoney(existing.rate_per_marla),
          nextRate,
          roundMoney(existing.total_land),
          nextLand,
          impact.oldPropertyValue,
          impact.newPropertyValue,
          impact.oldSellerGainTax,
          impact.newSellerGainTax,
          impact.oldPurchaserAdvanceTax,
          impact.newPurchaserAdvanceTax,
          impact.oldStampDuty,
          impact.newStampDuty,
          impact.oldGrandTotal,
          impact.newGrandTotal,
          impact.hasFinancialImpact ? 1 : 0,
          cleanReason,
          actor,
          now,
          actor,
          now
        ),
        prepareAuditLogStmt(c.env.DB, {
          entityType: 'CASE_PROPERTY',
          entityId: caseId,
          action: impact.hasFinancialImpact
            ? 'PROPERTY_AND_FINANCIAL_IMPACT_UPDATED'
            : 'PROPERTY_INFO_UPDATED',
          oldValues: {
            mouza: existing.mouza,
            ratePerMarla: roundMoney(existing.rate_per_marla),
            totalLand: roundMoney(existing.total_land),
            totalPropertyValue: impact.oldPropertyValue,
            sellerGainTax: impact.oldSellerGainTax,
            purchaserAdvanceTax: impact.oldPurchaserAdvanceTax,
            stampDuty: impact.oldStampDuty,
            grandTotal: impact.oldGrandTotal,
          },
          newValues: {
            mouza: cleanMouza,
            ratePerMarla: nextRate,
            totalLand: nextLand,
            totalPropertyValue: impact.newPropertyValue,
            sellerGainTax: impact.newSellerGainTax,
            purchaserAdvanceTax: impact.newPurchaserAdvanceTax,
            stampDuty: impact.newStampDuty,
            grandTotal: impact.newGrandTotal,
            reason: cleanReason,
            financialImpactConfirmed: impact.hasFinancialImpact,
          },
          performedBy: actor,
        }),
      ]);
    } else {
      resultStatus = 'PENDING_APPROVAL';
      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO case_property_history (
            case_id, change_status,
            old_mouza, new_mouza,
            old_rate_per_marla, new_rate_per_marla,
            old_total_land, new_total_land,
            old_total_property_value, new_total_property_value,
            old_seller_gain_tax, new_seller_gain_tax,
            old_purchaser_advance_tax, new_purchaser_advance_tax,
            old_stamp_duty, new_stamp_duty,
            old_grand_total, new_grand_total,
            financial_impact_confirmed, reason,
            requested_by, requested_at, reviewed_by, reviewed_at
          ) VALUES (?, 'PENDING_APPROVAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, NULL)`
        ).bind(
          caseId,
          existing.mouza,
          cleanMouza,
          roundMoney(existing.rate_per_marla),
          nextRate,
          roundMoney(existing.total_land),
          nextLand,
          impact.oldPropertyValue,
          impact.newPropertyValue,
          impact.oldSellerGainTax,
          impact.newSellerGainTax,
          impact.oldPurchaserAdvanceTax,
          impact.newPurchaserAdvanceTax,
          impact.oldStampDuty,
          impact.newStampDuty,
          impact.oldGrandTotal,
          impact.newGrandTotal,
          cleanReason,
          actor,
          now
        ),
        prepareAuditLogStmt(c.env.DB, {
          entityType: 'CASE_PROPERTY',
          entityId: caseId,
          action: 'PROPERTY_CHANGE_REQUESTED',
          oldValues: {
            mouza: existing.mouza,
            ratePerMarla: roundMoney(existing.rate_per_marla),
            totalLand: roundMoney(existing.total_land),
            totalPropertyValue: impact.oldPropertyValue,
            grandTotal: impact.oldGrandTotal,
          },
          newValues: {
            mouza: cleanMouza,
            ratePerMarla: nextRate,
            totalLand: nextLand,
            totalPropertyValue: impact.newPropertyValue,
            grandTotal: impact.newGrandTotal,
            reason: cleanReason,
          },
          performedBy: actor,
        }),
      ]);
    }

    const updated = await c.env.DB.prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
      .bind(caseId)
      .first<CaseRow>();
    const rawHistory = await getCasePropertyHistory(c.env.DB, caseId);
    const propertyHistory = includeFinancials
      ? rawHistory
      : rawHistory.map((h) => ({
          ...h,
          oldSellerGainTax: 0,
          newSellerGainTax: 0,
          oldPurchaserAdvanceTax: 0,
          newPurchaserAdvanceTax: 0,
          oldStampDuty: 0,
          newStampDuty: 0,
          oldGrandTotal: 0,
          newGrandTotal: 0,
        }));

    return c.json(
      {
        status: resultStatus,
        case: await mapCaseRow(c.env.DB, updated!, includeFinancials),
        propertyHistory,
      },
      resultStatus === 'PENDING_APPROVAL' ? 202 : 200
    );
  });

  app.post(
    '/api/cases/:caseId/property-changes/:changeId/review',
    requireAuth,
    requireAdmin,
    async (c) => {
      const caseId = String(c.req.param('caseId') || '').trim();
      const changeId = Number(c.req.param('changeId'));
      const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
      const { decision, reviewNotes } = body || {};

      if (decision !== 'APPROVE' && decision !== 'REJECT') {
        return c.json({ error: 'Decision must be APPROVE or REJECT.' }, 400);
      }

      const changeRow = await c.env.DB.prepare(
        `SELECT * FROM case_property_history WHERE id = ? AND case_id = ?`
      )
        .bind(changeId, caseId)
        .first<{
          id: number;
          case_id: string;
          change_status: string;
          old_mouza: string;
          new_mouza: string;
          old_rate_per_marla: number;
          new_rate_per_marla: number;
          old_total_land: number;
          new_total_land: number;
          old_total_property_value: number;
          new_total_property_value: number;
          old_grand_total: number;
          new_grand_total: number;
          reason: string;
          requested_by: string;
        }>();
      if (!changeRow) {
        return c.json({ error: 'Property change request not found.' }, 404);
      }
      if (changeRow.change_status !== 'PENDING_APPROVAL') {
        return c.json({ error: 'This property change request has already been reviewed.' }, 400);
      }

      const caseRow = await c.env.DB.prepare('SELECT * FROM cases WHERE case_id = ?')
        .bind(caseId)
        .first<CaseRow>();
      if (!caseRow) {
        return c.json({ error: 'Case not found.' }, 404);
      }
      if (decision === 'APPROVE' && caseRow.case_status === 'COMPLETED') {
        return c.json(
          { error: 'Cannot approve property changes while the case is marked Completed.' },
          403
        );
      }

      const actor = c.get('user')!.username;
      const now = new Date().toISOString();
      const cleanNotes = String(reviewNotes || '').trim();

      if (decision === 'REJECT') {
        await c.env.DB.batch([
          c.env.DB.prepare(
            `UPDATE case_property_history
             SET change_status = 'REJECTED', reviewed_by = ?, reviewed_at = ?
             WHERE id = ?`
          ).bind(actor, now, changeId),
          prepareAuditLogStmt(c.env.DB, {
            entityType: 'CASE_PROPERTY',
            entityId: caseId,
            action: 'PROPERTY_CHANGE_REJECTED',
            oldValues: {
              changeId,
              requestedBy: changeRow.requested_by,
              proposedMouza: changeRow.new_mouza,
              proposedRatePerMarla: changeRow.new_rate_per_marla,
              proposedTotalLand: changeRow.new_total_land,
              proposedGrandTotal: changeRow.new_grand_total,
            },
            newValues: {
              status: 'REJECTED',
              reviewNotes: cleanNotes,
            },
            performedBy: actor,
          }),
        ]);
      } else {
        const valuation = calculateCaseValuation({
          ratePerMarla: changeRow.new_rate_per_marla,
          totalLand: changeRow.new_total_land,
          sellerStatus: caseRow.seller_status,
          purchaserStatus: caseRow.purchaser_status,
          registrationFee: caseRow.registration_fee,
          applicationFee: caseRow.application_fee,
          verificationFee: caseRow.verification_fee,
          otherCharges: caseRow.other_charges,
        });

        await c.env.DB.batch([
          c.env.DB.prepare(
            `UPDATE cases
             SET mouza = ?,
                 rate_per_marla = ?,
                 total_land = ?,
                 total_property_value = ?,
                 seller_gain_tax = ?,
                 purchaser_advance_tax = ?,
                 stamp_duty = ?,
                 original_grand_total = ?,
                 updated_by = ?,
                 updated_at = ?
             WHERE case_id = ?`
          ).bind(
            changeRow.new_mouza,
            roundMoney(changeRow.new_rate_per_marla),
            roundMoney(changeRow.new_total_land),
            valuation.totalPropertyValue,
            valuation.sellerGainTax,
            valuation.purchaserAdvanceTax,
            valuation.stampDuty,
            valuation.grandTotal,
            actor,
            now,
            caseId
          ),
          c.env.DB.prepare(
            `UPDATE case_property_history
             SET change_status = 'APPLIED',
                 financial_impact_confirmed = 1,
                 new_total_property_value = ?,
                 new_seller_gain_tax = ?,
                 new_purchaser_advance_tax = ?,
                 new_stamp_duty = ?,
                 new_grand_total = ?,
                 reviewed_by = ?,
                 reviewed_at = ?
             WHERE id = ?`
          ).bind(
            valuation.totalPropertyValue,
            valuation.sellerGainTax,
            valuation.purchaserAdvanceTax,
            valuation.stampDuty,
            valuation.grandTotal,
            actor,
            now,
            changeId
          ),
          prepareAuditLogStmt(c.env.DB, {
            entityType: 'CASE_PROPERTY',
            entityId: caseId,
            action: 'PROPERTY_CHANGE_APPROVED',
            oldValues: {
              mouza: changeRow.old_mouza,
              ratePerMarla: changeRow.old_rate_per_marla,
              totalLand: changeRow.old_total_land,
              totalPropertyValue: changeRow.old_total_property_value,
              grandTotal: changeRow.old_grand_total,
            },
            newValues: {
              mouza: changeRow.new_mouza,
              ratePerMarla: changeRow.new_rate_per_marla,
              totalLand: changeRow.new_total_land,
              totalPropertyValue: valuation.totalPropertyValue,
              grandTotal: valuation.grandTotal,
              requestedBy: changeRow.requested_by,
              reviewNotes: cleanNotes,
            },
            performedBy: actor,
          }),
        ]);
      }

      const updated = await c.env.DB.prepare(
        `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
      )
        .bind(caseId)
        .first<CaseRow>();
      return c.json({
        case: await mapCaseRow(c.env.DB, updated!, true),
        propertyHistory: await getCasePropertyHistory(c.env.DB, caseId),
      });
    }
  );

  app.patch('/api/cases/:caseId/status', requireAuth, async (c) => {
    const user = c.get('user')!;
    const caseId = String(c.req.param('caseId') || '').trim();
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { status, reason, expectedUpdatedAt } = body || {};

    if (status !== 'OPEN' && status !== 'COMPLETED') {
      return c.json({ error: 'Case status must be OPEN or COMPLETED.' }, 400);
    }

    const existing = await c.env.DB.prepare('SELECT * FROM cases WHERE case_id = ?')
      .bind(caseId)
      .first<CaseRow>();
    if (!existing) {
      return c.json({ error: 'Case not found.' }, 404);
    }
    if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
      return c.json(
        { error: 'Case status was modified elsewhere. Please reload this case first.' },
        409
      );
    }

    const cleanReason = String(reason || '').trim();
    const now = new Date().toISOString();
    const actor = user.username;

    if (status === 'COMPLETED') {
      const canComplete =
        user.role === 'ADMIN' ||
        hasModulePermission(user, 'caseAccess', 'Add') ||
        hasModulePermission(user, 'addCase', 'Add');
      if (!canComplete) {
        return c.json({ error: 'Not authorized to mark cases as Completed.' }, 403);
      }
      if (existing.case_status === 'COMPLETED') {
        return c.json({ error: 'This case is already marked Completed.' }, 400);
      }
      const pendingProp = await c.env.DB.prepare(
        `SELECT id FROM case_property_history WHERE case_id = ? AND change_status = 'PENDING_APPROVAL'`
      )
        .bind(caseId)
        .first<{ id: number }>();
      if (pendingProp) {
        return c.json(
          {
            error:
              'Resolve the pending Property Information approval request before marking this case Completed.',
          },
          409
        );
      }

      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE cases
           SET case_status = 'COMPLETED', completed_by = ?, completed_at = ?, updated_by = ?, updated_at = ?
           WHERE case_id = ?`
        ).bind(actor, now, actor, now, caseId),
        prepareAuditLogStmt(c.env.DB, {
          entityType: 'CASE',
          entityId: caseId,
          action: 'CASE_MARKED_COMPLETED',
          oldValues: { caseStatus: existing.case_status || 'OPEN' },
          newValues: { caseStatus: 'COMPLETED', completedBy: actor, reason: cleanReason || undefined },
          performedBy: actor,
        }),
      ]);
    } else {
      if (user.role !== 'ADMIN') {
        return c.json(
          { error: 'Only an Administrator can exceptionally reopen a Completed case.' },
          403
        );
      }
      if (existing.case_status !== 'COMPLETED') {
        return c.json({ error: 'This case is already Open.' }, 400);
      }
      if (!cleanReason) {
        return c.json(
          {
            error:
              'An Audit Log reason is required for exceptional Administrative reopening of a Completed case.',
          },
          400
        );
      }

      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE cases
           SET case_status = 'OPEN', completed_by = '', completed_at = '', updated_by = ?, updated_at = ?
           WHERE case_id = ?`
        ).bind(actor, now, caseId),
        prepareAuditLogStmt(c.env.DB, {
          entityType: 'CASE',
          entityId: caseId,
          action: 'CASE_EXCEPTIONAL_REOPEN',
          oldValues: {
            caseStatus: 'COMPLETED',
            completedBy: existing.completed_by,
            completedAt: existing.completed_at,
          },
          newValues: { caseStatus: 'OPEN', reopenedBy: actor, reason: cleanReason },
          performedBy: actor,
        }),
      ]);
    }

    const updated = await c.env.DB.prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
      .bind(caseId)
      .first<CaseRow>();
    const includeFinancials = hasFinancialAccess(user.permissions, user.role);
    return c.json({ case: await mapCaseRow(c.env.DB, updated!, includeFinancials) });
  });
}
