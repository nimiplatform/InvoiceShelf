import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NimiRequireRuntimeResult, NimiShellElement } from '@nimiplatform/app-shell';

const mocks = vi.hoisted(() => ({
  requireNimiRuntime: vi.fn<(...args: unknown[]) => Promise<NimiRequireRuntimeResult>>(),
  getNimiShell: vi.fn<() => NimiShellElement | null>(),
  waitForNimiShell: vi.fn<() => Promise<NimiShellElement>>(),
  isNimiSlotReady: vi.fn(() => true),
}));

vi.mock('@nimiplatform/app-shell', () => ({
  NIMI_CONNECTION_REQUIRED_REASON_CODE: 'NIMI_CONNECTION_REQUIRED',
  isNimiConnectionRequiredResult: (value: unknown) =>
    Boolean(
      value &&
        typeof value === 'object' &&
        (value as { ok?: unknown }).ok === false &&
        (value as { reasonCode?: unknown }).reasonCode === 'NIMI_CONNECTION_REQUIRED',
    ),
  isNimiSlotReady: mocks.isNimiSlotReady,
  requireNimiRuntime: mocks.requireNimiRuntime,
  getNimiShell: mocks.getNimiShell,
  waitForNimiShell: mocks.waitForNimiShell,
}));

import { App } from '@/App';
import {
  attachPassiveNimiLifecycle,
  SLOT_BILLING_DRAFTER,
  streamBillingDrafterTurn,
} from '@/lib/nimi-adapter';
import {
  buildOverdueReminderMessages,
  buildScopeToInvoiceMessages,
  parseInvoiceDraftFromAi,
  parseOverdueReminderFromAi,
} from '@/lib/nimi-drafter';
import {
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
  KIMAI_LIST_UNBILLED_OPERATION,
  KIMAI_TIMESHEETS_INTEGRATION_ID,
} from '@/lib/nimi-integrations';
import { createStarterWorkspace } from '@/lib/starter-data';

function createMockShellElement(): NimiShellElement {
  return document.createElement('nimi-shell') as unknown as NimiShellElement;
}

