import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Edit3,
  FolderOpen,
  History,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { clearDraft, loadDraft, saveDraft } from '../lib/draftStorage.ts';
import {
  calculateCaseValuation,
  calculatePropertyChangeImpact,
  formatCNICDisplay,
  formatCNICInput,
  formatCurrency,
  formatMobileDisplay,
  formatMobileInput,
  isValidCNIC,
  isValidPakistaniMobile,
} from '../shared/financialEngine.ts';
import type {
  CasePropertyHistoryEntry,
  CaseRecord,
  ClientProfile,
  FilerStatus,
  LedgerTransaction,
} from '../shared/types.ts';

interface CasesViewProps {
  username: string;
  isAdmin: boolean;
  canAddCase: boolean;
  canEditDetails: boolean;
  canEditReferences: boolean;
  canEditFees: boolean;
  selectedCaseId: string | null;
  onSelectCase: (caseId: string | null) => void;
  onOpenClient: (clientId: string) => void;
  prefillClientId?: string | null;
  startInCreateMode?: boolean;
  onClearCreateIntent?: () => void;
}

interface CaseDraft {
  referenceName: string;
  referenceMobile: string;
  applicationId: string;
  clientId: string;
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
  ratePerMarla: string;
  totalLand: string;
  sellerStatus: FilerStatus;
  purchaserStatus: FilerStatus;
  sellerGainTaxPsid: string;
  purchaserAdvanceTaxPsid: string;
  stampDutyNumber: string;
  registrationFee: string;
  applicationFee: string;
  verificationFee: string;
  otherCharges: string;
  otherChargesDescription: string;
  open?: boolean;
}

