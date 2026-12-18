import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Info, X } from 'lucide-react';
import {
  addDaysIso,
  convertEstimateToInvoice,
  createId,
  formatMoney,
  getInvoiceTotals,
  getTodayIso,
  nextSequenceNumber,
  roundMoney,
} from '@/lib/calculations';
import { attachPassiveNimiLifecycle } from '@/lib/nimi-adapter';
import type { ParsedBillingDraft } from '@/lib/nimi-drafter';
import {
  buildDraftInvoiceFromKimaiEntries,
  importUnbilledFromKimai,
  recordInvoicePaymentInEzBookkeeping,
} from '@/lib/nimi-integrations';
import { createStarterWorkspace } from '@/lib/starter-data';
import {
  applyThemeToDocument,
  loadWorkspace,
  saveWorkspace,
} from '@/lib/storage';
import type {
  CatalogItem,
  CompanyProfile,
  Customer,
  Estimate,
  EstimateStatus,
  Invoice,
  InvoiceShelfWorkspace,
  InvoiceStatus,
  NavSection,
  Payment,
  ThemePreference,
} from '@/lib/types';
import { AiBillingDrafterDrawer } from './components/AiBillingDrafterDrawer';
import { CustomersView } from './components/CustomersView';
import { DashboardView } from './components/DashboardView';
import {
  DocumentEditorModal,
  type DocumentEditorInitialDraft,
} from './components/DocumentEditorModal';
import { EstimatesView, InvoicesView } from './components/DocumentsView';
import { ItemsView } from './components/ItemsView';
import { PaymentsView } from './components/PaymentsView';
import { PrintPreviewModal } from './components/PrintPreviewModal';
import { RecordPaymentModal } from './components/RecordPaymentModal';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';

interface BannerMessage {
  readonly kind: 'success' | 'info' | 'error';
  readonly testId: string;
  readonly text: string;
}