describe('InvoiceShelf AI Billing Drafter prompt, parser, and stream cancellation', () => {
  it('grounds Scope-to-Invoice prompt and parses structured line items with computed totals', () => {
    const ws = createStarterWorkspace('2026-12-18');
    const messages = buildScopeToInvoiceMessages(
      ws,
      'For Meridian Cloud Systems: 12 hrs engineering at $145/hr and 4 hrs UX design at $130/hr, Net 14.',
      'invoice',
      '',
      '2026-12-18',
    );
    expect(messages[0].role).toBe('system');
    expect(messages[0].text).toContain('Meridian Cloud Systems');
    expect(messages[0].text).toContain('Senior Full-Stack Engineering');

    const aiReply = [
      'Here is your itemized draft invoice for Meridian Cloud Systems.',
      '```json',
      JSON.stringify({
        customerName: 'Meridian Cloud Systems',
        currency: 'USD',
        issueDate: '2026-12-18',
        dueDate: '2027-01-01',
        referenceNumber: 'PO-4800',
        discountType: 'fixed',
        discount: 60,
        items: [
          {
            name: 'Senior Full-Stack Engineering',
            description: 'Webhook delivery pipeline',
            quantity: 12,
            unit: 'hr',
            unitPrice: 145,
            taxRate: 0,
          },
          {
            name: 'Product UX & Design System',
            description: 'Dashboard alert states',
            quantity: 4,
            unit: 'hr',
            unitPrice: 130,
            taxRate: 0,
          },
        ],
        notes: 'Thank you for the collaboration!',
        terms: 'Net 14 via ACH.',
      }),
      '```',
    ].join('\n');

    const draft = parseInvoiceDraftFromAi(aiReply, ws, 'invoice', '', '2026-12-18');
    expect(draft).not.toBeNull();
    expect(draft!.customerId).toBe('cust-meridian');
    expect(draft!.items).toHaveLength(2);
    expect(draft!.totals.subtotal).toBe(2260);
    expect(draft!.totals.documentDiscountAmount).toBe(60);
    expect(draft!.totals.grandTotal).toBe(2200);
  });

  it('builds grounded overdue reminder prompts and parses JSON or Subject: email replies', () => {
    const ws = createStarterWorkspace('2026-12-18');
    const overdue = ws.invoices.find((i) => i.number === 'INV-000104')!;
    const customer = ws.customers.find((c) => c.id === overdue.customerId);

    const msgs = buildOverdueReminderMessages(ws, overdue, customer, 'friendly', '2026-12-18');
    expect(msgs[1].text).toContain('INV-000104');
    expect(msgs[1].text).toContain('Solstice Commerce');

    const jsonEmail = parseOverdueReminderFromAi(
      '```json\n{"subject":"Friendly Reminder: Invoice INV-000104","body":"Hi Hannah, checking in on INV-000104."}\n```',
      overdue,
      customer,
    );
    expect(jsonEmail?.subject).toBe('Friendly Reminder: Invoice INV-000104');
    expect(jsonEmail?.body).toContain('INV-000104');

    const plainEmail = parseOverdueReminderFromAi(
      'Subject: Checking in on INV-000104\n\nHello Hannah,\nJust a quick follow-up.',
      overdue,
      customer,
    );
    expect(plainEmail?.subject).toBe('Checking in on INV-000104');
    expect(plainEmail?.body).toContain('Just a quick follow-up.');
  });

  it('cancels in-flight billing_drafter stream cleanly when scope.signal aborts', async () => {
    const scopeAbort = new AbortController();
    const cancelFn = vi.fn().mockResolvedValue(undefined);
    let releaseSecond!: () => void;
    const waitSecond = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });

    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: scopeAbort.signal,
        features: {} as never,
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockResolvedValue({
                cancel: cancelFn,
                async *[Symbol.asyncIterator]() {
                  yield { type: 'delta', sequence: '1', traceId: 't1', itemIndex: 0, text: 'Drafting ' };
                  await waitSecond;
                  yield { type: 'delta', sequence: '2', traceId: 't1', itemIndex: 0, text: 'more' };
                },
              }),
            },
          },
        } as never,
      },
    });

    const chunks: string[] = [];
    const result = await streamBillingDrafterTurn({
      feature: 'AI Billing Drafter',
      messages: [{ role: 'user', text: 'Draft invoice' }],
      onDelta: (chunk) => {
        chunks.push(chunk);
        scopeAbort.abort();
        releaseSecond();
      },
    });

    expect(result.status).toBe('canceled');
    expect(chunks).toEqual(['Drafting ']);
    expect(cancelFn).toHaveBeenCalledTimes(1);
    expect(mocks.requireNimiRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ai',
        slotId: SLOT_BILLING_DRAFTER,
      }),
    );
  });
});