export const CasesView: React.FC<CasesViewProps> = ({
  username,
  isAdmin,
  canAddCase,
  canEditDetails,
  canEditReferences,
  canEditFees,
  selectedCaseId,
  onSelectCase,
  onOpenClient,
  prefillClientId,
  startInCreateMode = false,
  onClearCreateIntent,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [financialsVisible, setFinancialsVisible] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const savedDraft = loadDraft<CaseDraft>(username, 'newCase');
  const [showCreateForm, setShowCreateForm] = useState(
    startInCreateMode || Boolean(savedDraft?.open)
  );

  // Case detail state
  const [detail, setDetail] = useState<{
    case: CaseRecord;
    transactions: LedgerTransaction[];
    propertyHistory: CasePropertyHistoryEntry[];
    financialsVisible: boolean;
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [editingRefs, setEditingRefs] = useState(false);
  const [sellerPsid, setSellerPsid] = useState('');
  const [purchaserPsid, setPurchaserPsid] = useState('');
  const [stampNumber, setStampNumber] = useState('');
  const [refNotice, setRefNotice] = useState<string | null>(null);
  const [refSaving, setRefSaving] = useState(false);

  // Edit party & reference details state
  const [editingPartyDetails, setEditingPartyDetails] = useState(false);
  const [editRefName, setEditRefName] = useState('');
  const [editRefMobile, setEditRefMobile] = useState('');
  const [editSellerName, setEditSellerName] = useState('');
  const [editSellerCnic, setEditSellerCnic] = useState('');
  const [editSellerMobile, setEditSellerMobile] = useState('');
  const [editSellerRelation, setEditSellerRelation] = useState('');
  const [editSellerAddress, setEditSellerAddress] = useState('');
  const [editPurchaserName, setEditPurchaserName] = useState('');
  const [editPurchaserCnic, setEditPurchaserCnic] = useState('');
  const [editPurchaserMobile, setEditPurchaserMobile] = useState('');
  const [editPurchaserRelation, setEditPurchaserRelation] = useState('');
  const [editPurchaserAddress, setEditPurchaserAddress] = useState('');
  const [partyNotice, setPartyNotice] = useState<string | null>(null);
  const [partyError, setPartyError] = useState<string | null>(null);
  const [partySaving, setPartySaving] = useState(false);

  // Edit Property Information state
  const [editingProperty, setEditingProperty] = useState(false);
  const [editMouza, setEditMouza] = useState('');
  const [editRatePerMarla, setEditRatePerMarla] = useState('');
  const [editTotalLand, setEditTotalLand] = useState('');
  const [editPropReason, setEditPropReason] = useState('');
  const [confirmPropImpact, setConfirmPropImpact] = useState(false);
  const [propSaving, setPropSaving] = useState(false);
  const [propNotice, setPropNotice] = useState<string | null>(null);
  const [propError, setPropError] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewingChangeId, setReviewingChangeId] = useState<number | null>(null);

  // Case status (Open vs Completed) modals
  const [showCompleteModal, setShowCompleteModal] = useState(false);
  const [completeReason, setCompleteReason] = useState('');
  const [showReopenModal, setShowReopenModal] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [statusSaving, setStatusSaving] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Edit Additional Fees & Charges state (allowed on both Open and Completed cases)
  const [editingFees, setEditingFees] = useState(false);
  const [editRegFee, setEditRegFee] = useState('0');
  const [editAppFee, setEditAppFee] = useState('0');
  const [editVerFee, setEditVerFee] = useState('0');
  const [editOtherCharges, setEditOtherCharges] = useState('0');
  const [editOtherChargesDesc, setEditOtherChargesDesc] = useState('');
  const [editFeeReason, setEditFeeReason] = useState('');
  const [feeSaving, setFeeSaving] = useState(false);
  const [feeNotice, setFeeNotice] = useState<string | null>(null);
  const [feeError, setFeeError] = useState<string | null>(null);

  // Case creation form state
  const [clientsList, setClientsList] = useState<Array<ClientProfile & { caseCount: number }>>([]);
  const [referenceName, setReferenceName] = useState(savedDraft?.referenceName || '');
  const [referenceMobile, setReferenceMobile] = useState(savedDraft?.referenceMobile || '');
  const [applicationId, setApplicationId] = useState(savedDraft?.applicationId || '');
  const [clientId, setClientId] = useState(prefillClientId || savedDraft?.clientId || '');
  const [sellerName, setSellerName] = useState(savedDraft?.sellerName || '');
  const [sellerCnic, setSellerCnic] = useState(savedDraft?.sellerCnic || '');
  const [sellerMobile, setSellerMobile] = useState(savedDraft?.sellerMobile || '');
  const [sellerRelation, setSellerRelation] = useState(savedDraft?.sellerRelation || '');
  const [sellerAddress, setSellerAddress] = useState(savedDraft?.sellerAddress || '');
  const [purchaserName, setPurchaserName] = useState(savedDraft?.purchaserName || '');
  const [purchaserCnic, setPurchaserCnic] = useState(savedDraft?.purchaserCnic || '');
  const [purchaserMobile, setPurchaserMobile] = useState(savedDraft?.purchaserMobile || '');
  const [purchaserRelation, setPurchaserRelation] = useState(savedDraft?.purchaserRelation || '');
  const [purchaserAddress, setPurchaserAddress] = useState(savedDraft?.purchaserAddress || '');
  const [mouza, setMouza] = useState(savedDraft?.mouza || '');
  const [ratePerMarla, setRatePerMarla] = useState(savedDraft?.ratePerMarla || '');
  const [totalLand, setTotalLand] = useState(savedDraft?.totalLand || '');
  const [sellerStatus, setSellerStatus] = useState<FilerStatus>(savedDraft?.sellerStatus || 'Filer');
  const [purchaserStatus, setPurchaserStatus] = useState<FilerStatus>(
    savedDraft?.purchaserStatus || 'Filer'
  );
  const [createSellerPsid, setCreateSellerPsid] = useState(savedDraft?.sellerGainTaxPsid || '');
  const [createPurchaserPsid, setCreatePurchaserPsid] = useState(
    savedDraft?.purchaserAdvanceTaxPsid || ''
  );
  const [createStampNumber, setCreateStampNumber] = useState(savedDraft?.stampDutyNumber || '');
  const [registrationFee, setRegistrationFee] = useState(savedDraft?.registrationFee || '');
  const [applicationFee, setApplicationFee] = useState(savedDraft?.applicationFee || '');
  const [verificationFee, setVerificationFee] = useState(savedDraft?.verificationFee || '');
  const [otherCharges, setOtherCharges] = useState(savedDraft?.otherCharges || '');
  const [otherChargesDescription, setOtherChargesDescription] = useState(
    savedDraft?.otherChargesDescription || ''
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (startInCreateMode && canAddCase) {
      setShowCreateForm(true);
    }
    if (prefillClientId) {
      setClientId(prefillClientId);
    }
  }, [startInCreateMode, prefillClientId, canAddCase]);

  useEffect(() => {
    const hasValues = Boolean(
      referenceName ||
        referenceMobile ||
        applicationId ||
        sellerName ||
        sellerCnic ||
        sellerMobile ||
        sellerRelation ||
        sellerAddress ||
        purchaserName ||
        purchaserCnic ||
        purchaserMobile ||
        purchaserRelation ||
        purchaserAddress ||
        mouza ||
        ratePerMarla ||
        totalLand ||
        createSellerPsid ||
        createPurchaserPsid ||
        createStampNumber ||
        registrationFee ||
        applicationFee ||
        verificationFee ||
        otherCharges ||
        otherChargesDescription
    );
    if (hasValues) {
      saveDraft<CaseDraft>(username, 'newCase', {
        referenceName,
        referenceMobile,
        applicationId,
        clientId,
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
        sellerGainTaxPsid: createSellerPsid,
        purchaserAdvanceTaxPsid: createPurchaserPsid,
        stampDutyNumber: createStampNumber,
        registrationFee,
        applicationFee,
        verificationFee,
        otherCharges,
        otherChargesDescription,
        open: showCreateForm,
      });
    } else {
      clearDraft(username, 'newCase');
    }
  }, [
    username,
    referenceName,
    referenceMobile,
    applicationId,
    clientId,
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
    createSellerPsid,
    createPurchaserPsid,
    createStampNumber,
    registrationFee,
    applicationFee,
    verificationFee,
    otherCharges,
    otherChargesDescription,
    showCreateForm,
  ]);

  const loadCases = useCallback(async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listCases(q ? { q } : undefined);
      setCases(res.cases);
      setFinancialsVisible(res.financialsVisible);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load cases.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      loadCases(searchQuery);
    }, 150);
    return () => clearTimeout(t);
  }, [searchQuery, loadCases]);

  useEffect(() => {
    if (showCreateForm && canAddCase) {
      api
        .listClients()
        .then((res) => setClientsList(res.clients))
        .catch(() => {});
    }
  }, [showCreateForm, canAddCase]);

  const syncPartyEditFields = (cs: CaseRecord) => {
    setEditRefName(cs.referenceName || '');
    setEditRefMobile(cs.referenceMobile ? formatMobileDisplay(cs.referenceMobile) : '');
    setEditSellerName(cs.sellerName || '');
    setEditSellerCnic(cs.sellerCnic ? formatCNICDisplay(cs.sellerCnic) : '');
    setEditSellerMobile(cs.sellerMobile ? formatMobileDisplay(cs.sellerMobile) : '');
    setEditSellerRelation(cs.sellerRelation || '');
    setEditSellerAddress(cs.sellerAddress || '');
    setEditPurchaserName(cs.purchaserName || '');
    setEditPurchaserCnic(cs.purchaserCnic ? formatCNICDisplay(cs.purchaserCnic) : '');
    setEditPurchaserMobile(cs.purchaserMobile ? formatMobileDisplay(cs.purchaserMobile) : '');
    setEditPurchaserRelation(cs.purchaserRelation || '');
    setEditPurchaserAddress(cs.purchaserAddress || '');
  };

  const syncPropertyEditFields = (cs: CaseRecord) => {
    setEditMouza(cs.mouza || '');
    setEditRatePerMarla(String(cs.ratePerMarla || ''));
    setEditTotalLand(String(cs.totalLand || ''));
    setEditPropReason('');
    setConfirmPropImpact(false);
  };

  const syncFeeEditFields = (cs: CaseRecord) => {
    setEditRegFee(String(cs.registrationFee ?? 0));
    setEditAppFee(String(cs.applicationFee ?? 0));
    setEditVerFee(String(cs.verificationFee ?? 0));
    setEditOtherCharges(String(cs.otherCharges ?? 0));
    setEditOtherChargesDesc(cs.otherChargesDescription || '');
    setEditFeeReason('');
  };

  const loadCaseDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setError(null);
    try {
      const res = await api.getCase(id);
      setDetail(res);
      setSellerPsid(res.case.sellerGainTaxPsid || '');
      setPurchaserPsid(res.case.purchaserAdvanceTaxPsid || '');
      setStampNumber(res.case.stampDutyNumber || '');
      setEditingRefs(false);
      setRefNotice(null);
      syncPartyEditFields(res.case);
      setEditingPartyDetails(false);
      setPartyNotice(null);
      setPartyError(null);
      syncPropertyEditFields(res.case);
      setEditingProperty(false);
      setPropNotice(null);
      setPropError(null);
      syncFeeEditFields(res.case);
      setEditingFees(false);
      setFeeNotice(null);
      setFeeError(null);
      setStatusNotice(null);
      setStatusError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load case details.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedCaseId) {
      setDetail(null);
      return;
    }
    loadCaseDetail(selectedCaseId);
  }, [selectedCaseId, loadCaseDetail]);

  const selectedClientName = useMemo(() => {
    return clientsList.find((c) => c.clientId === clientId)?.clientName || '';
  }, [clientsList, clientId]);

  const liveValuation = useMemo(() => {
    return calculateCaseValuation({
      ratePerMarla: Number(ratePerMarla) || 0,
      totalLand: Number(totalLand) || 0,
      sellerStatus,
      purchaserStatus,
      registrationFee: Number(registrationFee) || 0,
      applicationFee: Number(applicationFee) || 0,
      verificationFee: Number(verificationFee) || 0,
      otherCharges: Number(otherCharges) || 0,
    });
  }, [
    ratePerMarla,
    totalLand,
    sellerStatus,
    purchaserStatus,
    registrationFee,
    applicationFee,
    verificationFee,
    otherCharges,
  ]);

  const propertyImpact = useMemo(() => {
    if (!detail || !editingProperty) return null;
    const cs = detail.case;
    const nextRate = Number(editRatePerMarla);
    const nextLand = Number(editTotalLand);
    if (!Number.isFinite(nextRate) || nextRate <= 0 || !Number.isFinite(nextLand) || nextLand <= 0) {
      return null;
    }
    return calculatePropertyChangeImpact({
      oldMouza: cs.mouza,
      oldRatePerMarla: cs.ratePerMarla,
      oldTotalLand: cs.totalLand,
      oldTotalPropertyValue: cs.totalPropertyValue,
      oldSellerGainTax: cs.sellerGainTax || 0,
      oldPurchaserAdvanceTax: cs.purchaserAdvanceTax || 0,
      oldStampDuty: cs.stampDuty || 0,
      oldGrandTotal: cs.originalGrandTotal || 0,
      newMouza: editMouza,
      newRatePerMarla: nextRate,
      newTotalLand: nextLand,
      sellerStatus: cs.sellerStatus,
      purchaserStatus: cs.purchaserStatus,
      registrationFee: cs.registrationFee || 0,
      applicationFee: cs.applicationFee || 0,
      verificationFee: cs.verificationFee || 0,
      otherCharges: cs.otherCharges || 0,
      financials: cs.financials,
    });
  }, [detail, editingProperty, editMouza, editRatePerMarla, editTotalLand]);

  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (referenceMobile.trim() && !isValidPakistaniMobile(referenceMobile)) {
      setFormError('Reference Mobile Number must follow Pakistani format 03XX-XXXXXXX (11 digits).');
      return;
    }
    if (!sellerName.trim()) {
      setFormError('Seller Name is required.');
      return;
    }
    if (!isValidCNIC(sellerCnic)) {
      setFormError('Seller CNIC must follow 13-digit format XXXXX-XXXXXXX-X.');
      return;
    }
    if (!isValidPakistaniMobile(sellerMobile)) {
      setFormError('Seller Mobile Number must follow Pakistani format 03XX-XXXXXXX.');
      return;
    }
    if (!purchaserName.trim()) {
      setFormError('Purchaser Name is required.');
      return;
    }
    if (!isValidCNIC(purchaserCnic)) {
      setFormError('Purchaser CNIC must follow 13-digit format XXXXX-XXXXXXX-X.');
      return;
    }
    if (!isValidPakistaniMobile(purchaserMobile)) {
      setFormError('Purchaser Mobile Number must follow Pakistani format 03XX-XXXXXXX.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.createCase({
        applicationId,
        clientId,
        referenceName: referenceName.trim() || undefined,
        referenceMobile: referenceMobile.trim() || undefined,
        sellerName: sellerName.trim(),
        sellerCnic,
        sellerMobile,
        sellerRelation: sellerRelation.trim() || undefined,
        sellerAddress: sellerAddress.trim() || undefined,
        purchaserName: purchaserName.trim(),
        purchaserCnic,
        purchaserMobile,
        purchaserRelation: purchaserRelation.trim() || undefined,
        purchaserAddress: purchaserAddress.trim() || undefined,
        mouza,
        ratePerMarla: Number(ratePerMarla),
        totalLand: Number(totalLand),
        sellerStatus,
        purchaserStatus,
        registrationFee: Number(registrationFee) || 0,
        applicationFee: Number(applicationFee) || 0,
        verificationFee: Number(verificationFee) || 0,
        otherCharges: Number(otherCharges) || 0,
        otherChargesDescription,
        sellerGainTaxPsid: createSellerPsid.trim() || undefined,
        purchaserAdvanceTaxPsid: createPurchaserPsid.trim() || undefined,
        stampDutyNumber: createStampNumber.trim() || undefined,
      });
      setReferenceName('');
      setReferenceMobile('');
      setApplicationId('');
      setSellerName('');
      setSellerCnic('');
      setSellerMobile('');
      setSellerRelation('');
      setSellerAddress('');
      setPurchaserName('');
      setPurchaserCnic('');
      setPurchaserMobile('');
      setPurchaserRelation('');
      setPurchaserAddress('');
      setMouza('');
      setRatePerMarla('');
      setTotalLand('');
      setCreateSellerPsid('');
      setCreatePurchaserPsid('');
      setCreateStampNumber('');
      setRegistrationFee('');
      setApplicationFee('');
      setVerificationFee('');
      setOtherCharges('');
      setOtherChargesDescription('');
      clearDraft(username, 'newCase');
      setShowCreateForm(false);
      onClearCreateIntent?.();
      await loadCases(searchQuery);
      onSelectCase(res.case.caseId);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create case.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSavePartyDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setPartyError(null);
    setPartyNotice(null);

    if (editRefMobile.trim() && !isValidPakistaniMobile(editRefMobile)) {
      setPartyError('Reference Mobile Number must follow format 03XX-XXXXXXX.');
      return;
    }
    if (!editSellerName.trim() || !isValidCNIC(editSellerCnic) || !isValidPakistaniMobile(editSellerMobile)) {
      setPartyError('Valid Seller Name, 13-digit CNIC (XXXXX-XXXXXXX-X), and Mobile (03XX-XXXXXXX) are required.');
      return;
    }
    if (
      !editPurchaserName.trim() ||
      !isValidCNIC(editPurchaserCnic) ||
      !isValidPakistaniMobile(editPurchaserMobile)
    ) {
      setPartyError(
        'Valid Purchaser Name, 13-digit CNIC (XXXXX-XXXXXXX-X), and Mobile (03XX-XXXXXXX) are required.'
      );
      return;
    }

    setPartySaving(true);
    try {
      const res = await api.updateCaseDetails(detail.case.caseId, {
        referenceName: editRefName.trim(),
        referenceMobile: editRefMobile.trim(),
        sellerName: editSellerName.trim(),
        sellerCnic: editSellerCnic,
        sellerMobile: editSellerMobile,
        sellerRelation: editSellerRelation.trim(),
        sellerAddress: editSellerAddress.trim(),
        purchaserName: editPurchaserName.trim(),
        purchaserCnic: editPurchaserCnic,
        purchaserMobile: editPurchaserMobile,
        purchaserRelation: editPurchaserRelation.trim(),
        purchaserAddress: editPurchaserAddress.trim(),
        expectedUpdatedAt: detail.case.updatedAt,
      });
      setDetail({ ...detail, case: res.case });
      syncPartyEditFields(res.case);
      setEditingPartyDetails(false);
      setPartyNotice(
        'Reference, Seller, and Purchaser details updated and recorded in Audit Log. Case financials and historical transactions remain unchanged.'
      );
      await loadCases(searchQuery);
    } catch (err) {
      setPartyError(err instanceof Error ? err.message : 'Failed to update case details.');
    } finally {
      setPartySaving(false);
    }
  };

  const handleSaveProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setPropError(null);
    setPropNotice(null);

    const rate = Number(editRatePerMarla);
    const land = Number(editTotalLand);
    if (!editMouza.trim()) {
      setPropError('Mouza is required.');
      return;
    }
    if (!Number.isFinite(rate) || rate <= 0 || !Number.isFinite(land) || land <= 0) {
      setPropError('Rate per Marla and Total Land (Marla) must be positive numbers.');
      return;
    }
    if (!propertyImpact?.hasChanges) {
      setPropError('No changes detected in Mouza, Rate per Marla, or Total Land.');
      return;
    }
    if (propertyImpact.hasFinancialImpact && isAdmin && !confirmPropImpact) {
      setPropError(
        'Please check the confirmation box after reviewing the financial impact on taxes, Grand Total, and Client Balance.'
      );
      return;
    }

    setPropSaving(true);
    try {
      const res = await api.updateCaseProperty(detail.case.caseId, {
        mouza: editMouza.trim(),
        ratePerMarla: rate,
        totalLand: land,
        reason: editPropReason.trim() || undefined,
        confirmFinancialImpact: propertyImpact.hasFinancialImpact && isAdmin ? confirmPropImpact : false,
        expectedUpdatedAt: detail.case.updatedAt,
      });
      setDetail({ ...detail, case: res.case, propertyHistory: res.propertyHistory });
      syncPropertyEditFields(res.case);
      setEditingProperty(false);
      setPropNotice(
        res.status === 'PENDING_APPROVAL'
          ? 'Property change request submitted for Administrator approval. Financial figures will update once approved.'
          : propertyImpact.hasFinancialImpact
            ? 'Property Information updated, Total Property Value & dependent taxes recalculated, and full history recorded in Audit Log. Existing financial transactions were not altered.'
            : 'Mouza updated and recorded in Property History and Audit Log.'
      );
      await loadCases(searchQuery);
    } catch (err) {
      setPropError(err instanceof Error ? err.message : 'Failed to update Property Information.');
    } finally {
      setPropSaving(false);
    }
  };

  const handleReviewPendingProperty = async (changeId: number, decision: 'APPROVE' | 'REJECT') => {
    if (!detail) return;
    setPropError(null);
    setPropNotice(null);
    setReviewingChangeId(changeId);
    try {
      const res = await api.reviewPropertyChange(detail.case.caseId, changeId, {
        decision,
        reviewNotes: reviewNotes.trim() || undefined,
      });
      setDetail({ ...detail, case: res.case, propertyHistory: res.propertyHistory });
      syncPropertyEditFields(res.case);
      setReviewNotes('');
      setPropNotice(
        decision === 'APPROVE'
          ? 'Pending Property Information update approved and recalculated across case totals without altering recorded transactions.'
          : 'Pending Property Information change request rejected and logged in Audit Log.'
      );
      await loadCases(searchQuery);
    } catch (err) {
      setPropError(err instanceof Error ? err.message : 'Failed to review property change.');
    } finally {
      setReviewingChangeId(null);
    }
  };

  const handleMarkCompleted = async () => {
    if (!detail) return;
    setStatusError(null);
    setStatusNotice(null);
    setStatusSaving(true);
    try {
      const res = await api.updateCaseStatus(detail.case.caseId, {
        status: 'COMPLETED',
        reason: completeReason.trim() || undefined,
        expectedUpdatedAt: detail.case.updatedAt,
      });
      setDetail({ ...detail, case: res.case });
      setShowCompleteModal(false);
      setCompleteReason('');
      setEditingProperty(false);
      setEditingPartyDetails(false);
      setEditingRefs(false);
      setStatusNotice(
        `Case ${res.case.caseId} marked Completed. Property Information, Party & Tax References, Gain Tax, Advance Tax, and Stamp Duty are now locked.`
      );
      await loadCases(searchQuery);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to complete case.');
    } finally {
      setStatusSaving(false);
    }
  };

  const handleExceptionalReopen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setStatusError(null);
    setStatusNotice(null);
    setStatusSaving(true);
    try {
      const res = await api.updateCaseStatus(detail.case.caseId, {
        status: 'OPEN',
        reason: reopenReason.trim(),
        expectedUpdatedAt: detail.case.updatedAt,
      });
      setDetail({ ...detail, case: res.case });
      setShowReopenModal(false);
      setReopenReason('');
      setStatusNotice(
        `Case ${res.case.caseId} exceptionally reopened by Administrator and logged in Audit Log.`
      );
      await loadCases(searchQuery);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to reopen case.');
    } finally {
      setStatusSaving(false);
    }
  };

  const handleSaveReferences = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setRefSaving(true);
    setRefNotice(null);
    setError(null);
    try {
      const res = await api.updateCaseReferences(detail.case.caseId, {
        sellerGainTaxPsid: sellerPsid,
        purchaserAdvanceTaxPsid: purchaserPsid,
        stampDutyNumber: stampNumber,
        expectedUpdatedAt: detail.case.updatedAt,
      });
      setDetail({ ...detail, case: res.case });
      setEditingRefs(false);
      setRefNotice('Tax & Fee References saved to case and recorded in Audit Log. Tax payment status remains unchanged until actual payment is recorded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save references.');
    } finally {
      setRefSaving(false);
    }
  };

  const handleSaveAdditionalFees = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setFeeError(null);
    setFeeNotice(null);

    const reg = Number(editRegFee || 0);
    const app = Number(editAppFee || 0);
    const ver = Number(editVerFee || 0);
    const oth = Number(editOtherCharges || 0);

    if (
      !Number.isFinite(reg) ||
      !Number.isFinite(app) ||
      !Number.isFinite(ver) ||
      !Number.isFinite(oth) ||
      reg < 0 ||
      app < 0 ||
      ver < 0 ||
      oth < 0
    ) {
      setFeeError('Additional fees and charges cannot be negative.');
      return;
    }

    setFeeSaving(true);
    try {
      const res = await api.updateCaseFees(detail.case.caseId, {
        registrationFee: reg,
        applicationFee: app,
        verificationFee: ver,
        otherCharges: oth,
        otherChargesDescription: editOtherChargesDesc.trim(),
        reason: editFeeReason.trim() || undefined,
        expectedUpdatedAt: detail.case.updatedAt,
      });
      setDetail({ ...detail, case: res.case });
      syncFeeEditFields(res.case);
      setEditingFees(false);
      setFeeNotice(
        'Additional Fees & Charges updated and recorded in Audit Log. Original Grand Total, mandatory taxes, and Property Information remain unchanged.'
      );
      await loadCases(searchQuery);
    } catch (err) {
      setFeeError(err instanceof Error ? err.message : 'Failed to update Additional Fees & Charges.');
    } finally {
      setFeeSaving(false);
    }
  };

  if (selectedCaseId && detail) {
    const c = detail.case;
    const fin = c.financials;
    const isCompleted = c.caseStatus === 'COMPLETED';
    const pendingPropertyChange =
      detail.propertyHistory.find((h) => h.changeStatus === 'PENDING_APPROVAL') || null;

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectCase(null)}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Cases</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenClient(c.clientId)}
            className="text-sm font-medium text-slate-700 hover:text-slate-900 underline-offset-2 hover:underline"
          >
            Open Client Profile ({c.clientId})
          </button>
        </div>

        {statusNotice && (
          <div role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
            {statusNotice}
          </div>
        )}
        {statusError && (
          <div role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
            {statusError}
          </div>
        )}

        {/* Case Header & Status Control */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500">
                <span>
                  {c.caseId} · Application ID: {c.applicationId}
                </span>
                <span
                  data-testid="case-status-badge"
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-sans text-xs font-semibold ${
                    isCompleted
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-blue-50 text-blue-800 border border-blue-200'
                  }`}
                >
                  {isCompleted ? (
                    <>
                      <Lock className="w-3 h-3" />
                      <span>Completed (Locked)</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Open / Incomplete</span>
                    </>
                  )}
                </span>
              </div>
              <h2 className="text-xl font-bold text-slate-900 mt-1.5">
                {c.clientName} — Mouza {c.mouza}
              </h2>
              <div className="text-xs text-slate-500 font-mono mt-1">
                Created by {c.createdBy} · {new Date(c.createdAt).toLocaleString()}
                {isCompleted && c.completedBy && (
                  <>
                    {' '}
                    · Completed by {c.completedBy}{' '}
                    {c.completedAt ? `on ${new Date(c.completedAt).toLocaleString()}` : ''}
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isCompleted && canEditDetails && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusError(null);
                    setCompleteReason('');
                    setShowCompleteModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Mark Case as Completed</span>
                </button>
              )}
              {isCompleted && isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusError(null);
                    setReopenReason('');
                    setShowReopenModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Admin Exceptional Reopen</span>
                </button>
              )}
            </div>
          </div>

          {isCompleted && (
            <div className="rounded-lg bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-700 flex items-start gap-2">
              <Lock className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
              <span>
                This case is marked <strong>Completed</strong>. Property Information, Party &amp;
                Reference Details, Tax References, and mandatory taxes (Gain Tax, Advance Tax, Stamp
                Duty) are permanently locked. Additional Fees &amp; Charges, post-completion
                Additional Client Expenses, and Client Payments against Additional Client Expenses
                remain permitted.
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm">
            <div>
              <div className="text-xs text-slate-500">Client CNIC</div>
              <div className="mt-1 font-mono text-slate-900">{c.clientId}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Seller Tax Status</div>
              <div
                className={`mt-1 font-semibold ${
                  c.sellerStatus === 'Filer' ? 'text-emerald-700' : 'text-orange-600'
                }`}
              >
                {c.sellerStatus} ({c.sellerStatus === 'Filer' ? '2.75%' : '11.5%'})
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Purchaser Tax Status</div>
              <div
                className={`mt-1 font-semibold ${
                  c.purchaserStatus === 'Filer' ? 'text-emerald-700' : 'text-orange-600'
                }`}
              >
                {c.purchaserStatus} ({c.purchaserStatus === 'Filer' ? '1.25%' : '10.5%'})
              </div>
            </div>
            {c.otherChargesDescription && (
              <div className="col-span-2 sm:col-span-3">
                <div className="text-xs text-slate-500">Other Charges Description</div>
                <div className="mt-1 text-slate-900">{c.otherChargesDescription}</div>
              </div>
            )}
          </div>
        </div>

        {/* Property Information Section (Editable while Open) */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Property Information</h3>
              <p className="text-xs text-slate-500">
                Mouza, Rate per Marla, Total Land, and automatically calculated Total Property Value
              </p>
            </div>
            {!isCompleted && canEditDetails && !editingProperty && (
              <button
                type="button"
                disabled={Boolean(pendingPropertyChange)}
                onClick={() => {
                  syncPropertyEditFields(c);
                  setPropError(null);
                  setPropNotice(null);
                  setEditingProperty(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap self-start sm:self-auto"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Property Information</span>
              </button>
            )}
          </div>

          {propNotice && (
            <div role="status" className="rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800">
              {propNotice}
            </div>
          )}
          {propError && (
            <div role="alert" className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
              {propError}
            </div>
          )}

          {/* Pending Admin Approval Request Banner */}
          {pendingPropertyChange && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                  <Clock className="w-4 h-4 shrink-0" />
                  <span>Pending Administrator Approval — Property Information Update</span>
                </div>
                <span className="text-xs font-mono text-amber-800">
                  Requested by {pendingPropertyChange.requestedBy} ·{' '}
                  {new Date(pendingPropertyChange.requestedAt).toLocaleString()}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-white/80 rounded-lg p-3 border border-amber-200/70">
                <div>
                  <div className="text-slate-500">Proposed Mouza</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {pendingPropertyChange.oldMouza} → {pendingPropertyChange.newMouza}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Proposed Rate / Marla</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {formatCurrency(pendingPropertyChange.oldRatePerMarla)} →{' '}
                    {formatCurrency(pendingPropertyChange.newRatePerMarla)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Proposed Land (Marla)</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {pendingPropertyChange.oldTotalLand} → {pendingPropertyChange.newTotalLand}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">New Property Value</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    PKR {formatCurrency(pendingPropertyChange.newTotalPropertyValue)}
                  </div>
                </div>
                {detail.financialsVisible && (
                  <>
                    <div>
                      <div className="text-slate-500">Gain Tax Impact</div>
                      <div className="font-mono text-slate-900 mt-0.5">
                        {formatCurrency(pendingPropertyChange.oldSellerGainTax)} →{' '}
                        {formatCurrency(pendingPropertyChange.newSellerGainTax)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Advance Tax Impact</div>
                      <div className="font-mono text-slate-900 mt-0.5">
                        {formatCurrency(pendingPropertyChange.oldPurchaserAdvanceTax)} →{' '}
                        {formatCurrency(pendingPropertyChange.newPurchaserAdvanceTax)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Stamp Duty Impact</div>
                      <div className="font-mono text-slate-900 mt-0.5">
                        {formatCurrency(pendingPropertyChange.oldStampDuty)} →{' '}
                        {formatCurrency(pendingPropertyChange.newStampDuty)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Grand Total Impact</div>
                      <div className="font-mono font-semibold text-amber-900 mt-0.5">
                        {formatCurrency(pendingPropertyChange.oldGrandTotal)} →{' '}
                        {formatCurrency(pendingPropertyChange.newGrandTotal)}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {pendingPropertyChange.reason && (
                <div className="text-xs text-amber-900">
                  <strong>Reason:</strong> {pendingPropertyChange.reason}
                </div>
              )}

              {isAdmin && !isCompleted && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    placeholder="Optional Administrator review note"
                    className="flex-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs focus:border-amber-500 focus:outline-none"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={reviewingChangeId === pendingPropertyChange.id}
                      onClick={() =>
                        void handleReviewPendingProperty(pendingPropertyChange.id, 'REJECT')
                      }
                      className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      disabled={reviewingChangeId === pendingPropertyChange.id}
                      onClick={() =>
                        void handleReviewPendingProperty(pendingPropertyChange.id, 'APPROVE')
                      }
                      className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      {reviewingChangeId === pendingPropertyChange.id
                        ? 'Applying...'
                        : 'Approve & Apply Impact'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {editingProperty && !isCompleted ? (
            <form onSubmit={handleSaveProperty} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="edit-prop-mouza" className="block text-xs font-medium text-slate-700 mb-1">
                    Mouza (موضع)
                  </label>
                  <input
                    id="edit-prop-mouza"
                    type="text"
                    required
                    value={editMouza}
                    onChange={(e) => setEditMouza(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prop-rate" className="block text-xs font-medium text-slate-700 mb-1">
                    Rate Per Marla (PKR)
                  </label>
                  <input
                    id="edit-prop-rate"
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    value={editRatePerMarla}
                    onChange={(e) => {
                      setEditRatePerMarla(e.target.value);
                      setConfirmPropImpact(false);
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prop-land" className="block text-xs font-medium text-slate-700 mb-1">
                    Total Land (in Marla)
                  </label>
                  <input
                    id="edit-prop-land"
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    value={editTotalLand}
                    onChange={(e) => {
                      setEditTotalLand(e.target.value);
                      setConfirmPropImpact(false);
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <div className="text-xs font-medium text-slate-600 mb-1">
                    Recalculated Total Property Value (Updated Rate × Updated Land)
                  </div>
                  <div
                    data-testid="recalculated-property-value"
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono font-semibold tabular-nums text-slate-900"
                  >
                    PKR{' '}
                    {formatCurrency(
                      propertyImpact
                        ? propertyImpact.newPropertyValue
                        : Math.max(0, (Number(editRatePerMarla) || 0) * (Number(editTotalLand) || 0))
                    )}
                  </div>
                </div>
                <div>
                  <label htmlFor="edit-prop-reason" className="block text-xs font-medium text-slate-700 mb-1">
                    Reason / Correction Note (Optional)
                  </label>
                  <input
                    id="edit-prop-reason"
                    type="text"
                    value={editPropReason}
                    onChange={(e) => setEditPropReason(e.target.value)}
                    placeholder="e.g. Updated measurement as per latest Fard"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              {propertyImpact && propertyImpact.hasFinancialImpact && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 space-y-3">
                  <div className="flex items-start gap-2 text-xs text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="font-semibold">
                        Financial Impact Review (Rate or Land Changed):
                      </strong>{' '}
                      Updating Rate per Marla or Total Land recalculates Total Property Value
                      {detail.financialsVisible
                        ? ', Seller Gain Tax, Purchaser Advance Tax, Stamp Duty, and Grand Total'
                        : ' and dependent case taxes'}
                      . Existing financial transactions and recorded payments will{' '}
                      <strong>not</strong> be altered automatically.
                    </div>
                  </div>

                  <div className="overflow-x-auto bg-white rounded-lg border border-amber-200/80">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3 font-medium">Item</th>
                          <th className="py-2 px-3 font-medium text-right">Current (PKR)</th>
                          <th className="py-2 px-3 font-medium text-right">Recalculated (PKR)</th>
                          <th className="py-2 px-3 font-medium text-right">Difference</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                        <tr>
                          <td className="py-2 px-3 font-sans font-medium text-slate-800">
                            Total Property Value
                          </td>
                          <td className="py-2 px-3 text-right">{formatCurrency(propertyImpact.oldPropertyValue)}</td>
                          <td className="py-2 px-3 text-right font-semibold text-slate-900">
                            {formatCurrency(propertyImpact.newPropertyValue)}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {propertyImpact.propertyValueDelta >= 0 ? '+' : ''}
                            {formatCurrency(propertyImpact.propertyValueDelta)}
                          </td>
                        </tr>
                        {detail.financialsVisible && (
                          <>
                            <tr>
                              <td className="py-2 px-3 font-sans text-slate-700">
                                Seller Gain Tax ({c.sellerStatus})
                              </td>
                              <td className="py-2 px-3 text-right">{formatCurrency(propertyImpact.oldSellerGainTax)}</td>
                              <td className="py-2 px-3 text-right font-semibold text-slate-900">
                                {formatCurrency(propertyImpact.newSellerGainTax)}
                              </td>
                              <td className="py-2 px-3 text-right">
                                {propertyImpact.sellerGainTaxDelta >= 0 ? '+' : ''}
                                {formatCurrency(propertyImpact.sellerGainTaxDelta)}
                              </td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-sans text-slate-700">
                                Purchaser Advance Tax ({c.purchaserStatus})
                              </td>
                              <td className="py-2 px-3 text-right">
                                {formatCurrency(propertyImpact.oldPurchaserAdvanceTax)}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold text-slate-900">
                                {formatCurrency(propertyImpact.newPurchaserAdvanceTax)}
                              </td>
                              <td className="py-2 px-3 text-right">
                                {propertyImpact.purchaserAdvanceTaxDelta >= 0 ? '+' : ''}
                                {formatCurrency(propertyImpact.purchaserAdvanceTaxDelta)}
                              </td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-sans text-slate-700">Stamp Duty (1%)</td>
                              <td className="py-2 px-3 text-right">{formatCurrency(propertyImpact.oldStampDuty)}</td>
                              <td className="py-2 px-3 text-right font-semibold text-slate-900">
                                {formatCurrency(propertyImpact.newStampDuty)}
                              </td>
                              <td className="py-2 px-3 text-right">
                                {propertyImpact.stampDutyDelta >= 0 ? '+' : ''}
                                {formatCurrency(propertyImpact.stampDutyDelta)}
                              </td>
                            </tr>
                            <tr className="bg-slate-50/70">
                              <td className="py-2 px-3 font-sans font-semibold text-slate-900">
                                Case Grand Total
                              </td>
                              <td className="py-2 px-3 text-right">{formatCurrency(propertyImpact.oldGrandTotal)}</td>
                              <td className="py-2 px-3 text-right font-bold text-blue-700">
                                {formatCurrency(propertyImpact.newGrandTotal)}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold">
                                {propertyImpact.grandTotalDelta >= 0 ? '+' : ''}
                                {formatCurrency(propertyImpact.grandTotalDelta)}
                              </td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-sans text-slate-700">
                                Client Remaining Balance (Paid: {formatCurrency(propertyImpact.clientPaid)})
                              </td>
                              <td className="py-2 px-3 text-right">{formatCurrency(propertyImpact.oldClientBalance)}</td>
                              <td className="py-2 px-3 text-right font-semibold text-amber-700">
                                {formatCurrency(propertyImpact.newClientBalance)}
                              </td>
                              <td className="py-2 px-3 text-right">
                                {propertyImpact.grandTotalDelta >= 0 ? '+' : ''}
                                {formatCurrency(propertyImpact.grandTotalDelta)}
                              </td>
                            </tr>
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {propertyImpact.warnings.length > 0 && (
                    <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-800 space-y-1">
                      {propertyImpact.warnings.map((w) => (
                        <div key={w}>• {w}</div>
                      ))}
                    </div>
                  )}

                  {isAdmin ? (
                    <label className="flex items-start gap-2 text-xs font-medium text-slate-900 cursor-pointer pt-1">
                      <input
                        id="confirm-prop-impact"
                        type="checkbox"
                        checked={confirmPropImpact}
                        onChange={(e) => setConfirmPropImpact(e.target.checked)}
                        className="mt-0.5 accent-blue-600"
                      />
                      <span>
                        I have reviewed the recalculated Property Value, Taxes, Grand Total, and
                        Client Balance and confirm applying this financial update (Audit Log
                        recorded).
                      </span>
                    </label>
                  ) : (
                    <div className="text-xs font-medium text-amber-900">
                      Because you are not an Administrator, submitting changes to Rate per Marla or
                      Total Land will create a Pending Approval request for an Administrator to
                      review before case financial totals change.
                    </div>
                  )}
                </div>
              )}

              {propertyImpact && propertyImpact.hasChanges && !propertyImpact.hasFinancialImpact && (
                <div className="rounded-lg bg-blue-50 border border-blue-200 px-3.5 py-2.5 text-xs text-blue-800">
                  Mouza change only — no financial impact on taxes, Grand Total, or existing payments.
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    syncPropertyEditFields(c);
                    setEditingProperty(false);
                    setPropError(null);
                  }}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={propSaving || !propertyImpact?.hasChanges}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {propSaving
                      ? 'Saving...'
                      : propertyImpact?.hasFinancialImpact
                        ? isAdmin
                          ? 'Confirm Financial Impact & Save'
                          : 'Submit for Admin Approval'
                        : 'Save Property Information'}
                  </span>
                </button>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              <div>
                <div className="text-xs text-slate-500">Mouza (موضع)</div>
                <div className="mt-1 font-medium text-slate-900">{c.mouza}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Rate per Marla</div>
                <div className="mt-1 font-mono tabular-nums text-slate-900">
                  PKR {formatCurrency(c.ratePerMarla)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Total Land (Marla)</div>
                <div className="mt-1 font-mono tabular-nums text-slate-900">{c.totalLand} Marla</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Total Property Value</div>
                <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900">
                  PKR {formatCurrency(c.totalPropertyValue)}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Reference, Seller & Purchaser Information (Editable while Open without touching financial entries) */}
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Reference, Seller &amp; Purchaser Information
              </h3>
              <p className="text-xs text-slate-500">
                Party identities, relationship, addresses, and referrer details. Editing updates only
                case party records and is logged in the Audit Log.
              </p>
            </div>
            {!isCompleted && canEditDetails && !editingPartyDetails && (
              <button
                type="button"
                onClick={() => {
                  syncPartyEditFields(c);
                  setPartyError(null);
                  setEditingPartyDetails(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap self-start sm:self-auto"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Party &amp; Reference Details</span>
              </button>
            )}
          </div>

          {partyNotice && (
            <div role="status" className="mt-4 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800">
              {partyNotice}
            </div>
          )}

          {partyError && (
            <div role="alert" className="mt-4 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
              {partyError}
            </div>
          )}

          {editingPartyDetails && !isCompleted ? (
            <form onSubmit={handleSavePartyDetails} className="mt-4 space-y-5">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Reference (Optional)
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="edit-ref-name" className="block text-xs font-medium text-slate-700 mb-1">
                      Reference Name
                    </label>
                    <input
                      id="edit-ref-name"
                      type="text"
                      value={editRefName}
                      onChange={(e) => setEditRefName(e.target.value)}
                      placeholder="Person who brought Seller & Purchaser"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-ref-mobile" className="block text-xs font-medium text-slate-700 mb-1">
                      Reference Mobile Number
                    </label>
                    <input
                      id="edit-ref-mobile"
                      type="text"
                      inputMode="numeric"
                      value={editRefMobile}
                      onChange={(e) => setEditRefMobile(formatMobileInput(e.target.value))}
                      placeholder="03XX-XXXXXXX"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Seller Information (Name, CNIC &amp; Mobile Required)
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="edit-seller-name" className="block text-xs font-medium text-slate-700 mb-1">
                      Seller Name
                    </label>
                    <input
                      id="edit-seller-name"
                      type="text"
                      required
                      value={editSellerName}
                      onChange={(e) => setEditSellerName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-seller-cnic" className="block text-xs font-medium text-slate-700 mb-1">
                      Seller CNIC
                    </label>
                    <input
                      id="edit-seller-cnic"
                      type="text"
                      inputMode="numeric"
                      required
                      value={editSellerCnic}
                      onChange={(e) => setEditSellerCnic(formatCNICInput(e.target.value))}
                      placeholder="XXXXX-XXXXXXX-X"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-seller-mobile" className="block text-xs font-medium text-slate-700 mb-1">
                      Seller Mobile Number
                    </label>
                    <input
                      id="edit-seller-mobile"
                      type="text"
                      inputMode="numeric"
                      required
                      value={editSellerMobile}
                      onChange={(e) => setEditSellerMobile(formatMobileInput(e.target.value))}
                      placeholder="03XX-XXXXXXX"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3">
                  <div>
                    <label htmlFor="edit-seller-relation" className="block text-xs font-medium text-slate-700 mb-1">
                      Son of / Daughter of / Wife of (S/O, D/O, W/O) (Optional)
                    </label>
                    <input
                      id="edit-seller-relation"
                      type="text"
                      value={editSellerRelation}
                      onChange={(e) => setEditSellerRelation(e.target.value)}
                      placeholder="e.g. S/O Muhammad Akram, D/O ..., or W/O ..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-seller-address" className="block text-xs font-medium text-slate-700 mb-1">
                      Seller Address (Optional)
                    </label>
                    <input
                      id="edit-seller-address"
                      type="text"
                      value={editSellerAddress}
                      onChange={(e) => setEditSellerAddress(e.target.value)}
                      placeholder="Full residential or mailing address"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Purchaser Information (Name, CNIC &amp; Mobile Required)
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="edit-purchaser-name" className="block text-xs font-medium text-slate-700 mb-1">
                      Purchaser Name
                    </label>
                    <input
                      id="edit-purchaser-name"
                      type="text"
                      required
                      value={editPurchaserName}
                      onChange={(e) => setEditPurchaserName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-purchaser-cnic" className="block text-xs font-medium text-slate-700 mb-1">
                      Purchaser CNIC
                    </label>
                    <input
                      id="edit-purchaser-cnic"
                      type="text"
                      inputMode="numeric"
                      required
                      value={editPurchaserCnic}
                      onChange={(e) => setEditPurchaserCnic(formatCNICInput(e.target.value))}
                      placeholder="XXXXX-XXXXXXX-X"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-purchaser-mobile" className="block text-xs font-medium text-slate-700 mb-1">
                      Purchaser Mobile Number
                    </label>
                    <input
                      id="edit-purchaser-mobile"
                      type="text"
                      inputMode="numeric"
                      required
                      value={editPurchaserMobile}
                      onChange={(e) => setEditPurchaserMobile(formatMobileInput(e.target.value))}
                      placeholder="03XX-XXXXXXX"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3">
                  <div>
                    <label htmlFor="edit-purchaser-relation" className="block text-xs font-medium text-slate-700 mb-1">
                      Son of / Daughter of / Wife of (S/O, D/O, W/O) (Optional)
                    </label>
                    <input
                      id="edit-purchaser-relation"
                      type="text"
                      value={editPurchaserRelation}
                      onChange={(e) => setEditPurchaserRelation(e.target.value)}
                      placeholder="e.g. S/O Muhammad Akram, D/O ..., or W/O ..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-purchaser-address" className="block text-xs font-medium text-slate-700 mb-1">
                      Purchaser Address (Optional)
                    </label>
                    <input
                      id="edit-purchaser-address"
                      type="text"
                      value={editPurchaserAddress}
                      onChange={(e) => setEditPurchaserAddress(e.target.value)}
                      placeholder="Full residential or mailing address"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingPartyDetails(false);
                    setPartyError(null);
                  }}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={partySaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{partySaving ? 'Saving...' : 'Save Details'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-4 text-sm">
              <div className="bg-slate-50/75 border border-slate-200/80 rounded-lg p-3.5 space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Reference
                </div>
                <div className="font-medium text-slate-900">
                  {c.referenceName || 'Not specified'}
                </div>
                <div className="text-xs font-mono text-slate-600">
                  Mobile: {c.referenceMobile ? formatMobileDisplay(c.referenceMobile) : '—'}
                </div>
              </div>

              <div className="bg-slate-50/75 border border-slate-200/80 rounded-lg p-3.5 space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Seller Information
                </div>
                <div className="font-medium text-slate-900">{c.sellerName || '—'}</div>
                {c.sellerRelation && (
                  <div className="text-xs text-slate-700">{c.sellerRelation}</div>
                )}
                <div className="text-xs font-mono text-slate-600">
                  CNIC: {c.sellerCnic ? formatCNICDisplay(c.sellerCnic) : '—'}
                </div>
                <div className="text-xs font-mono text-slate-600">
                  Mobile: {c.sellerMobile ? formatMobileDisplay(c.sellerMobile) : '—'}
                </div>
                <div className="text-xs text-slate-600">
                  Address: {c.sellerAddress || '—'}
                </div>
              </div>

              <div className="bg-slate-50/75 border border-slate-200/80 rounded-lg p-3.5 space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Purchaser Information
                </div>
                <div className="font-medium text-slate-900">{c.purchaserName || '—'}</div>
                {c.purchaserRelation && (
                  <div className="text-xs text-slate-700">{c.purchaserRelation}</div>
                )}
                <div className="text-xs font-mono text-slate-600">
                  CNIC: {c.purchaserCnic ? formatCNICDisplay(c.purchaserCnic) : '—'}
                </div>
                <div className="text-xs font-mono text-slate-600">
                  Mobile: {c.purchaserMobile ? formatMobileDisplay(c.purchaserMobile) : '—'}
                </div>
                <div className="text-xs text-slate-600">
                  Address: {c.purchaserAddress || '—'}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Section 11: Tax & Fee References */}
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Tax &amp; Fee References</h3>
              <p className="text-xs text-slate-500">
                PSID and Stamp Numbers for tracking. Saving references does not mark taxes as paid.
              </p>
            </div>
            {!isCompleted && canEditReferences && !editingRefs && (
              <button
                type="button"
                onClick={() => setEditingRefs(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Tax References</span>
              </button>
            )}
          </div>

          {refNotice && (
            <div role="status" className="mt-4 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800">
              {refNotice}
            </div>
          )}

          {editingRefs ? (
            <form onSubmit={handleSaveReferences} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="ref-seller-psid" className="block text-xs font-medium text-slate-700 mb-1">
                    Seller Gain Tax: PSID
                  </label>
                  <input
                    id="ref-seller-psid"
                    type="text"
                    value={sellerPsid}
                    onChange={(e) => setSellerPsid(e.target.value)}
                    placeholder="Enter Seller Gain Tax PSID"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="ref-purchaser-psid" className="block text-xs font-medium text-slate-700 mb-1">
                    Purchaser Advance Tax: PSID
                  </label>
                  <input
                    id="ref-purchaser-psid"
                    type="text"
                    value={purchaserPsid}
                    onChange={(e) => setPurchaserPsid(e.target.value)}
                    placeholder="Enter Purchaser Advance Tax PSID"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="ref-stamp-number" className="block text-xs font-medium text-slate-700 mb-1">
                    Stamp Duty: Stamp Number
                  </label>
                  <input
                    id="ref-stamp-number"
                    type="text"
                    value={stampNumber}
                    onChange={(e) => setStampNumber(e.target.value)}
                    placeholder="Enter Stamp Number"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingRefs(false)}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={refSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{refSaving ? 'Saving...' : 'Save References'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 text-sm">
              <div>
                <div className="text-xs text-slate-500">Seller Gain Tax: PSID</div>
                <div className="mt-1 font-mono text-slate-900">{c.sellerGainTaxPsid || 'Not entered'}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Purchaser Advance Tax: PSID</div>
                <div className="mt-1 font-mono text-slate-900">
                  {c.purchaserAdvanceTaxPsid || 'Not entered'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Stamp Duty: Stamp Number</div>
                <div className="mt-1 font-mono text-slate-900">{c.stampDutyNumber || 'Not entered'}</div>
              </div>
            </div>
          )}
        </div>

        {/* Section 12: Case Financial Summary (Separated from non-financial Case Info) */}
        {!detail.financialsVisible || !fin ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
            Case Financial Summary and Ledger are restricted. Financial permissions are required to
            view taxes, payments, profit, and client balances.
          </div>
        ) : (
          <>
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
                <h3 className="text-base font-semibold text-slate-900">Case Financial Summary</h3>
                <span className="text-xs text-slate-500">
                  Mandatory Taxes:{' '}
                  <span
                    className={
                      fin.allMandatoryTaxesPaid ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'
                    }
                  >
                    {fin.allMandatoryTaxesPaid ? 'All 3 Fully Paid (Profit Eligible)' : 'Pending Full Payment'}
                  </span>
                </span>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                <div>
                  <div className="text-xs text-slate-500">Original Grand Total</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                    {formatCurrency(fin.originalGrandTotal)}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                    Orig Paid: {formatCurrency(fin.originalClientPaid)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Add&apos;l Client Expenses</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-violet-700">
                    {formatCurrency(fin.additionalClientExpenses)}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                    Add&apos;l Paid: {formatCurrency(fin.additionalExpensePaid)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Total Client Paid</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700">
                    {formatCurrency(fin.clientPaid)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Remaining Client Balance</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700">
                    {formatCurrency(fin.clientBalance)}
                  </div>
                  {fin.additionalExpenseBalance > 0 && (
                    <div className="text-[11px] font-mono text-amber-700 mt-0.5">
                      Add&apos;l Due: {formatCurrency(fin.additionalExpenseBalance)}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-xs text-slate-500">Expenses Paid by Office / Company</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                    {formatCurrency(fin.totalExpensesPaid)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Company Profit</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700">
                    {formatCurrency(fin.companyProfit)}
                  </div>
                </div>
              </div>
            </div>

            {/* Taxes & Optional Charges Breakdown */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Taxes &amp; Charges Schedule
                  </h3>
                  <p className="text-xs text-slate-500">
                    Mandatory taxes lock on Completed cases; Additional Fees &amp; Charges remain editable on both Open and Completed cases.
                  </p>
                </div>
                {canEditFees && !editingFees && (
                  <button
                    type="button"
                    onClick={() => {
                      syncFeeEditFields(c);
                      setFeeError(null);
                      setFeeNotice(null);
                      setEditingFees(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap self-start sm:self-auto"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit Additional Fees &amp; Charges</span>
                  </button>
                )}
              </div>

              {feeNotice && (
                <div role="status" className="mx-5 mt-4 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800">
                  {feeNotice}
                </div>
              )}
              {feeError && (
                <div role="alert" className="mx-5 mt-4 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                  {feeError}
                </div>
              )}

              {editingFees && (
                <form
                  onSubmit={handleSaveAdditionalFees}
                  className="mx-5 my-4 rounded-lg bg-slate-50 border border-slate-200 p-4 space-y-4"
                >
                  <div className="text-xs text-slate-600">
                    Updating <strong>Registration Fee</strong>, <strong>Application Fee</strong>,{' '}
                    <strong>Verification Fee</strong>, or <strong>Other Charges</strong> keeps{' '}
                    <strong>Original Grand Total</strong> (PKR {formatCurrency(fin.originalGrandTotal)}),
                    mandatory taxes, and Property Information unchanged, and records a permanent entry in the Audit Log.
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                    <div>
                      <label htmlFor="edit-fee-reg" className="block text-xs font-medium text-slate-700 mb-1">
                        Registration Fee (PKR)
                      </label>
                      <input
                        id="edit-fee-reg"
                        type="number"
                        min="0"
                        step="any"
                        value={editRegFee}
                        onChange={(e) => setEditRegFee(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-fee-app" className="block text-xs font-medium text-slate-700 mb-1">
                        Application Fee (PKR)
                      </label>
                      <input
                        id="edit-fee-app"
                        type="number"
                        min="0"
                        step="any"
                        value={editAppFee}
                        onChange={(e) => setEditAppFee(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-fee-ver" className="block text-xs font-medium text-slate-700 mb-1">
                        Verification Fee (PKR)
                      </label>
                      <input
                        id="edit-fee-ver"
                        type="number"
                        min="0"
                        step="any"
                        value={editVerFee}
                        onChange={(e) => setEditVerFee(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-fee-other" className="block text-xs font-medium text-slate-700 mb-1">
                        Other Charges (PKR)
                      </label>
                      <input
                        id="edit-fee-other"
                        type="number"
                        min="0"
                        step="any"
                        value={editOtherCharges}
                        onChange={(e) => setEditOtherCharges(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="edit-fee-other-desc" className="block text-xs font-medium text-slate-700 mb-1">
                        Other Charges Description
                      </label>
                      <input
                        id="edit-fee-other-desc"
                        type="text"
                        value={editOtherChargesDesc}
                        onChange={(e) => setEditOtherChargesDesc(e.target.value)}
                        placeholder="Describe other charges (when > 0)"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-fee-reason" className="block text-xs font-medium text-slate-700 mb-1">
                        Update Note / Reason (Optional for Audit Log)
                      </label>
                      <input
                        id="edit-fee-reason"
                        type="text"
                        value={editFeeReason}
                        onChange={(e) => setEditFeeReason(e.target.value)}
                        placeholder="e.g. Post-completion verification charge added"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={feeSaving}
                      onClick={() => {
                        syncFeeEditFields(c);
                        setEditingFees(false);
                        setFeeError(null);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={feeSaving}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{feeSaving ? 'Saving...' : 'Save Additional Fees'}</span>
                    </button>
                  </div>
                </form>
              )}
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Charge Item</th>
                    <th className="py-2.5 px-4 font-medium">Reference / Description</th>
                    <th className="py-2.5 px-4 font-medium text-right">Budgeted Amount</th>
                    <th className="py-2.5 px-4 font-medium text-right">Paid Amount</th>
                    <th className="py-2.5 px-4 font-medium">Payment Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[
                    {
                      label: 'Seller Gain Tax (Mandatory)',
                      ref: c.sellerGainTaxPsid ? `PSID: ${c.sellerGainTaxPsid}` : 'No PSID',
                      budget: c.sellerGainTax || 0,
                      paid: fin.gainTaxPaid,
                    },
                    {
                      label: 'Purchaser Advance Tax (Mandatory)',
                      ref: c.purchaserAdvanceTaxPsid ? `PSID: ${c.purchaserAdvanceTaxPsid}` : 'No PSID',
                      budget: c.purchaserAdvanceTax || 0,
                      paid: fin.advanceTaxPaid,
                    },
                    {
                      label: 'Stamp Duty (Mandatory · 1%)',
                      ref: c.stampDutyNumber ? `Stamp: ${c.stampDutyNumber}` : 'No Stamp #',
                      budget: c.stampDuty || 0,
                      paid: fin.stampDutyPaid,
                    },
                    {
                      label: 'Registration Fee (Optional)',
                      ref: '—',
                      budget: c.registrationFee || 0,
                      paid: fin.registrationFeePaid,
                    },
                    {
                      label: 'Application Fee (Optional)',
                      ref: '—',
                      budget: c.applicationFee || 0,
                      paid: fin.applicationFeePaid,
                    },
                    {
                      label: 'Verification Fee (Optional)',
                      ref: '—',
                      budget: c.verificationFee || 0,
                      paid: fin.verificationFeePaid,
                    },
                    {
                      label: 'Other Charges (Optional)',
                      ref: c.otherChargesDescription || '—',
                      budget: c.otherCharges || 0,
                      paid: fin.otherChargesPaid,
                    },
                  ].map((item) => {
                    const statusLabel =
                      item.paid === 0
                        ? item.budget === 0
                          ? 'None / Unbudgeted'
                          : 'Unpaid'
                        : item.paid + 0.001 >= item.budget
                          ? 'Paid'
                          : 'Partial';
                    return (
                      <tr key={item.label}>
                        <td className="py-2.5 px-4 font-medium text-slate-900">{item.label}</td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 font-mono">{item.ref}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {formatCurrency(item.budget)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700">
                          {formatCurrency(item.paid)}
                        </td>
                        <td className="py-2.5 px-4 text-xs font-medium">
                          <span
                            className={
                              statusLabel === 'Paid'
                                ? 'text-emerald-700'
                                : statusLabel === 'Partial'
                                  ? 'text-amber-700'
                                  : 'text-slate-500'
                            }
                          >
                            {statusLabel}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Case Transaction History */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100">
                <h3 className="text-base font-semibold text-slate-900">
                  Case Financial Transaction History ({detail.transactions.length})
                </h3>
              </div>
              {detail.transactions.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  No financial transactions recorded for this case yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Date</th>
                        <th className="py-2.5 px-4 font-medium">Type</th>
                        <th className="py-2.5 px-4 font-medium">Description</th>
                        <th className="py-2.5 px-4 font-medium">Funding Breakdown</th>
                        <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                        <th className="py-2.5 px-4 font-medium">By / Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detail.transactions.map((tx) => (
                        <tr key={tx.id}>
                          <td className="py-2.5 px-4 font-mono text-xs text-slate-600">
                            {tx.txDate}
                          </td>
                          <td className="py-2.5 px-4 font-medium text-slate-900">
                            <div>{tx.entryType}</div>
                            {tx.paymentPurpose === 'ADDITIONAL_EXPENSE' && (
                              <span className="inline-block mt-0.5 rounded bg-violet-50 border border-violet-200 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">
                                Additional Client Expense
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-slate-700">
                            <div>{tx.description}</div>
                            {tx.entryType === 'Stamp Duty' && (tx.additionalCharges || 0) > 0 && (
                              <div className="text-xs font-mono text-violet-700">
                                Stamp Duty: PKR{' '}
                                {formatCurrency(Math.max(0, tx.amount - (tx.additionalCharges || 0)))}{' '}
                                + Additional Charges: PKR {formatCurrency(tx.additionalCharges || 0)}
                              </div>
                            )}
                            {tx.otherChargesDescription && (
                              <div className="text-xs text-slate-500">
                                Other Charges: {tx.otherChargesDescription}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-600">
                            <div>{tx.accountAffected}</div>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium">
                            {tx.direction === 'INCOME' ? '+' : '−'}
                            {formatCurrency(tx.amount)}
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-500">
                            {tx.createdBy} · {tx.status}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {/* Property Modification History */}
        {detail.propertyHistory.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
              <History className="w-4 h-4 text-slate-700" />
              <h3 className="text-base font-semibold text-slate-900">
                Property Modification History ({detail.propertyHistory.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Requested At / By</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium">Mouza (Old → New)</th>
                    <th className="py-2.5 px-4 font-medium">Rate / Marla</th>
                    <th className="py-2.5 px-4 font-medium">Total Land</th>
                    <th className="py-2.5 px-4 font-medium text-right">Property Value</th>
                    {detail.financialsVisible && (
                      <th className="py-2.5 px-4 font-medium text-right">Grand Total Impact</th>
                    )}
                    <th className="py-2.5 px-4 font-medium">Reason &amp; Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detail.propertyHistory.map((h) => (
                    <tr key={h.id} className="align-top">
                      <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                        <div>{new Date(h.requestedAt).toLocaleString()}</div>
                        <div className="font-sans text-slate-900 font-medium">{h.requestedBy}</div>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-block rounded px-2 py-0.5 font-semibold ${
                            h.changeStatus === 'APPLIED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : h.changeStatus === 'PENDING_APPROVAL'
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-red-50 text-red-700'
                          }`}
                        >
                          {h.changeStatus === 'PENDING_APPROVAL' ? 'PENDING APPROVAL' : h.changeStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-800">
                        {h.oldMouza === h.newMouza
                          ? h.newMouza
                          : `${h.oldMouza} → ${h.newMouza}`}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {h.oldRatePerMarla === h.newRatePerMarla
                          ? formatCurrency(h.newRatePerMarla)
                          : `${formatCurrency(h.oldRatePerMarla)} → ${formatCurrency(
                              h.newRatePerMarla
                            )}`}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {h.oldTotalLand === h.newTotalLand
                          ? `${h.newTotalLand} M`
                          : `${h.oldTotalLand} → ${h.newTotalLand} M`}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {h.oldTotalPropertyValue === h.newTotalPropertyValue
                          ? formatCurrency(h.newTotalPropertyValue)
                          : `${formatCurrency(h.oldTotalPropertyValue)} → ${formatCurrency(
                              h.newTotalPropertyValue
                            )}`}
                      </td>
                      {detail.financialsVisible && (
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {h.oldGrandTotal === h.newGrandTotal
                            ? formatCurrency(h.newGrandTotal)
                            : `${formatCurrency(h.oldGrandTotal)} → ${formatCurrency(
                                h.newGrandTotal
                              )}`}
                        </td>
                      )}
                      <td className="py-2.5 px-4 text-slate-600 max-w-xs">
                        <div>{h.reason || '—'}</div>
                        {h.reviewedBy && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Reviewed by {h.reviewedBy}
                            {h.reviewedAt ? ` · ${new Date(h.reviewedAt).toLocaleString()}` : ''}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Mark Case Completed Modal */}
        {showCompleteModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="complete-case-title"
              className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
            >
              <h3 id="complete-case-title" className="text-base font-bold text-slate-900">
                Mark Case {c.caseId} as Completed?
              </h3>
              <p className="text-xs text-slate-600">
                Once marked <strong>Completed</strong>, Property Information, Party &amp; Reference
                Details, Tax References, and mandatory taxes (Gain Tax, Advance Tax, Stamp Duty) will
                be permanently locked. Additional Fees &amp; Charges, post-completion Additional
                Client Expenses, and Client Payments against Additional Client Expenses remain
                allowed.
              </p>
              {statusError && (
                <div role="alert" className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                  {statusError}
                </div>
              )}
              <div>
                <label htmlFor="complete-case-note" className="block text-xs font-medium text-slate-700 mb-1">
                  Completion Note (Optional)
                </label>
                <input
                  id="complete-case-note"
                  type="text"
                  value={completeReason}
                  onChange={(e) => setCompleteReason(e.target.value)}
                  placeholder="e.g. Mutation & deed handed over to client"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={statusSaving}
                  onClick={() => setShowCompleteModal(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={statusSaving}
                  onClick={() => void handleMarkCompleted()}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {statusSaving ? 'Locking...' : 'Confirm & Mark Completed'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Admin Exceptional Reopen Modal */}
        {showReopenModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="reopen-case-title"
              className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
            >
              <h3 id="reopen-case-title" className="text-base font-bold text-slate-900">
                Administrator Exceptional Reopen — {c.caseId}
              </h3>
              <p className="text-xs text-slate-600">
                Reopening a Completed case is an exceptional administrative action recorded
                permanently in the Audit Log.
              </p>
              {statusError && (
                <div role="alert" className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                  {statusError}
                </div>
              )}
              <form onSubmit={handleExceptionalReopen} className="space-y-3">
                <div>
                  <label htmlFor="reopen-case-reason" className="block text-xs font-medium text-slate-700 mb-1">
                    Audit Log Justification Reason (Mandatory)
                  </label>
                  <input
                    id="reopen-case-reason"
                    type="text"
                    required
                    value={reopenReason}
                    onChange={(e) => setReopenReason(e.target.value)}
                    placeholder="Explain why this Completed case must be reopened"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={statusSaving}
                    onClick={() => setShowReopenModal(false)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={statusSaving}
                    className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    {statusSaving ? 'Reopening...' : 'Confirm Exceptional Reopen'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (selectedCaseId && detailLoading) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading case details...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Case Management</h2>
          <p className="text-sm text-slate-500">
            Search cases by Case ID, Application ID, Client, Reference, Seller, or Purchaser
          </p>
        </div>
        {canAddCase && (
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 whitespace-nowrap self-start"
          >
            <Plus className="w-4 h-4" />
            <span>{showCreateForm ? 'Close Case Form' : 'Create New Case'}</span>
          </button>
        )}
      </div>

      {/* Case Creation Form */}
      {showCreateForm && canAddCase && (
        <form
          onSubmit={handleCreateCase}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
        >
          <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-slate-900">New Property Transfer Case</h3>
              <p className="text-xs text-slate-500">
                Case ID is generated automatically. Taxes and Grand Total update in real time.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500">Case ID: Automatic</span>
          </div>

          {formError && (
            <div role="alert" className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700">
              {formError}
            </div>
          )}

          {/* Section 1: Reference (Top, Optional) */}
          <div className="bg-slate-50/75 border border-slate-200 rounded-lg p-4 space-y-3">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">Reference (Optional)</h4>
              <p className="text-xs text-slate-500">
                Person who brought the Seller and Purchaser to the company (the Seller may also be
                the reference).
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="case-ref-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Reference Name
                </label>
                <input
                  id="case-ref-name"
                  type="text"
                  value={referenceName}
                  onChange={(e) => setReferenceName(e.target.value)}
                  placeholder="Optional referrer name"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="case-ref-mobile" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Reference Mobile Number
                </label>
                <input
                  id="case-ref-mobile"
                  type="text"
                  inputMode="numeric"
                  value={referenceMobile}
                  onChange={(e) => setReferenceMobile(formatMobileInput(e.target.value))}
                  placeholder="03XX-XXXXXXX"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Seller Information */}
          <div className="border border-slate-200 rounded-lg p-4 space-y-3">
            <h4 className="text-sm font-semibold text-slate-900">Seller Information</h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="case-seller-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Seller Name
                </label>
                <input
                  id="case-seller-name"
                  type="text"
                  required
                  value={sellerName}
                  onChange={(e) => setSellerName(e.target.value)}
                  placeholder="Full name of seller"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="case-seller-cnic" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Seller CNIC
                </label>
                <input
                  id="case-seller-cnic"
                  type="text"
                  inputMode="numeric"
                  required
                  value={sellerCnic}
                  onChange={(e) => setSellerCnic(formatCNICInput(e.target.value))}
                  placeholder="XXXXX-XXXXXXX-X"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="case-seller-mobile" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Seller Mobile Number
                </label>
                <input
                  id="case-seller-mobile"
                  type="text"
                  inputMode="numeric"
                  required
                  value={sellerMobile}
                  onChange={(e) => setSellerMobile(formatMobileInput(e.target.value))}
                  placeholder="03XX-XXXXXXX"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              <div>
                <label htmlFor="case-seller-relation" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Son of / Daughter of / Wife of (S/O, D/O, W/O) (Optional)
                </label>
                <input
                  id="case-seller-relation"
                  type="text"
                  value={sellerRelation}
                  onChange={(e) => setSellerRelation(e.target.value)}
                  placeholder="e.g. S/O Muhammad Akram, D/O ..., or W/O ..."
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="case-seller-address" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Seller Address (Optional)
                </label>
                <input
                  id="case-seller-address"
                  type="text"
                  value={sellerAddress}
                  onChange={(e) => setSellerAddress(e.target.value)}
                  placeholder="Full residential or mailing address"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Section 3: Purchaser Information */}
          <div className="border border-slate-200 rounded-lg p-4 space-y-3">
            <h4 className="text-sm font-semibold text-slate-900">Purchaser Information</h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="case-purchaser-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Purchaser Name
                </label>
                <input
                  id="case-purchaser-name"
                  type="text"
                  required
                  value={purchaserName}
                  onChange={(e) => setPurchaserName(e.target.value)}
                  placeholder="Full name of purchaser"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="case-purchaser-cnic" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Purchaser CNIC
                </label>
                <input
                  id="case-purchaser-cnic"
                  type="text"
                  inputMode="numeric"
                  required
                  value={purchaserCnic}
                  onChange={(e) => setPurchaserCnic(formatCNICInput(e.target.value))}
                  placeholder="XXXXX-XXXXXXX-X"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="case-purchaser-mobile" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Purchaser Mobile Number
                </label>
                <input
                  id="case-purchaser-mobile"
                  type="text"
                  inputMode="numeric"
                  required
                  value={purchaserMobile}
                  onChange={(e) => setPurchaserMobile(formatMobileInput(e.target.value))}
                  placeholder="03XX-XXXXXXX"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              <div>
                <label htmlFor="case-purchaser-relation" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Son of / Daughter of / Wife of (S/O, D/O, W/O) (Optional)
                </label>
                <input
                  id="case-purchaser-relation"
                  type="text"
                  value={purchaserRelation}
                  onChange={(e) => setPurchaserRelation(e.target.value)}
                  placeholder="e.g. S/O Muhammad Akram, D/O ..., or W/O ..."
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="case-purchaser-address" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Purchaser Address (Optional)
                </label>
                <input
                  id="case-purchaser-address"
                  type="text"
                  value={purchaserAddress}
                  onChange={(e) => setPurchaserAddress(e.target.value)}
                  placeholder="Full residential or mailing address"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="case-app-id" className="block text-sm font-medium text-slate-700 mb-1.5">
                Application ID (Manual &amp; Unique)
              </label>
              <input
                id="case-app-id"
                type="text"
                required
                value={applicationId}
                onChange={(e) => setApplicationId(e.target.value)}
                placeholder="e.g. APP-2026-001"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="case-client-id" className="block text-sm font-medium text-slate-700 mb-1.5">
                Client ID (Linked to Profile)
              </label>
              <select
                id="case-client-id"
                required
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="">Select Client CNIC...</option>
                {clientsList.map((cl) => (
                  <option key={cl.clientId} value={cl.clientId}>
                    {cl.clientId} — {cl.clientName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="case-client-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                Client Name (Automatic)
              </label>
              <input
                id="case-client-name"
                type="text"
                readOnly
                value={selectedClientName}
                placeholder="Auto-filled from Client Profile"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-700"
              />
            </div>

            <div>
              <label htmlFor="case-mouza" className="block text-sm font-medium text-slate-700 mb-1.5">
                Mouza
              </label>
              <input
                id="case-mouza"
                type="text"
                required
                value={mouza}
                onChange={(e) => setMouza(e.target.value)}
                placeholder="Enter Mouza name"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="case-rate" className="block text-sm font-medium text-slate-700 mb-1.5">
                Rate per Marla (PKR)
              </label>
              <input
                id="case-rate"
                type="number"
                min="0"
                step="any"
                required
                value={ratePerMarla}
                onChange={(e) => setRatePerMarla(e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="case-land" className="block text-sm font-medium text-slate-700 mb-1.5">
                Total Land (Marla)
              </label>
              <input
                id="case-land"
                type="number"
                min="0"
                step="any"
                required
                value={totalLand}
                onChange={(e) => setTotalLand(e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {/* Automatic Property Value + Filer/Non-Filer Radio Buttons */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-slate-100 pt-4">
            <div>
              <div className="text-sm font-medium text-slate-700 mb-1.5">
                Total Property Value (Automatic)
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-base font-mono font-semibold tabular-nums text-slate-900">
                PKR {formatCurrency(liveValuation.totalPropertyValue)}
              </div>
            </div>

            <fieldset>
              <legend className="text-sm font-medium text-slate-700 mb-1.5">Seller Status</legend>
              <div className="flex items-center gap-3">
                <label
                  className={`flex-1 flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium cursor-pointer transition-colors ${
                    sellerStatus === 'Filer'
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <input
                    type="radio"
                    name="sellerStatus"
                    value="Filer"
                    checked={sellerStatus === 'Filer'}
                    onChange={() => setSellerStatus('Filer')}
                    className="accent-emerald-600"
                  />
                  <span>Filer</span>
                </label>
                <label
                  className={`flex-1 flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium cursor-pointer transition-colors ${
                    sellerStatus === 'Non-Filer'
                      ? 'border-orange-500 bg-orange-50 text-orange-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <input
                    type="radio"
                    name="sellerStatus"
                    value="Non-Filer"
                    checked={sellerStatus === 'Non-Filer'}
                    onChange={() => setSellerStatus('Non-Filer')}
                    className="accent-orange-600"
                  />
                  <span>Non-Filer</span>
                </label>
              </div>
            </fieldset>

            <fieldset>
              <legend className="text-sm font-medium text-slate-700 mb-1.5">Purchaser Status</legend>
              <div className="flex items-center gap-3">
                <label
                  className={`flex-1 flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium cursor-pointer transition-colors ${
                    purchaserStatus === 'Filer'
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <input
                    type="radio"
                    name="purchaserStatus"
                    value="Filer"
                    checked={purchaserStatus === 'Filer'}
                    onChange={() => setPurchaserStatus('Filer')}
                    className="accent-emerald-600"
                  />
                  <span>Filer</span>
                </label>
                <label
                  className={`flex-1 flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium cursor-pointer transition-colors ${
                    purchaserStatus === 'Non-Filer'
                      ? 'border-orange-500 bg-orange-50 text-orange-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <input
                    type="radio"
                    name="purchaserStatus"
                    value="Non-Filer"
                    checked={purchaserStatus === 'Non-Filer'}
                    onChange={() => setPurchaserStatus('Non-Filer')}
                    className="accent-orange-600"
                  />
                  <span>Non-Filer</span>
                </label>
              </div>
            </fieldset>
          </div>

          {/* Mandatory Calculated Taxes + Section 6 Inline Tax & Fee References */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
            <div className="space-y-2.5">
              <div>
                <div className="text-xs text-slate-500">
                  Seller Gain Tax ({sellerStatus === 'Filer' ? '2.75%' : '11.5%'})
                </div>
                <div className="mt-1 text-base font-mono font-semibold tabular-nums text-slate-900">
                  PKR {formatCurrency(liveValuation.sellerGainTax)}
                </div>
              </div>
              <div>
                <label htmlFor="create-seller-psid" className="block text-xs font-medium text-slate-700 mb-1">
                  Seller Gain Tax: PSID (Optional)
                </label>
                <input
                  id="create-seller-psid"
                  type="text"
                  value={createSellerPsid}
                  onChange={(e) => setCreateSellerPsid(e.target.value)}
                  placeholder="Enter PSID if available"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <div>
                <div className="text-xs text-slate-500">
                  Purchaser Advance Tax ({purchaserStatus === 'Filer' ? '1.25%' : '10.5%'})
                </div>
                <div className="mt-1 text-base font-mono font-semibold tabular-nums text-slate-900">
                  PKR {formatCurrency(liveValuation.purchaserAdvanceTax)}
                </div>
              </div>
              <div>
                <label htmlFor="create-purchaser-psid" className="block text-xs font-medium text-slate-700 mb-1">
                  Purchaser Advance Tax: PSID (Optional)
                </label>
                <input
                  id="create-purchaser-psid"
                  type="text"
                  value={createPurchaserPsid}
                  onChange={(e) => setCreatePurchaserPsid(e.target.value)}
                  placeholder="Enter PSID if available"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <div>
                <div className="text-xs text-slate-500">Stamp Duty (1%)</div>
                <div className="mt-1 text-base font-mono font-semibold tabular-nums text-slate-900">
                  PKR {formatCurrency(liveValuation.stampDuty)}
                </div>
              </div>
              <div>
                <label htmlFor="create-stamp-number" className="block text-xs font-medium text-slate-700 mb-1">
                  Stamp Duty: Stamp Number (Optional)
                </label>
                <input
                  id="create-stamp-number"
                  type="text"
                  value={createStampNumber}
                  onChange={(e) => setCreateStampNumber(e.target.value)}
                  placeholder="Enter Stamp Number if available"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Optional Charges */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label htmlFor="case-reg-fee" className="block text-sm font-medium text-slate-700 mb-1.5">
                Registration Fee (Optional)
              </label>
              <input
                id="case-reg-fee"
                type="number"
                min="0"
                step="any"
                value={registrationFee}
                onChange={(e) => setRegistrationFee(e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="case-app-fee" className="block text-sm font-medium text-slate-700 mb-1.5">
                Application Fee (Optional)
              </label>
              <input
                id="case-app-fee"
                type="number"
                min="0"
                step="any"
                value={applicationFee}
                onChange={(e) => setApplicationFee(e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="case-ver-fee" className="block text-sm font-medium text-slate-700 mb-1.5">
                Verification Fee (Optional)
              </label>
              <input
                id="case-ver-fee"
                type="number"
                min="0"
                step="any"
                value={verificationFee}
                onChange={(e) => setVerificationFee(e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="space-y-2">
              <div>
                <label htmlFor="case-other-fee" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Other Charges (Optional)
                </label>
                <input
                  id="case-other-fee"
                  type="number"
                  min="0"
                  step="any"
                  value={otherCharges}
                  onChange={(e) => setOtherCharges(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="case-other-desc" className="block text-xs font-medium text-slate-600 mb-1">
                  Other Charges Description
                </label>
                <input
                  id="case-other-desc"
                  type="text"
                  value={otherChargesDescription}
                  onChange={(e) => setOtherChargesDescription(e.target.value)}
                  placeholder="e.g. Document Preparation Charges"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-t border-slate-200 pt-4">
            <div>
              <div className="text-xs text-slate-500">Grand Total (Automatic)</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                PKR {formatCurrency(liveValuation.grandTotal)}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setShowCreateForm(false);
                  onClearCreateIntent?.();
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {submitting ? 'Creating Case...' : 'Create Case'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search cases by Case ID, App ID, Client, Reference, Seller, or Purchaser..."
          aria-label="Search cases"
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
          <div className="p-8 text-center text-sm text-slate-500">Loading cases...</div>
        ) : cases.length === 0 ? (
          <div className="p-8 text-center">
            <FolderOpen className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <div className="text-sm font-medium text-slate-700">No cases found</div>
            <div className="text-xs text-slate-500 mt-1">
              Create a new transfer case linked to an existing Client Profile.
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-medium">Case ID</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Application ID</th>
                  <th className="py-3 px-4 font-medium">Client</th>
                  <th className="py-3 px-4 font-medium">Mouza</th>
                  <th className="py-3 px-4 font-medium">Seller / Purchaser</th>
                  {financialsVisible && (
                    <>
                      <th className="py-3 px-4 font-medium text-right">Grand Total</th>
                      <th className="py-3 px-4 font-medium text-right">Client Balance</th>
                      <th className="py-3 px-4 font-medium text-right">Profit</th>
                    </>
                  )}
                  <th className="py-3 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cases.map((c) => (
                  <tr key={c.caseId} className="hover:bg-slate-50/75">
                    <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                      {c.caseId}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                          c.caseStatus === 'COMPLETED'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-blue-50 text-blue-700'
                        }`}
                      >
                        {c.caseStatus === 'COMPLETED' ? 'Completed' : 'Open'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">{c.applicationId}</td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{c.clientName}</div>
                      <div className="text-xs font-mono text-slate-500">{c.clientId}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-700">{c.mouza}</td>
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
                      <span className="text-slate-400 mx-1">/</span>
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
                          <div>{formatCurrency(c.financials.latestGrandTotal)}</div>
                          {c.financials.additionalClientExpenses > 0 && (
                            <div className="text-[11px] text-violet-700">
                              +Add&apos;l: {formatCurrency(c.financials.additionalClientExpenses)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700">
                          {formatCurrency(c.financials.clientBalance)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                          {formatCurrency(c.financials.companyProfit)}
                        </td>
                      </>
                    )}
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectCase(c.caseId)}
                        className="text-xs font-medium text-slate-900 hover:underline whitespace-nowrap"
                      >
                        View Case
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