export const App: React.FC = () => {
  const todayIso = useMemo(() => getTodayIso(), []);
  const [workspace, setWorkspace] = useState<InvoiceShelfWorkspace>(() =>
    loadWorkspace(),
  );
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');

  const [editorDraft, setEditorDraft] = useState<DocumentEditorInitialDraft | null>(
    null,
  );
  const [previewInvoiceId, setPreviewInvoiceId] = useState<string | null>(null);
  const [previewEstimateId, setPreviewEstimateId] = useState<string | null>(null);
  const [paymentModalInvoiceId, setPaymentModalInvoiceId] = useState<string | null>(
    null,
  );
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiReminderInvoiceId, setAiReminderInvoiceId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [abortNonce, setAbortNonce] = useState(0);
  const [kimaiBusy, setKimaiBusy] = useState(false);
  const [ezBusyId, setEzBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);

  const integrationAbortRef = useRef<AbortController | null>(null);

  // Persist locally on every change
  useEffect(() => {
    saveWorkspace(workspace);
  }, [workspace]);

  // Apply light/dark/auto theme
  useEffect(() => {
    applyThemeToDocument(workspace.theme);
  }, [workspace.theme]);

  // Passive Nimi lifecycle wiring: NEVER opens Nimi Center on startup, and NEVER
  // clears local invoices on transient `nimi:scope-change({ scope: null, retained: true })`.
  useEffect(() => {
    return attachPassiveNimiLifecycle({
      onAbortInFlightWork: () => {
        integrationAbortRef.current?.abort();
        integrationAbortRef.current = null;
        setAbortNonce((n) => n + 1);
      },
    });
  }, []);

  const overdueCount = useMemo(
    () =>
      workspace.invoices.filter((inv) => {
        if (inv.status === 'draft' || inv.status === 'paid') return false;
        const total = getInvoiceTotals(inv).grandTotal;
        const bal = Math.max(0, roundMoney(total - inv.paidAmount));
        return bal > 0 && inv.dueDate < todayIso;
      }).length,
    [workspace.invoices, todayIso],
  );

  const openEstimatesCount = useMemo(
    () =>
      workspace.estimates.filter(
        (est) => est.status === 'draft' || est.status === 'sent' || est.status === 'viewed',
      ).length,
    [workspace.estimates],
  );

  // --- Invoice & Estimate CRUD ---
  const handleSaveInvoice = (invoice: Invoice) => {
    setWorkspace((prev) => {
      const exists = prev.invoices.some((i) => i.id === invoice.id);
      const invoices = exists
        ? prev.invoices.map((i) => (i.id === invoice.id ? invoice : i))
        : [invoice, ...prev.invoices];
      return { ...prev, invoices };
    });
    setEditorDraft(null);
    setActiveNav('invoices');
  };

  const handleDuplicateInvoice = (invoice: Invoice) => {
    const nextNumber = nextSequenceNumber(
      workspace.invoices.map((i) => i.number),
      workspace.company.invoicePrefix || 'INV',
    );
    const nowIso = new Date().toISOString();
    const copy: Invoice = {
      ...invoice,
      id: createId('inv'),
      number: nextNumber,
      status: 'draft',
      issueDate: todayIso,
      dueDate: addDaysIso(todayIso, workspace.company.defaultPaymentTermsDays || 14),
      paidAmount: 0,
      items: invoice.items.map((li) => ({ ...li, id: createId('li') })),
      ezBookkeepingRecordedAt: undefined,
      ezBookkeepingAccountName: undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    setWorkspace((prev) => ({ ...prev, invoices: [copy, ...prev.invoices] }));
  };

  const handleDeleteInvoice = (invoiceId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      invoices: prev.invoices.filter((i) => i.id !== invoiceId),
      payments: prev.payments.filter((p) => p.invoiceId !== invoiceId),
    }));
  };

  const handleUpdateInvoiceStatus = (invoiceId: string, status: InvoiceStatus) => {
    setWorkspace((prev) => ({
      ...prev,
      invoices: prev.invoices.map((inv) => {
        if (inv.id !== invoiceId) return inv;
        const total = getInvoiceTotals(inv).grandTotal;
        const paidAmount =
          status === 'paid' && inv.paidAmount < total ? total : inv.paidAmount;
        return {
          ...inv,
          status,
          paidAmount,
          updatedAt: new Date().toISOString(),
        };
      }),
    }));
  };

  const handleSaveEstimate = (estimate: Estimate) => {
    setWorkspace((prev) => {
      const exists = prev.estimates.some((e) => e.id === estimate.id);
      const estimates = exists
        ? prev.estimates.map((e) => (e.id === estimate.id ? estimate : e))
        : [estimate, ...prev.estimates];
      return { ...prev, estimates };
    });
    setEditorDraft(null);
    setActiveNav('estimates');
  };

  const handleDeleteEstimate = (estimateId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      estimates: prev.estimates.filter((e) => e.id !== estimateId),
    }));
  };

  const handleUpdateEstimateStatus = (estimateId: string, status: EstimateStatus) => {
    setWorkspace((prev) => ({
      ...prev,
      estimates: prev.estimates.map((est) =>
        est.id === estimateId
          ? { ...est, status, updatedAt: new Date().toISOString() }
          : est,
      ),
    }));
  };

  const handleConvertEstimate = (estimate: Estimate) => {
    const nextNumber = nextSequenceNumber(
      workspace.invoices.map((i) => i.number),
      workspace.company.invoicePrefix || 'INV',
    );
    const createdInvoice = convertEstimateToInvoice(
      estimate,
      nextNumber,
      todayIso,
      workspace.company.defaultPaymentTermsDays || 14,
    );
    setWorkspace((prev) => ({
      ...prev,
      invoices: [createdInvoice, ...prev.invoices],
      estimates: prev.estimates.map((est) =>
        est.id === estimate.id
          ? {
              ...est,
              status: 'accepted',
              convertedInvoiceId: createdInvoice.id,
              updatedAt: new Date().toISOString(),
            }
          : est,
      ),
    }));
    setPreviewEstimateId(null);
    setActiveNav('invoices');
    setBanner({
      kind: 'success',
      testId: 'invoiceshelf-action-feedback',
      text: `Converted ${estimate.number} into Draft Invoice ${createdInvoice.number}.`,
    });
  };

  // --- Payments ---
  const handleConfirmPayment = (payment: Payment) => {
    setWorkspace((prev) => {
      const nextPayments = [payment, ...prev.payments];
      const nextInvoices = prev.invoices.map((inv) => {
        if (inv.id !== payment.invoiceId) return inv;
        const paidAmount = roundMoney(inv.paidAmount + payment.amount);
        const total = getInvoiceTotals(inv).grandTotal;
        const isSettled = total > 0 && paidAmount >= total - 0.005;
        return {
          ...inv,
          paidAmount,
          status: isSettled ? ('paid' as const) : inv.status,
          updatedAt: new Date().toISOString(),
        };
      });
      return { ...prev, invoices: nextInvoices, payments: nextPayments };
    });
    setPaymentModalInvoiceId(null);
    setBanner({
      kind: 'success',
      testId: 'invoiceshelf-action-feedback',
      text: `Recorded payment ${payment.number} (${formatMoney(payment.amount, payment.currency)}).`,
    });
  };

  const handleDeletePayment = (paymentId: string) => {
    setWorkspace((prev) => {
      const target = prev.payments.find((p) => p.id === paymentId);
      const nextPayments = prev.payments.filter((p) => p.id !== paymentId);
      if (!target) return { ...prev, payments: nextPayments };

      const nextInvoices = prev.invoices.map((inv) => {
        if (inv.id !== target.invoiceId) return inv;
        const paidAmount = Math.max(0, roundMoney(inv.paidAmount - target.amount));
        const total = getInvoiceTotals(inv).grandTotal;
        const nextStatus: InvoiceStatus =
          paidAmount >= total - 0.005 && total > 0
            ? 'paid'
            : inv.status === 'paid'
              ? 'sent'
              : inv.status;
        return {
          ...inv,
          paidAmount,
          status: nextStatus,
          updatedAt: new Date().toISOString(),
        };
      });

      return { ...prev, invoices: nextInvoices, payments: nextPayments };
    });
  };

  // --- Customers & Items ---
  const handleSaveCustomer = (customer: Customer) => {
    setWorkspace((prev) => {
      const exists = prev.customers.some((c) => c.id === customer.id);
      const customers = exists
        ? prev.customers.map((c) => (c.id === customer.id ? customer : c))
        : [...prev.customers, customer];
      return { ...prev, customers };
    });
  };

  const handleDeleteCustomer = (customerId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      customers: prev.customers.filter((c) => c.id !== customerId),
    }));
  };

  const handleSaveItem = (item: CatalogItem) => {
    setWorkspace((prev) => {
      const exists = prev.catalogItems.some((i) => i.id === item.id);
      const catalogItems = exists
        ? prev.catalogItems.map((i) => (i.id === item.id ? item : i))
        : [...prev.catalogItems, item];
      return { ...prev, catalogItems };
    });
  };

  const handleDeleteItem = (itemId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      catalogItems: prev.catalogItems.filter((i) => i.id !== itemId),
    }));
  };

  const handleBillCatalogItem = (item: CatalogItem) => {
    setEditorDraft({
      kind: 'invoice',
      prefill: {
        items: [
          {
            id: createId('li'),
            itemId: item.id,
            name: item.name,
            description: item.description,
            quantity: 1,
            unit: item.unit,
            unitPrice: item.unitPrice,
            discountType: 'fixed',
            discount: 0,
            taxRate: item.taxRate,
          },
        ],
      },
    });
  };

  // --- AI Billing Drafter handoffs ---
  const ensureDraftCustomer = (
    draft: ParsedBillingDraft,
    current: InvoiceShelfWorkspace,
  ): { customerId: string; newCustomer: Customer | null } => {
    if (draft.customerId && current.customers.some((c) => c.id === draft.customerId)) {
      return { customerId: draft.customerId, newCustomer: null };
    }
    const nowIso = new Date().toISOString();
    const id = createId('cust');
    return {
      customerId: id,
      newCustomer: {
        id,
        name: draft.suggestedCustomerName || 'New Client',
        companyName: draft.suggestedCustomerName || 'New Client',
        contactName: '',
        email: '',
        phone: '',
        billingAddress: {
          street: '',
          city: '',
          state: '',
          postalCode: '',
          country: '',
        },
        currency: draft.currency,
        taxId: '',
        notes: 'Created from AI Billing Drafter.',
        createdAt: nowIso,
      },
    };
  };

  const handleCreateDraftInvoiceFromAi = (draft: ParsedBillingDraft) => {
    const nowIso = new Date().toISOString();
    setWorkspace((prev) => {
      const { customerId, newCustomer } = ensureDraftCustomer(draft, prev);
      const nextNum = nextSequenceNumber(
        prev.invoices.map((i) => i.number),
        prev.company.invoicePrefix || 'INV',
      );
      const invoice: Invoice = {
        id: createId('inv'),
        number: nextNum,
        customerId,
        status: 'draft',
        issueDate: draft.issueDate,
        dueDate: draft.dueDate,
        currency: draft.currency,
        referenceNumber: draft.referenceNumber,
        items: draft.items.map((li) => ({ ...li, id: createId('li') })),
        discountType: draft.discountType,
        discount: draft.discount,
        notes: draft.notes,
        terms: draft.terms,
        paidAmount: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return {
        ...prev,
        customers: newCustomer ? [...prev.customers, newCustomer] : prev.customers,
        invoices: [invoice, ...prev.invoices],
      };
    });
    setActiveNav('invoices');
  };

  const handleCreateDraftEstimateFromAi = (draft: ParsedBillingDraft) => {
    const nowIso = new Date().toISOString();
    setWorkspace((prev) => {
      const { customerId, newCustomer } = ensureDraftCustomer(draft, prev);
      const nextNum = nextSequenceNumber(
        prev.estimates.map((e) => e.number),
        prev.company.estimatePrefix || 'EST',
      );
      const estimate: Estimate = {
        id: createId('est'),
        number: nextNum,
        customerId,
        status: 'draft',
        issueDate: draft.issueDate,
        expiryDate: draft.dueDate,
        currency: draft.currency,
        referenceNumber: draft.referenceNumber,
        items: draft.items.map((li) => ({ ...li, id: createId('li') })),
        discountType: draft.discountType,
        discount: draft.discount,
        notes: draft.notes,
        terms: draft.terms,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return {
        ...prev,
        customers: newCustomer ? [...prev.customers, newCustomer] : prev.customers,
        estimates: [estimate, ...prev.estimates],
      };
    });
    setActiveNav('estimates');
  };

  const handleOpenAiDraftInEditor = (draft: ParsedBillingDraft) => {
    setAiDrawerOpen(false);
    setEditorDraft({
      kind: draft.docKind,
      prefill: {
        customerId: draft.customerId,
        currency: draft.currency,
        issueDate: draft.issueDate,
        dueDate: draft.dueDate,
        referenceNumber: draft.referenceNumber,
        items: draft.items,
        discountType: draft.discountType,
        discount: draft.discount,
        notes: draft.notes,
        terms: draft.terms,
      },
    });
  };

  // --- Cross-App Integration #1: Import Unbilled from Kimai ---
  const handleImportKimai = async () => {
    if (kimaiBusy) return;
    setKimaiBusy(true);
    setBanner(null);

    const controller = new AbortController();
    integrationAbortRef.current = controller;

    const outcome = await importUnbilledFromKimai({ signal: controller.signal });

    if (integrationAbortRef.current === controller) {
      integrationAbortRef.current = null;
    }
    setKimaiBusy(false);

    if (outcome.status === 'connection-required') {
      // Nimi Center opens automatically; keep UI calm without error banner.
      return;
    }
    if (outcome.status === 'completed') {
      const built = buildDraftInvoiceFromKimaiEntries(
        outcome.entries,
        workspace,
        todayIso,
      );
      setWorkspace((prev) => ({
        ...prev,
        customers: built.newCustomer
          ? [...prev.customers, built.newCustomer]
          : prev.customers,
        invoices: [built.invoice, ...prev.invoices],
      }));
      setActiveNav('invoices');
      setBanner({
        kind: 'success',
        testId: 'invoiceshelf-kimai-feedback',
        text: `Imported ${outcome.entries.length} unbilled Kimai ${outcome.entries.length === 1 ? 'entry' : 'entries'} (${built.totalHours} hrs) into Draft Invoice ${built.invoice.number} for ${built.customerName}.`,
      });
      return;
    }

    setBanner({
      kind: outcome.status === 'empty' ? 'info' : 'error',
      testId: 'invoiceshelf-kimai-feedback',
      text: outcome.message,
    });
  };

  // --- Cross-App Integration #2: Record Payment in ezBookkeeping ---
  const handleSendInvoiceToEzBookkeeping = async (invoice: Invoice) => {
    if (ezBusyId) return;
    setEzBusyId(invoice.id);
    setBanner(null);

    const customer = workspace.customers.find((c) => c.id === invoice.customerId);
    const linkedPayment = workspace.payments.find((p) => p.invoiceId === invoice.id);
    const totals = getInvoiceTotals(invoice);
    const amount = invoice.paidAmount > 0 ? invoice.paidAmount : totals.grandTotal;

    const controller = new AbortController();
    integrationAbortRef.current = controller;

    const outcome = await recordInvoicePaymentInEzBookkeeping({
      invoice,
      customerName: customer?.name ?? 'Client',
      amount,
      date: linkedPayment?.date ?? todayIso,
      paymentNumber: linkedPayment?.number,
      signal: controller.signal,
    });

    if (integrationAbortRef.current === controller) {
      integrationAbortRef.current = null;
    }
    setEzBusyId(null);

    if (outcome.status === 'connection-required') {
      return;
    }
    if (outcome.status === 'completed') {
      const recordedAt = outcome.entry.recordedAt || new Date().toISOString();
      const accountName = outcome.entry.accountName || 'Ledger';
      setWorkspace((prev) => ({
        ...prev,
        invoices: prev.invoices.map((i) =>
          i.id === invoice.id
            ? {
                ...i,
                ezBookkeepingRecordedAt: recordedAt,
                ezBookkeepingAccountName: accountName,
              }
            : i,
        ),
        payments: prev.payments.map((p) =>
          p.invoiceId === invoice.id
            ? {
                ...p,
                ezBookkeepingRecordedAt: recordedAt,
                ezBookkeepingAccountName: accountName,
              }
            : p,
        ),
      }));
      setBanner({
        kind: 'success',
        testId: 'invoiceshelf-ezbookkeeping-feedback',
        text: `Recorded ${formatMoney(amount, invoice.currency)} income for ${invoice.number} in ezBookkeeping (${accountName}).`,
      });
      return;
    }

    setBanner({
      kind: 'error',
      testId: 'invoiceshelf-ezbookkeeping-feedback',
      text: outcome.message,
    });
  };

  const handleSendPaymentToEzBookkeeping = async (
    payment: Payment,
    invoice: Invoice | undefined,
  ) => {
    if (ezBusyId) return;
    setEzBusyId(payment.id);
    setBanner(null);

    const customer = workspace.customers.find((c) => c.id === payment.customerId);
    const controller = new AbortController();
    integrationAbortRef.current = controller;

    const outcome = await recordInvoicePaymentInEzBookkeeping({
      invoice: invoice ?? {
        id: payment.invoiceId,
        number: payment.number,
        currency: payment.currency,
        issueDate: payment.date,
        dueDate: payment.date,
      },
      customerName: customer?.name ?? 'Client',
      amount: payment.amount,
      date: payment.date,
      paymentNumber: payment.number,
      signal: controller.signal,
    });

    if (integrationAbortRef.current === controller) {
      integrationAbortRef.current = null;
    }
    setEzBusyId(null);

    if (outcome.status === 'connection-required') return;

    if (outcome.status === 'completed') {
      const recordedAt = outcome.entry.recordedAt || new Date().toISOString();
      const accountName = outcome.entry.accountName || 'Ledger';
      setWorkspace((prev) => ({
        ...prev,
        payments: prev.payments.map((p) =>
          p.id === payment.id
            ? {
                ...p,
                ezBookkeepingRecordedAt: recordedAt,
                ezBookkeepingAccountName: accountName,
              }
            : p,
        ),
        invoices: prev.invoices.map((i) =>
          i.id === payment.invoiceId
            ? {
                ...i,
                ezBookkeepingRecordedAt: recordedAt,
                ezBookkeepingAccountName: accountName,
              }
            : i,
        ),
      }));
      setBanner({
        kind: 'success',
        testId: 'invoiceshelf-ezbookkeeping-feedback',
        text: `Recorded ${formatMoney(payment.amount, payment.currency)} (${payment.number}) as income in ezBookkeeping (${accountName}).`,
      });
      return;
    }

    setBanner({
      kind: 'error',
      testId: 'invoiceshelf-ezbookkeeping-feedback',
      text: outcome.message,
    });
  };

  const handleCycleTheme = () => {
    const order: readonly ThemePreference[] = ['auto', 'light', 'dark'];
    setWorkspace((prev) => {
      const next = order[(order.indexOf(prev.theme) + 1) % order.length];
      return { ...prev, theme: next };
    });
  };

  const previewInvoice =
    workspace.invoices.find((i) => i.id === previewInvoiceId) ?? null;
  const previewEstimate =
    workspace.estimates.find((e) => e.id === previewEstimateId) ?? null;
  const paymentModalInvoice =
    workspace.invoices.find((i) => i.id === paymentModalInvoiceId) ?? null;

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <Sidebar
        activeNav={activeNav}
        companyName={workspace.company.name}
        overdueCount={overdueCount}
        openEstimatesCount={openEstimatesCount}
        theme={workspace.theme}
        onSelectNav={setActiveNav}
        onOpenAiDrafter={() => {
          setAiReminderInvoiceId(null);
          setAiDrawerOpen(true);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onCycleTheme={handleCycleTheme}
      />

      <main className="no-print min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl space-y-5">
          {banner && (
            <div
              data-testid={banner.testId}
              className="flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-semibold"
              style={
                banner.kind === 'success'
                  ? {
                      backgroundColor: 'var(--color-status-green-bg)',
                      borderColor: 'var(--color-status-green)',
                      color: 'var(--color-status-green)',
                    }
                  : banner.kind === 'error'
                    ? {
                        backgroundColor: 'var(--color-status-red-bg)',
                        borderColor: 'var(--color-status-red)',
                        color: 'var(--color-status-red)',
                      }
                    : {
                        backgroundColor: 'var(--color-status-blue-bg)',
                        borderColor: 'var(--color-status-blue)',
                        color: 'var(--color-status-blue)',
                      }
              }
            >
              <div className="flex items-center gap-2">
                {banner.kind === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <Info className="h-4 w-4 shrink-0" />
                )}
                <span>{banner.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setBanner(null)}
                aria-label="Dismiss message"
                className="rounded-lg p-1 opacity-80 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {activeNav === 'dashboard' && (
            <DashboardView
              workspace={workspace}
              todayIso={todayIso}
              kimaiBusy={kimaiBusy}
              ezBusyInvoiceId={ezBusyId}
              onNavigate={setActiveNav}
              onNewInvoice={() => setEditorDraft({ kind: 'invoice' })}
              onNewEstimate={() => setEditorDraft({ kind: 'estimate' })}
              onImportKimai={() => void handleImportKimai()}
              onOpenAiDrafter={(invoiceForReminder) => {
                setAiReminderInvoiceId(invoiceForReminder?.id ?? null);
                setAiDrawerOpen(true);
              }}
              onPreviewInvoice={(inv) => setPreviewInvoiceId(inv.id)}
              onPreviewEstimate={(est) => setPreviewEstimateId(est.id)}
              onRecordPayment={(inv) => setPaymentModalInvoiceId(inv.id)}
              onSendToEzBookkeeping={(inv) => void handleSendInvoiceToEzBookkeeping(inv)}
              onConvertEstimate={handleConvertEstimate}
            />
          )}

          {activeNav === 'invoices' && (
            <InvoicesView
              workspace={workspace}
              todayIso={todayIso}
              kimaiBusy={kimaiBusy}
              ezBusyInvoiceId={ezBusyId}
              onNewInvoice={() => setEditorDraft({ kind: 'invoice' })}
              onEditInvoice={(inv) =>
                setEditorDraft({ kind: 'invoice', existingInvoice: inv })
              }
              onDuplicateInvoice={handleDuplicateInvoice}
              onDeleteInvoice={handleDeleteInvoice}
              onUpdateInvoiceStatus={handleUpdateInvoiceStatus}
              onPreviewInvoice={(inv) => setPreviewInvoiceId(inv.id)}
              onRecordPayment={(inv) => setPaymentModalInvoiceId(inv.id)}
              onSendToEzBookkeeping={(inv) => void handleSendInvoiceToEzBookkeeping(inv)}
              onImportKimai={() => void handleImportKimai()}
              onOpenAiDrafter={(invoiceForReminder) => {
                setAiReminderInvoiceId(invoiceForReminder?.id ?? null);
                setAiDrawerOpen(true);
              }}
            />
          )}

          {activeNav === 'estimates' && (
            <EstimatesView
              workspace={workspace}
              todayIso={todayIso}
              onNewEstimate={() => setEditorDraft({ kind: 'estimate' })}
              onEditEstimate={(est) =>
                setEditorDraft({ kind: 'estimate', existingEstimate: est })
              }
              onDeleteEstimate={handleDeleteEstimate}
              onUpdateEstimateStatus={handleUpdateEstimateStatus}
              onPreviewEstimate={(est) => setPreviewEstimateId(est.id)}
              onConvertEstimate={handleConvertEstimate}
              onOpenAiDrafter={() => {
                setAiReminderInvoiceId(null);
                setAiDrawerOpen(true);
              }}
            />
          )}

          {activeNav === 'customers' && (
            <CustomersView
              workspace={workspace}
              onSaveCustomer={handleSaveCustomer}
              onDeleteCustomer={handleDeleteCustomer}
            />
          )}

          {activeNav === 'items' && (
            <ItemsView
              workspace={workspace}
              onSaveItem={handleSaveItem}
              onDeleteItem={handleDeleteItem}
              onBillItem={handleBillCatalogItem}
            />
          )}

          {activeNav === 'payments' && (
            <PaymentsView
              workspace={workspace}
              ezBusyPaymentId={ezBusyId}
              onDeletePayment={handleDeletePayment}
              onSendPaymentToEzBookkeeping={(pay, inv) =>
                void handleSendPaymentToEzBookkeeping(pay, inv)
              }
            />
          )}
        </div>
      </main>

      {/* Modals & On-Demand Drawers */}
      <DocumentEditorModal
        open={editorDraft !== null}
        draft={editorDraft}
        workspace={workspace}
        todayIso={todayIso}
        onClose={() => setEditorDraft(null)}
        onSaveInvoice={handleSaveInvoice}
        onSaveEstimate={handleSaveEstimate}
      />

      <PrintPreviewModal
        open={previewInvoice !== null || previewEstimate !== null}
        invoice={previewInvoice}
        estimate={previewEstimate}
        company={workspace.company}
        customer={workspace.customers.find(
          (c) =>
            c.id === (previewInvoice?.customerId ?? previewEstimate?.customerId),
        )}
        todayIso={todayIso}
        onClose={() => {
          setPreviewInvoiceId(null);
          setPreviewEstimateId(null);
        }}
        onRecordPayment={(inv) => {
          setPreviewInvoiceId(null);
          setPaymentModalInvoiceId(inv.id);
        }}
        onSendToEzBookkeeping={(inv) => void handleSendInvoiceToEzBookkeeping(inv)}
        onConvertEstimate={handleConvertEstimate}
      />

      <RecordPaymentModal
        open={paymentModalInvoice !== null}
        invoice={paymentModalInvoice}
        customer={workspace.customers.find(
          (c) => c.id === paymentModalInvoice?.customerId,
        )}
        workspace={workspace}
        todayIso={todayIso}
        onClose={() => setPaymentModalInvoiceId(null)}
        onConfirmPayment={handleConfirmPayment}
      />

      <AiBillingDrafterDrawer
        open={aiDrawerOpen}
        workspace={workspace}
        todayIso={todayIso}
        abortNonce={abortNonce}
        initialReminderInvoiceId={aiReminderInvoiceId}
        onClose={() => setAiDrawerOpen(false)}
        onCreateDraftInvoice={handleCreateDraftInvoiceFromAi}
        onCreateDraftEstimate={handleCreateDraftEstimateFromAi}
        onOpenDraftInEditor={handleOpenAiDraftInEditor}
      />

      <SettingsModal
        open={settingsOpen}
        workspace={workspace}
        todayIso={todayIso}
        onClose={() => setSettingsOpen(false)}
        onUpdateCompany={(company: CompanyProfile) =>
          setWorkspace((prev) => ({ ...prev, company }))
        }
        onUpdateTheme={(theme: ThemePreference) =>
          setWorkspace((prev) => ({ ...prev, theme }))
        }
        onImportWorkspace={(imported) => {
          setWorkspace(imported);
          setSettingsOpen(false);
        }}
        onResetStarter={() => {
          setWorkspace(createStarterWorkspace(todayIso));
          setSettingsOpen(false);
        }}
      />
    </div>
  );
};