describe('InvoiceShelf App UI: passive boot, studio workflows, AI Drafter, Kimai, ezBookkeeping & transient disconnect safety', () => {
  let shellEl: NimiShellElement;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    shellEl = createMockShellElement();
    document.body.appendChild(shellEl);
    mocks.getNimiShell.mockReturnValue(shellEl);
    mocks.waitForNimiShell.mockResolvedValue(shellEl);
  });

  afterEach(() => {
    shellEl.remove();
  });

  it('boots passively with KPI cards & chart, zero startup runtime prompt, zero permanent model-pill, and preserves local invoices on transient disconnect', () => {
    render(<App />);

    expect(screen.getByTestId('invoiceshelf-dashboard-view')).toBeInTheDocument();
    expect(screen.getByTestId('invoiceshelf-kpi-amount-due')).toBeInTheDocument();
    expect(screen.getByTestId('invoiceshelf-kpi-overdue')).toBeInTheDocument();
    expect(screen.getByTestId('invoiceshelf-kpi-paid-year')).toBeInTheDocument();
    expect(screen.getByTestId('invoiceshelf-kpi-drafts')).toBeInTheDocument();
    expect(screen.getByTestId('invoiceshelf-monthly-chart')).toBeInTheDocument();

    // Zero startup runtime call and zero permanently mounted <nimi-model-pill>
    expect(mocks.requireNimiRuntime).not.toHaveBeenCalled();
    expect(document.querySelector('nimi-model-pill')).toBeNull();

    // Create a brand-new local invoice via the Studio Editor
    fireEvent.click(screen.getByTestId('invoiceshelf-dashboard-new-invoice-btn'));
    expect(screen.getByTestId('invoiceshelf-doc-editor')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('invoiceshelf-item-name-0'), {
      target: { value: 'Cloud Migration Discovery' },
    });
    fireEvent.change(screen.getByTestId('invoiceshelf-item-qty-0'), {
      target: { value: '10' },
    });
    fireEvent.change(screen.getByTestId('invoiceshelf-item-price-0'), {
      target: { value: '150' },
    });
    expect(screen.getByTestId('invoiceshelf-editor-grand-total')).toHaveTextContent('$1,500.00');
    fireEvent.click(screen.getByTestId('invoiceshelf-editor-save-btn'));

    expect(screen.getByTestId('invoiceshelf-invoices-view')).toBeInTheDocument();
    expect(screen.getAllByTestId('invoiceshelf-invoice-row')).toHaveLength(8);

    // Simulate transient disconnect: nimi:scope-change({ scope: null, retained: true })
    const onAbort = vi.fn();
    const onCleared = vi.fn();
    const detach = attachPassiveNimiLifecycle({
      onAbortInFlightWork: onAbort,
      onAccountSessionCleared: onCleared,
    });

    shellEl.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: null,
          viewKey: 'v1',
          retained: true,
          reason: 'transient-disconnect',
        },
      }),
    );

    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(onCleared).not.toHaveBeenCalled();
    // Local invoices MUST NOT be cleared on transient disconnect!
    expect(screen.getAllByTestId('invoiceshelf-invoice-row')).toHaveLength(8);
    expect(screen.getByText('INV-000108')).toBeInTheDocument();
    detach();
  });

  it('converts an Estimate to a Draft Invoice in 1 click, records a payment, and renders Print / PDF Preview', () => {
    render(<App />);

    // Go to Estimates and convert EST-000041 -> INV-000108
    fireEvent.click(screen.getByTestId('invoiceshelf-nav-estimates'));
    expect(screen.getByTestId('invoiceshelf-estimates-view')).toBeInTheDocument();
    const convertButtons = screen.getAllByTestId('invoiceshelf-convert-estimate-btn');
    fireEvent.click(convertButtons[0]);

    // Switched to Invoices with new Draft Invoice added (7 starter + 1 converted = 8)
    expect(screen.getByTestId('invoiceshelf-invoices-view')).toBeInTheDocument();
    expect(screen.getAllByTestId('invoiceshelf-invoice-row')).toHaveLength(8);

    // Open Print / PDF Preview on first invoice
    fireEvent.click(screen.getAllByTestId('invoiceshelf-preview-invoice-btn')[0]);
    expect(screen.getByTestId('invoiceshelf-pdf-preview-modal')).toBeInTheDocument();
    expect(screen.getByTestId('invoiceshelf-print-btn')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Close preview'));

    // Record a payment against an unpaid invoice
    fireEvent.click(screen.getAllByTestId('invoiceshelf-record-payment-btn')[0]);
    expect(screen.getByTestId('invoiceshelf-record-payment-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('invoiceshelf-confirm-payment-btn'));
    expect(screen.getByTestId('invoiceshelf-action-feedback')).toHaveTextContent('Recorded payment');
  });

  it('mounts <nimi-model-pill slot-id="billing_drafter" /> ONLY inside AI Billing Drafter drawer and creates a Draft Invoice in 1 click', async () => {
    const aiPayload = [
      'Drafted your invoice for Harborlight Ventures.',
      '```json',
      JSON.stringify({
        customerName: 'Harborlight Ventures',
        currency: 'USD',
        issueDate: '2026-12-18',
        dueDate: '2027-01-01',
        referenceNumber: 'HLV-AI-01',
        discountType: 'fixed',
        discount: 0,
        items: [
          {
            name: 'Product UX & Design System',
            description: 'Investor deck interactive components',
            quantity: 8,
            unit: 'hr',
            unitPrice: 130,
            taxRate: 0,
          },
        ],
        notes: 'Delivered ahead of board meeting.',
        terms: 'Net 14 via Wire.',
      }),
      '```',
    ].join('\n');

    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: new AbortController().signal,
        features: {} as never,
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockResolvedValue({
                cancel: vi.fn().mockResolvedValue(undefined),
                async *[Symbol.asyncIterator]() {
                  yield { type: 'delta', sequence: '1', traceId: 't1', itemIndex: 0, text: aiPayload };
                  yield { type: 'completed', sequence: '2', traceId: 't1', finishReason: 'stop' };
                },
              }),
            },
          },
        } as never,
      },
    });

    render(<App />);
    expect(document.querySelector('nimi-model-pill')).toBeNull();

    fireEvent.click(screen.getByTestId('invoiceshelf-ai-drafter-btn'));
    expect(screen.getByTestId('invoiceshelf-ai-drawer')).toBeInTheDocument();
    const pill = document.querySelector('nimi-model-pill');
    expect(pill).not.toBeNull();
    expect(pill?.getAttribute('slot-id')).toBe('billing_drafter');

    fireEvent.change(screen.getByTestId('invoiceshelf-ai-scope-input'), {
      target: { value: '8 hours of UX work for Harborlight Ventures at $130/hr' },
    });
    fireEvent.click(screen.getByTestId('invoiceshelf-ai-generate-draft-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('invoiceshelf-ai-draft-card')).toHaveTextContent('$1,040.00');
    });

    fireEvent.click(screen.getByTestId('invoiceshelf-ai-create-invoice-btn'));
    expect(screen.getByTestId('invoiceshelf-invoices-view')).toBeInTheDocument();
    expect(screen.getAllByTestId('invoiceshelf-invoice-row')).toHaveLength(8);
  });

  it('imports unbilled billable hours from Kimai into a Draft Invoice via invoiceshelf-import-kimai-btn', async () => {
    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: new AbortController().signal,
        features: {} as never,
        client: {
          integration: {
            listCatalog: vi.fn().mockResolvedValue([
              {
                targetRef: 'target-kimai-live',
                integrationId: KIMAI_TIMESHEETS_INTEGRATION_ID,
                displayName: 'Kimai · Timesheets',
                available: true,
                operations: [{ name: KIMAI_LIST_UNBILLED_OPERATION }],
                permittedOperations: [KIMAI_LIST_UNBILLED_OPERATION],
              },
            ]),
            invoke: vi.fn().mockResolvedValue({
              callId: 'kimai-call-live',
              status: 'completed',
              resultJson: JSON.stringify({
                entries: [
                  {
                    id: 'k-1',
                    customerName: 'Meridian Cloud Systems',
                    projectName: 'Core API',
                    activityName: 'Engineering',
                    description: 'OAuth scope migration',
                    hours: 6,
                    hourlyRate: 145,
                    currency: 'USD',
                    date: '2026-12-17',
                  },
                ],
              }),
              errorCode: '',
            }),
            getCall: vi.fn(),
          },
        } as never,
      },
    });

    render(<App />);
    fireEvent.click(screen.getByTestId('invoiceshelf-import-kimai-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('invoiceshelf-kimai-feedback')).toHaveTextContent(
        'Imported 1 unbilled Kimai entry (6 hrs)',
      );
    });

    expect(screen.getByTestId('invoiceshelf-invoices-view')).toBeInTheDocument();
    expect(screen.getAllByTestId('invoiceshelf-invoice-row')).toHaveLength(8);

    const guardArg = mocks.requireNimiRuntime.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(guardArg.feature).toBe('Import from Kimai');
    expect('action' in guardArg).toBe(false);
  });

  it('records a paid invoice as income in ezBookkeeping via invoiceshelf-send-ezbookkeeping-btn', async () => {
    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: new AbortController().signal,
        features: {} as never,
        client: {
          integration: {
            listCatalog: vi.fn().mockResolvedValue([
              {
                targetRef: 'target-ezb-live',
                integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
                displayName: 'ezBookkeeping · Personal Ledger',
                available: true,
                operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
                permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
              },
            ]),
            invoke: vi.fn().mockResolvedValue({
              callId: 'ezb-live-1',
              status: 'completed',
              resultJson: JSON.stringify({
                ok: true,
                recordedAt: '2026-12-18T12:30:00.000Z',
                type: 'income',
                amount: 2400,
                currency: 'USD',
                accountId: 'acc-1',
                accountName: 'Studio Operating Account',
                categoryName: 'Client Retainer',
                comment: 'Invoice INV-000107 — Harborlight Ventures (PAY-000054)',
              }),
              errorCode: '',
            }),
            getCall: vi.fn(),
          },
        } as never,
      },
    });

    render(<App />);
    const sendButtons = screen.getAllByTestId('invoiceshelf-send-ezbookkeeping-btn');
    expect(sendButtons.length).toBeGreaterThan(0);

    fireEvent.click(sendButtons[0]);

    await waitFor(() => {
      expect(screen.getByTestId('invoiceshelf-ezbookkeeping-feedback')).toHaveTextContent(
        'Studio Operating Account',
      );
    });

    const guardArg = mocks.requireNimiRuntime.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(guardArg.feature).toBe('Record Payment in ezBookkeeping');
    expect('action' in guardArg).toBe(false);
  });
});
