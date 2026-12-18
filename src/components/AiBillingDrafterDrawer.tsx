import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  FilePlus2,
  Loader2,
  Mail,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import {
  formatMoney,
  getEffectiveInvoiceStatus,
  getInvoiceBalanceDue,
} from '@/lib/calculations';
import {
  SLOT_BILLING_DRAFTER,
  streamBillingDrafterTurn,
} from '@/lib/nimi-adapter';
import {
  buildOverdueReminderMessages,
  buildScopeToInvoiceMessages,
  parseInvoiceDraftFromAi,
  parseOverdueReminderFromAi,
  type DraftDocKind,
  type ParsedBillingDraft,
  type ParsedReminderEmail,
  type ReminderTone,
} from '@/lib/nimi-drafter';
import type { Invoice, InvoiceShelfWorkspace } from '@/lib/types';

interface AiBillingDrafterDrawerProps {
  readonly open: boolean;
  readonly workspace: InvoiceShelfWorkspace;
  readonly todayIso: string;
  readonly abortNonce: number;
  readonly initialReminderInvoiceId: string | null;
  readonly onClose: () => void;
  readonly onCreateDraftInvoice: (draft: ParsedBillingDraft) => void;
  readonly onCreateDraftEstimate: (draft: ParsedBillingDraft) => void;
  readonly onOpenDraftInEditor: (draft: ParsedBillingDraft) => void;
}

type DrawerMode = 'scope' | 'reminder';

const SCOPE_PRESETS = [
  'For Meridian Cloud Systems: 18 hrs Senior Full-Stack Engineering on billing webhooks at $145/hr, 6 hrs Product UX review at $130/hr, Net 14 ACH terms.',
  'Estimate for Atelier Nord GmbH in EUR: Design System audit (12 hrs @ €125/hr) + Component library sprint (24 hrs @ €135/hr), 5% partner discount, valid 30 days.',
  'For Solstice Commerce: Emergency checkout hotfix (5 hrs @ $145/hr) and QA accessibility verification (3 hrs @ $110/hr) with 8.25% tax.',
];

export const AiBillingDrafterDrawer: React.FC<AiBillingDrafterDrawerProps> = ({
  open,
  workspace,
  todayIso,
  abortNonce,
  initialReminderInvoiceId,
  onClose,
  onCreateDraftInvoice,
  onCreateDraftEstimate,
  onOpenDraftInEditor,
}) => {
  const [mode, setMode] = useState<DrawerMode>('scope');
  const [docKind, setDocKind] = useState<DraftDocKind>('invoice');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [scopePrompt, setScopePrompt] = useState('');

  const [reminderInvoiceId, setReminderInvoiceId] = useState<string>('');
  const [reminderTone, setReminderTone] = useState<ReminderTone>('friendly');

  const [streaming, setStreaming] = useState(false);
  const [streamedText, setStreamedText] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [parsedDraft, setParsedDraft] = useState<ParsedBillingDraft | null>(null);
  const [parsedReminder, setParsedReminder] = useState<ParsedReminderEmail | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);

  const unpaidInvoices = useMemo(
    () =>
      workspace.invoices.filter((inv) => {
        const eff = getEffectiveInvoiceStatus(inv, todayIso);
        return eff !== 'paid' && eff !== 'draft';
      }),
    [workspace.invoices, todayIso],
  );

  useEffect(() => {
    if (!open) return;
    if (initialReminderInvoiceId) {
      setMode('reminder');
      setReminderInvoiceId(initialReminderInvoiceId);
    } else if (!reminderInvoiceId && unpaidInvoices.length > 0) {
      const overdueFirst =
        unpaidInvoices.find(
          (i) => getEffectiveInvoiceStatus(i, todayIso) === 'overdue',
        ) ?? unpaidInvoices[0];
      setReminderInvoiceId(overdueFirst.id);
    }
  }, [open, initialReminderInvoiceId, unpaidInvoices, reminderInvoiceId, todayIso]);

  useEffect(() => {
    if (abortNonce > 0 && abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setStreaming(false);
    }
  }, [abortNonce]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const stopStreaming = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreaming(false);
  };

  const handleGenerateDraft = async () => {
    const trimmed = scopePrompt.trim();
    if (streaming || !trimmed) return;
    setErrorMessage(null);
    setStreamedText('');
    setParsedDraft(null);
    setNotice(null);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setStreaming(true);

    const messages = buildScopeToInvoiceMessages(
      workspace,
      trimmed,
      docKind,
      selectedCustomerId,
      todayIso,
    );

    const result = await streamBillingDrafterTurn({
      feature: 'AI Billing Drafter',
      messages,
      signal: controller.signal,
      onDelta: (_chunk, fullText) => setStreamedText(fullText),
    });

    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }
    setStreaming(false);

    if (result.status === 'connection-required') {
      // Nimi Center slides out automatically; stay calm without redundant error.
      return;
    }
    if (result.status === 'failed') {
      setErrorMessage(result.message);
      return;
    }
    if (result.status === 'completed') {
      const draft = parseInvoiceDraftFromAi(
        result.text,
        workspace,
        docKind,
        selectedCustomerId,
        todayIso,
      );
      if (draft) {
        setParsedDraft(draft);
      } else {
        setErrorMessage(
          'Could not extract structured line items from the reply. Try listing work items with hours or rates.',
        );
      }
    }
  };

  const selectedInvoice: Invoice | undefined =
    workspace.invoices.find((i) => i.id === reminderInvoiceId) ?? unpaidInvoices[0];
  const selectedInvoiceCustomer = selectedInvoice
    ? workspace.customers.find((c) => c.id === selectedInvoice.customerId)
    : undefined;

  const handleGenerateReminder = async () => {
    if (streaming || !selectedInvoice) return;
    setErrorMessage(null);
    setStreamedText('');
    setParsedReminder(null);
    setNotice(null);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setStreaming(true);

    const messages = buildOverdueReminderMessages(
      workspace,
      selectedInvoice,
      selectedInvoiceCustomer,
      reminderTone,
      todayIso,
    );

    const result = await streamBillingDrafterTurn({
      feature: 'Overdue Payment Reminder',
      messages,
      signal: controller.signal,
      onDelta: (_chunk, fullText) => setStreamedText(fullText),
    });

    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }
    setStreaming(false);

    if (result.status === 'connection-required') {
      return;
    }
    if (result.status === 'failed') {
      setErrorMessage(result.message);
      return;
    }
    if (result.status === 'completed') {
      const email = parseOverdueReminderFromAi(
        result.text,
        selectedInvoice,
        selectedInvoiceCustomer,
      );
      if (email) {
        setParsedReminder(email);
      }
    }
  };

  const handleCopyReminder = async () => {
    if (!parsedReminder) return;
    const text = `Subject: ${parsedReminder.subject}\n\n${parsedReminder.body}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="invoiceshelf-ai-drawer-title"
      data-testid="invoiceshelf-ai-drawer"
    >
      <div
        className="flex h-full w-full max-w-xl flex-col border-l shadow-2xl"
        style={{
          backgroundColor: 'var(--color-surface)',
          borderColor: 'var(--color-line-default)',
        }}
      >
        {/* Header — mounts <nimi-model-pill slot-id="billing_drafter" /> ONLY here */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
          style={{ borderBottom: '1px solid var(--color-line-light)' }}
        >
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{
                backgroundColor: 'var(--color-primary-50)',
                color: 'var(--color-primary-600)',
              }}
            >
              <Sparkles className="h-4.5 w-4.5" />
            </span>
            <div>
              <h2
                id="invoiceshelf-ai-drawer-title"
                className="text-base font-extrabold"
                style={{ color: 'var(--color-heading)' }}
              >
                AI Billing Drafter
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                AI-generated invoice drafts &amp; reminders — review figures before sending
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <nimi-model-pill slot-id={SLOT_BILLING_DRAFTER} />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI Billing Drafter"
              className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
              style={{ color: 'var(--color-muted)' }}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Mode Switcher */}
        <div
          className="px-5 py-3"
          style={{ borderBottom: '1px solid var(--color-line-light)' }}
        >
          <div
            className="grid grid-cols-2 gap-1 rounded-xl border p-1"
            style={{
              backgroundColor: 'var(--color-surface-secondary)',
              borderColor: 'var(--color-line-light)',
            }}
          >
            <button
              type="button"
              data-testid="invoiceshelf-ai-mode-scope"
              onClick={() => {
                setMode('scope');
                setErrorMessage(null);
              }}
              className="rounded-lg px-3 py-1.5 text-xs font-bold transition-colors"
              style={
                mode === 'scope'
                  ? {
                      backgroundColor: 'var(--color-surface)',
                      color: 'var(--color-primary-600)',
                    }
                  : { color: 'var(--color-muted)' }
              }
            >
              Scope → Invoice / Estimate
            </button>
            <button
              type="button"
              data-testid="invoiceshelf-ai-mode-reminder"
              onClick={() => {
                setMode('reminder');
                setErrorMessage(null);
              }}
              className="rounded-lg px-3 py-1.5 text-xs font-bold transition-colors"
              style={
                mode === 'reminder'
                  ? {
                      backgroundColor: 'var(--color-surface)',
                      color: 'var(--color-primary-600)',
                    }
                  : { color: 'var(--color-muted)' }
              }
            >
              Overdue Payment Reminder
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {mode === 'scope' ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="ai-doc-kind">
                    Draft Type
                  </label>
                  <select
                    id="ai-doc-kind"
                    value={docKind}
                    onChange={(e) => setDocKind(e.target.value as DraftDocKind)}
                    className="is-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
                  >
                    <option value="invoice">Draft Invoice</option>
                    <option value="estimate">Draft Estimate</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="ai-customer">
                    Client (Optional)
                  </label>
                  <select
                    id="ai-customer"
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="is-input w-full rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="">Detect from notes</option>
                    {workspace.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.currency})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold" htmlFor="ai-scope-input">
                  Project Scope or Work Notes
                </label>
                <textarea
                  id="ai-scope-input"
                  data-testid="invoiceshelf-ai-scope-input"
                  rows={4}
                  value={scopePrompt}
                  onChange={(e) => setScopePrompt(e.target.value)}
                  placeholder="Describe completed work, deliverables, hours, rates, or payment terms..."
                  className="is-input w-full rounded-xl px-3 py-2 text-xs leading-relaxed"
                />
                <div className="flex flex-wrap gap-1.5">
                  {SCOPE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setScopePrompt(preset)}
                      className="rounded-lg border px-2.5 py-1 text-left text-[11px] font-medium transition-colors hover:border-indigo-500"
                      style={{
                        borderColor: 'var(--color-line-light)',
                        backgroundColor: 'var(--color-surface-secondary)',
                        color: 'var(--color-muted)',
                      }}
                    >
                      {preset.slice(0, 72)}…
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="invoiceshelf-ai-generate-draft-btn"
                  disabled={streaming || !scopePrompt.trim()}
                  onClick={() => void handleGenerateDraft()}
                  className="is-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold"
                >
                  {streaming ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {streaming
                      ? 'Drafting line items...'
                      : `Generate ${docKind === 'invoice' ? 'Invoice' : 'Estimate'} Draft`}
                  </span>
                </button>
                {streaming && (
                  <button
                    type="button"
                    onClick={stopStreaming}
                    className="is-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                  >
                    <Square className="h-3 w-3" />
                    Stop
                  </button>
                )}
              </div>

              {errorMessage && (
                <div
                  className="rounded-xl px-3.5 py-2.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--color-status-red-bg)',
                    color: 'var(--color-status-red)',
                  }}
                >
                  {errorMessage}
                </div>
              )}

              {notice && (
                <div
                  className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--color-status-green-bg)',
                    color: 'var(--color-status-green)',
                  }}
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{notice}</span>
                </div>
              )}

              {parsedDraft && (
                <div
                  data-testid="invoiceshelf-ai-draft-card"
                  className="space-y-3 rounded-2xl border p-4"
                  style={{
                    borderColor: 'var(--color-primary-300)',
                    backgroundColor: 'var(--color-primary-50)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div
                        className="text-[11px] font-extrabold tracking-wide uppercase"
                        style={{ color: 'var(--color-primary-600)' }}
                      >
                        Ready-to-Save {parsedDraft.docKind === 'invoice' ? 'Invoice' : 'Estimate'} Draft
                      </div>
                      <h3
                        className="mt-0.5 text-sm font-extrabold"
                        style={{ color: 'var(--color-heading)' }}
                      >
                        {workspace.customers.find((c) => c.id === parsedDraft.customerId)
                          ?.name ?? parsedDraft.suggestedCustomerName}
                      </h3>
                      <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                        Issued {parsedDraft.issueDate} ·{' '}
                        {parsedDraft.docKind === 'invoice' ? 'Due' : 'Expires'}{' '}
                        {parsedDraft.dueDate}
                      </div>
                    </div>
                    <div className="tabular-nums text-right">
                      <div
                        className="text-lg font-black"
                        style={{ color: 'var(--color-heading)' }}
                      >
                        {formatMoney(parsedDraft.totals.grandTotal, parsedDraft.currency)}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                        {parsedDraft.items.length} line{' '}
                        {parsedDraft.items.length === 1 ? 'item' : 'items'}
                      </div>
                    </div>
                  </div>

                  <div
                    className="divide-y rounded-xl border"
                    style={{
                      backgroundColor: 'var(--color-surface)',
                      borderColor: 'var(--color-line-light)',
                    }}
                  >
                    {parsedDraft.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-start justify-between gap-2 px-3 py-2 text-xs"
                        style={{ borderColor: 'var(--color-line-light)' }}
                      >
                        <div>
                          <div className="font-bold" style={{ color: 'var(--color-heading)' }}>
                            {item.name}
                          </div>
                          {item.description && (
                            <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                              {item.description}
                            </div>
                          )}
                        </div>
                        <div className="tabular-nums shrink-0 text-right">
                          <div className="font-bold" style={{ color: 'var(--color-heading)' }}>
                            {item.quantity} {item.unit} ×{' '}
                            {formatMoney(item.unitPrice, parsedDraft.currency)}
                          </div>
                          {item.taxRate > 0 && (
                            <div className="text-[10px]" style={{ color: 'var(--color-muted)' }}>
                              +{item.taxRate}% tax
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {parsedDraft.terms && (
                    <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                      Terms: {parsedDraft.terms}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      data-testid="invoiceshelf-ai-create-invoice-btn"
                      onClick={() => {
                        onCreateDraftInvoice(parsedDraft);
                        setNotice('Draft invoice created and added to Invoices.');
                        setParsedDraft(null);
                      }}
                      className="is-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold"
                    >
                      <FilePlus2 className="h-3.5 w-3.5" />
                      <span>Create Draft Invoice</span>
                    </button>

                    <button
                      type="button"
                      data-testid="invoiceshelf-ai-create-estimate-btn"
                      onClick={() => {
                        onCreateDraftEstimate(parsedDraft);
                        setNotice('Draft estimate created and added to Estimates.');
                        setParsedDraft(null);
                      }}
                      className="is-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                    >
                      <span>Save as Estimate</span>
                    </button>

                    <button
                      type="button"
                      data-testid="invoiceshelf-ai-edit-draft-btn"
                      onClick={() => onOpenDraftInEditor(parsedDraft)}
                      className="is-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Open in Editor</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="ai-reminder-invoice">
                    Unpaid or Overdue Invoice
                  </label>
                  <select
                    id="ai-reminder-invoice"
                    data-testid="invoiceshelf-ai-reminder-select"
                    value={selectedInvoice?.id ?? ''}
                    onChange={(e) => setReminderInvoiceId(e.target.value)}
                    className="is-input w-full rounded-xl px-3 py-2 text-xs font-medium"
                  >
                    {unpaidInvoices.map((inv) => {
                      const cust = workspace.customers.find(
                        (c) => c.id === inv.customerId,
                      );
                      const bal = getInvoiceBalanceDue(inv);
                      const eff = getEffectiveInvoiceStatus(inv, todayIso);
                      return (
                        <option key={inv.id} value={inv.id}>
                          {inv.number} · {cust?.name ?? 'Client'} ·{' '}
                          {formatMoney(bal, inv.currency)} ({eff.toUpperCase()})
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <span className="mb-1.5 block text-xs font-bold">Reminder Tone</span>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'friendly', label: 'Friendly' },
                        { id: 'firm', label: 'Polite & Firm' },
                        { id: 'final', label: 'Final Notice' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setReminderTone(opt.id)}
                        className="rounded-xl border px-3 py-2 text-xs font-bold transition-colors"
                        style={
                          reminderTone === opt.id
                            ? {
                                borderColor: 'var(--color-primary-500)',
                                backgroundColor: 'var(--color-primary-50)',
                                color: 'var(--color-primary-600)',
                              }
                            : {
                                borderColor: 'var(--color-line-light)',
                                color: 'var(--color-muted)',
                              }
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="invoiceshelf-ai-generate-reminder-btn"
                  disabled={streaming || !selectedInvoice}
                  onClick={() => void handleGenerateReminder()}
                  className="is-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold"
                >
                  {streaming ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Mail className="h-3.5 w-3.5" />
                  )}
                  <span>{streaming ? 'Drafting email...' : 'Draft Reminder Email'}</span>
                </button>
                {streaming && (
                  <button
                    type="button"
                    onClick={stopStreaming}
                    className="is-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                  >
                    <Square className="h-3 w-3" />
                    Stop
                  </button>
                )}
              </div>

              {errorMessage && (
                <div
                  className="rounded-xl px-3.5 py-2.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--color-status-red-bg)',
                    color: 'var(--color-status-red)',
                  }}
                >
                  {errorMessage}
                </div>
              )}

              {parsedReminder && (
                <div
                  data-testid="invoiceshelf-ai-reminder-card"
                  className="space-y-3 rounded-2xl border p-4"
                  style={{
                    borderColor: 'var(--color-line-default)',
                    backgroundColor: 'var(--color-surface-secondary)',
                  }}
                >
                  <div>
                    <div
                      className="text-[10px] font-bold uppercase"
                      style={{ color: 'var(--color-muted)' }}
                    >
                      Subject
                    </div>
                    <div
                      className="mt-0.5 text-xs font-extrabold"
                      style={{ color: 'var(--color-heading)' }}
                    >
                      {parsedReminder.subject}
                    </div>
                  </div>
                  <div>
                    <div
                      className="text-[10px] font-bold uppercase"
                      style={{ color: 'var(--color-muted)' }}
                    >
                      Email Body
                    </div>
                    <pre
                      className="mt-1 whitespace-pre-wrap rounded-xl border p-3 font-sans text-xs leading-relaxed"
                      style={{
                        backgroundColor: 'var(--color-surface)',
                        borderColor: 'var(--color-line-light)',
                        color: 'var(--color-body)',
                      }}
                    >
                      {parsedReminder.body}
                    </pre>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyReminder()}
                      className="is-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold"
                    >
                      {copiedEmail ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copiedEmail ? 'Copied!' : 'Copy Email'}</span>
                    </button>
                    {selectedInvoiceCustomer?.email && (
                      <a
                        href={`mailto:${encodeURIComponent(selectedInvoiceCustomer.email)}?subject=${encodeURIComponent(parsedReminder.subject)}&body=${encodeURIComponent(parsedReminder.body)}`}
                        className="is-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold"
                      >
                        <Mail className="h-3.5 w-3.5" />
                        <span>Open in Mail App</span>
                      </a>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {streamedText && (
            <div className="space-y-1.5">
              <div
                className="text-[11px] font-bold tracking-wider uppercase"
                style={{ color: 'var(--color-muted)' }}
              >
                Model Output
              </div>
              <pre
                data-testid="invoiceshelf-ai-output"
                className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl border p-3 font-mono text-[11px] leading-relaxed"
                style={{
                  borderColor: 'var(--color-line-light)',
                  backgroundColor: 'var(--color-surface-secondary)',
                }}
              >
                {streamedText}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
