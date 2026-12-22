import { describe, expect, it, vi } from 'vitest';
import type { NimiAppSessionSnapshot, NimiRequireRuntimeResult } from '@nimiplatform/app-shell';
import {
  ASSISTANT_SLOT_ID,
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
  buildBillingCopilotMessages,
  listEzBookkeepingTargets,
  recordInvoiceIncomeInEzBookkeeping,
  runBillingCopilotStream,
  type EzBookkeepingCatalogEntry,
  type InvoiceShelfLiveSnapshot,
} from '../../src-nimi/billing-copilot.js';
import {
  attachInvoiceShelfScopeLifecycle,
  resolveInvoiceShelfSnapshotViewKey,
  type InvoiceShelfScopeResetReason,
} from '../../src-nimi/scope-lifecycle.js';

const SAMPLE_SNAPSHOT: InvoiceShelfLiveSnapshot = {
  asOf: '2026-12-19',
  companyName: 'My Studio',
  currency: { id: 1, code: 'USD', symbol: '$', precision: 2 },
  summary: {
    invoiceCount: 2,
    customerCount: 1,
    paymentCount: 1,
    draftCount: 0,
    unpaidCount: 1,
    partiallyPaidCount: 0,
    paidCount: 1,
    overdueCount: 1,
    totalInvoiced: 3650,
    totalCollected: 2400,
    totalOutstanding: 1250,
    totalOverdue: 1250,
  },
  aging: {
    current: 0,
    days1To30: 1250,
    days31To60: 0,
    days61To90: 0,
    days90Plus: 0,
  },
  customers: [
    {
      id: 1,
      name: 'Northwind Design Studio',
      contactName: 'Dana Lee',
      companyName: 'Northwind Design LLC',
      email: 'billing@northwind.example',
      phone: '',
      currencyCode: 'USD',
      currencySymbol: '$',
    },
  ],
  invoices: [
    {
      id: 1,
      invoiceNumber: 'INV-000001',
      type: 'INVOICE',
      status: 'SENT',
      paidStatus: 'UNPAID',
      invoiceDate: '2026-11-04',
      dueDate: '2026-12-04',
      customerId: 1,
      customerName: 'Northwind Design Studio',
      customerEmail: 'billing@northwind.example',
      currencyCode: 'USD',
      currencySymbol: '$',
      subTotal: 1250,
      tax: 0,
      total: 1250,
      dueAmount: 1250,
      paidAmount: 0,
      daysOverdue: 15,
      isOverdue: true,
      referenceNumber: '',
      notes: '',
      items: [
        { name: 'Platform Architecture Audit', description: 'End-to-end review', quantity: 10, price: 125, total: 1250 },
      ],
    },
    {
      id: 2,
      invoiceNumber: 'INV-000002',
      type: 'INVOICE',
      status: 'COMPLETED',
      paidStatus: 'PAID',
      invoiceDate: '2026-12-14',
      dueDate: '2026-12-28',
      customerId: 1,
      customerName: 'Northwind Design Studio',
      customerEmail: 'billing@northwind.example',
      currencyCode: 'USD',
      currencySymbol: '$',
      subTotal: 2400,
      tax: 0,
      total: 2400,
      dueAmount: 0,
      paidAmount: 2400,
      daysOverdue: 0,
      isOverdue: false,
      referenceNumber: '',
      notes: '',
      items: [
        { name: 'Frontend Delivery Sprint', description: 'Vue 3 milestone', quantity: 16, price: 150, total: 2400 },
      ],
    },
  ],
  payments: [
    {
      id: 1,
      paymentNumber: 'PAY-000001',
      paymentDate: '2026-12-17',
      amount: 2400,
      currencyCode: 'USD',
      currencySymbol: '$',
      customerId: 1,
      customerName: 'Northwind Design Studio',
      paymentMethod: 'Bank Transfer',
      notes: '',
    },
  ],
  catalogItems: [
    {
      id: 1,
      name: 'Hourly Consulting',
      description: 'Architecture & implementation',
      price: 150,
      currencyCode: 'USD',
    },
  ],
};

function makeMockLedgerRuntime(
  catalog: readonly EzBookkeepingCatalogEntry[],
  invokeImpl?: (input: { targetRef: string; operation: string; inputJson: string }) => Promise<{
    callId: string;
    status: string;
    resultJson: string;
    errorCode: string;
  }>,
  getCallImpl?: (input: { callId: string }) => Promise<{
    callId: string;
    status: string;
    resultJson: string;
    errorCode: string;
  }>,
) {
  const listCatalog = vi.fn().mockResolvedValue(catalog);
  const invoke = vi.fn().mockImplementation(
    invokeImpl
      ?? (async (input) => {
        const parsed = JSON.parse(input.inputJson) as {
          type: 'expense' | 'income';
          amount: number;
          currency: string;
          comment: string;
        };
        return {
          callId: 'call-ezb-1',
          status: 'completed',
          resultJson: JSON.stringify({
            ok: true,
            recordedAt: '2026-12-19T12:00:00Z',
            type: parsed.type,
            amount: parsed.amount,
            currency: parsed.currency,
            accountId: 'acc-business',
            accountName: 'Business Checking',
            categoryName: 'Client Income',
            comment: parsed.comment,
          }),
          errorCode: '',
        };
      }),
  );
  const getCall = vi.fn().mockImplementation(
    getCallImpl
      ?? (async () => ({
        callId: 'call-ezb-1',
        status: 'completed',
        resultJson: JSON.stringify({
          ok: true,
          recordedAt: '2026-12-19T12:00:00Z',
          type: 'income',
          amount: 2400,
          currency: 'USD',
          accountId: 'acc-business',
          accountName: 'Business Checking',
          categoryName: 'Client Income',
          comment: 'Invoice INV-000002 — Northwind Design Studio',
        }),
        errorCode: '',
      })),
  );

  const requireRuntimeFn = vi.fn().mockResolvedValue({
    ok: true,
    scope: {
      signal: new AbortController().signal,
      client: {
        integration: { listCatalog, invoke, getCall },
      },
    },
  } as unknown as NimiRequireRuntimeResult);

  return { listCatalog, invoke, getCall, requireRuntimeFn };
}

describe('AI Billing Copilot grounding & streaming (slot_id: assistant)', () => {
  it('builds grounded system prompts from live InvoiceShelf SQLite invoices, customers, payments, and aging buckets', () => {
    const messages = buildBillingCopilotMessages('overdue-followup', 'Write reminder for INV-000001', SAMPLE_SNAPSHOT, '2026-12-19');
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.text).toContain('Today is 2026-12-19');
    expect(messages[0]?.text).toContain('INV-000001 (Northwind Design Studio <billing@northwind.example>)');
    expect(messages[0]?.text).toContain('OVERDUE 15d');
    expect(messages[0]?.text).toContain('1-30d 1250.00');
    expect(messages[0]?.text).toContain('PAY-000001: 2400.00 USD');
    expect(messages[0]?.text).toContain('Hourly Consulting: 150.00 USD');
    expect(messages[1]).toEqual({ role: 'user', text: 'Write reminder for INV-000001' });
  });

  it('streams AI Billing Copilot text through slot_id assistant and handles connection-required cleanly', async () => {
    const streamTurn = vi.fn().mockResolvedValue({
      cancel: vi.fn(),
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: 'Subject: Friendly Reminder — ' };
        yield { type: 'delta', text: 'Invoice INV-000001 ($1,250.00)' };
        yield { type: 'completed' };
      },
    });
    const deltas: string[] = [];
    const result = await runBillingCopilotStream({
      mode: 'overdue-followup',
      prompt: 'Draft polite reminder',
      snapshot: SAMPLE_SNAPSHOT,
      onDelta: (text) => deltas.push(text),
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: true,
        scope: {
          signal: new AbortController().signal,
          client: { ai: { text: { streamTurn } } },
        },
      } as unknown as NimiRequireRuntimeResult),
    });

    expect(result).toEqual({
      status: 'completed',
      text: 'Subject: Friendly Reminder — Invoice INV-000001 ($1,250.00)',
    });
    expect(deltas).toEqual([
      'Subject: Friendly Reminder — ',
      'Subject: Friendly Reminder — Invoice INV-000001 ($1,250.00)',
    ]);
    expect(streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { slotId: ASSISTANT_SLOT_ID },
      }),
    );

    const blockedResult = await runBillingCopilotStream({
      mode: 'aging-summary',
      prompt: 'Summarize aging',
      snapshot: SAMPLE_SNAPSHOT,
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: false,
        reason: 'disconnected',
        reasonCode: 'NIMI_CONNECTION_REQUIRED',
      } as unknown as NimiRequireRuntimeResult),
    });
    expect(blockedResult.status).toBe('connection-required');
  });
});

describe('ezBookkeeping ledger.record_transaction (income) & strict fail-closed preferredTargetRef binding', () => {
  const paidInvoice = SAMPLE_SNAPSHOT.invoices[1]!;

  it('records a paid invoice as real income in ezBookkeeping and polls accepted calls to completion', async () => {
    const { invoke, getCall, requireRuntimeFn } = makeMockLedgerRuntime(
      [
        {
          targetRef: 'target:ezb-main',
          integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
          displayName: 'ezBookkeeping · Personal Ledger',
          available: true,
          permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
        },
      ],
      async () => ({
        callId: 'call-async-income-1',
        status: 'accepted',
        resultJson: '',
        errorCode: '',
      }),
    );

    const outcome = await recordInvoiceIncomeInEzBookkeeping({
      invoice: paidInvoice,
      date: '2026-12-17',
      requireRuntimeFn,
    });

    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.targetRef).toBe('target:ezb-main');
      expect(outcome.entry.type).toBe('income');
      expect(outcome.entry.amount).toBe(2400);
      expect(outcome.entry.currency).toBe('USD');
      expect(outcome.entry.accountName).toBe('Business Checking');
    }

    expect(invoke).toHaveBeenCalledWith({
      targetRef: 'target:ezb-main',
      operation: EZBOOKKEEPING_RECORD_OPERATION,
      inputJson: JSON.stringify({
        type: 'income',
        amount: 2400,
        currency: 'USD',
        comment: 'Invoice INV-000002 — Northwind Design Studio',
        date: '2026-12-17',
        sourceApp: 'InvoiceShelf',
      }),
    });
    expect(getCall).toHaveBeenCalledWith({ callId: 'call-async-income-1' });
  });

  it('fails closed with zero invoke calls when explicitly bound preferredTargetRef disappears even if another ezBookkeeping instance exists', async () => {
    const { invoke, requireRuntimeFn } = makeMockLedgerRuntime([
      {
        targetRef: 'target:ezb-other',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'ezBookkeeping · Work Ledger',
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
    ]);

    const outcome = await recordInvoiceIncomeInEzBookkeeping({
      invoice: paidInvoice,
      preferredTargetRef: 'target:ezb-personal',
      requireRuntimeFn,
    });

    expect(outcome).toEqual({
      status: 'provider-unavailable',
      message: 'The bound ezBookkeeping instance is no longer connected in Nimi Home.',
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('fails closed with zero invoke calls when bound preferredTargetRef goes offline or loses permission even if another instance is permitted', async () => {
    const offlineMock = makeMockLedgerRuntime([
      {
        targetRef: 'target:ezb-personal',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'ezBookkeeping · Personal Ledger',
        available: false,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
      {
        targetRef: 'target:ezb-other',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'ezBookkeeping · Work Ledger',
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
    ]);

    const offlineOutcome = await recordInvoiceIncomeInEzBookkeeping({
      invoice: paidInvoice,
      preferredTargetRef: 'target:ezb-personal',
      requireRuntimeFn: offlineMock.requireRuntimeFn,
    });
    expect(offlineOutcome.status).toBe('provider-unavailable');
    expect(offlineMock.invoke).not.toHaveBeenCalled();

    const deniedMock = makeMockLedgerRuntime([
      {
        targetRef: 'target:ezb-personal',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'ezBookkeeping · Personal Ledger',
        available: true,
        permittedOperations: ['ledger.list_accounts'],
      },
      {
        targetRef: 'target:ezb-other',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'ezBookkeeping · Work Ledger',
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
    ]);

    const deniedOutcome = await recordInvoiceIncomeInEzBookkeeping({
      invoice: paidInvoice,
      preferredTargetRef: 'target:ezb-personal',
      requireRuntimeFn: deniedMock.requireRuntimeFn,
    });
    expect(deniedOutcome.status).toBe('permission-required');
    expect(deniedMock.invoke).not.toHaveBeenCalled();
  });

  it('fails closed with zero invoke calls when explicit preferredTargetRef is blank', async () => {
    const { invoke, requireRuntimeFn } = makeMockLedgerRuntime([
      {
        targetRef: 'target:ezb-other',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
    ]);

    const blankOutcome = await recordInvoiceIncomeInEzBookkeeping({
      invoice: paidInvoice,
      preferredTargetRef: '   ',
      requireRuntimeFn,
    });
    expect(blankOutcome.status).toBe('provider-unavailable');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('targets the exact bound preferredTargetRef when multiple ezBookkeeping instances exist', async () => {
    const { invoke, requireRuntimeFn } = makeMockLedgerRuntime([
      {
        targetRef: 'target:ezb-first',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
      {
        targetRef: 'target:ezb-bound',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
    ]);

    const outcome = await recordInvoiceIncomeInEzBookkeeping({
      invoice: paidInvoice,
      preferredTargetRef: 'target:ezb-bound',
      requireRuntimeFn,
    });

    expect(outcome.status).toBe('completed');
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        targetRef: 'target:ezb-bound',
        operation: EZBOOKKEEPING_RECORD_OPERATION,
      }),
    );
  });

  it('aborts in-flight Billing Copilot stream and ezBookkeeping calls cleanly on revocation/account switch without stale writes', async () => {
    const streamCancel = vi.fn().mockResolvedValue(undefined);
    let resolveStream!: (value: unknown) => void;
    const streamTurn = vi.fn().mockImplementation(
      () => new Promise((resolve) => {
        resolveStream = resolve;
      }),
    );
    const aiAbort = new AbortController();
    const deltas: string[] = [];

    const aiPromise = runBillingCopilotStream({
      mode: 'aging-summary',
      prompt: 'Summarize aging',
      snapshot: SAMPLE_SNAPSHOT,
      signal: aiAbort.signal,
      onDelta: (t) => deltas.push(t),
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: true,
        scope: {
          signal: new AbortController().signal,
          client: { ai: { text: { streamTurn } } },
        },
      } as unknown as NimiRequireRuntimeResult),
    });

    await vi.waitFor(() => expect(streamTurn).toHaveBeenCalledTimes(1));
    aiAbort.abort();
    resolveStream({
      cancel: streamCancel,
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: 'STALE BILLING LEAK' };
        yield { type: 'completed' };
      },
    });

    expect(await aiPromise).toEqual({ status: 'canceled', text: '' });
    expect(streamCancel).toHaveBeenCalledTimes(1);
    expect(deltas).toEqual([]);

    // Aborted ezBookkeeping discovery/record before invoke must never invoke ledger
    const ledgerAbort = new AbortController();
    let resolveCatalog!: (value: unknown) => void;
    const invoke = vi.fn();
    const listCatalog = vi.fn().mockImplementation(
      () => new Promise((resolve) => {
        resolveCatalog = resolve;
      }),
    );
    const reqRuntime = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        signal: new AbortController().signal,
        client: { integration: { listCatalog, invoke, getCall: vi.fn() } },
      },
    } as unknown as NimiRequireRuntimeResult);

    const recordPromise = recordInvoiceIncomeInEzBookkeeping({
      invoice: paidInvoice,
      signal: ledgerAbort.signal,
      requireRuntimeFn: reqRuntime,
    });
    await vi.waitFor(() => expect(listCatalog).toHaveBeenCalledTimes(1));
    ledgerAbort.abort();
    resolveCatalog([
      {
        targetRef: 'target:ezb-main',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
    ]);
    const recOutcome = await recordPromise;
    expect(recOutcome).toEqual({ status: 'failed', message: 'Request cancelled.' });
    expect(invoke).not.toHaveBeenCalled();

    const discoverAbort = new AbortController();
    discoverAbort.abort();
    const discOutcome = await listEzBookkeepingTargets({
      signal: discoverAbort.signal,
      requireRuntimeFn: reqRuntime,
    });
    expect(discOutcome).toEqual({ ok: false, reason: 'failed', message: 'Request cancelled.' });
  });
});

describe('InvoiceShelf App Shell 0.28.0 Scope Lifecycle & Isolation', () => {
  it('reads view identity strictly from snapshot.view.viewKey (never ephemeral scope.viewKey) and handles late-mount revoked immediately', () => {
    const viewOnlySnapshot = {
      identity: { status: 'signed-in', user: null, viewKey: 'identity-1', signal: new AbortController().signal },
      runtime: {
        status: 'connected',
        scope: { viewKey: 'connection-7', signal: new AbortController().signal, client: {} as never, features: {} as never },
      },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      revoked: false,
      view: null,
      webView: null,
    } as unknown as NimiAppSessionSnapshot;

    expect(resolveInvoiceShelfSnapshotViewKey(viewOnlySnapshot)).toBeNull();
    expect(
      resolveInvoiceShelfSnapshotViewKey({
        ...viewOnlySnapshot,
        view: { viewKey: 'view-invoiceshelf-a', scope: null },
      } as unknown as NimiAppSessionSnapshot),
    ).toBe('view-invoiceshelf-a');

    const resets: InvoiceShelfScopeResetReason[] = [];
    const detach = attachInvoiceShelfScopeLifecycle(new EventTarget(), {
      getSnapshot: () => ({ ...viewOnlySnapshot, revoked: true }),
      onAccountReset: (reason) => resets.push(reason),
    });
    expect(resets).toEqual(['revoked']);
    detach();
  });

  it('preserves drafts on guest view===null, first connect, and same-view reconnect; resets once on revocation, sign-out, session-changed, and direct viewKey switch', () => {
    const target = new EventTarget();
    const resets: InvoiceShelfScopeResetReason[] = [];
    let currentSnapshot: NimiAppSessionSnapshot = {
      identity: { status: 'checking' },
      runtime: { status: 'disconnected' },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      revoked: false,
      view: null,
      webView: null,
    };

    const detach = attachInvoiceShelfScopeLifecycle(target, {
      getSnapshot: () => currentSnapshot,
      onAccountReset: (reason) => resets.push(reason),
    });

    // 1. Guest initial state (view === null, revoked === false) MUST NOT trigger reset
    expect(resets).toEqual([]);

    // 2. First-time connect (`null` -> `view-A`, retained: false): MUST NOT reset
    const scopeA1 = { viewKey: 'connection-1', signal: new AbortController().signal, client: {} as never, features: {} as never };
    currentSnapshot = {
      ...currentSnapshot,
      identity: { status: 'signed-in', user: null, viewKey: 'identity-1', signal: new AbortController().signal },
      runtime: { status: 'connected', scope: scopeA1 },
      view: { viewKey: 'view-A', scope: scopeA1 },
      revoked: false,
    };
    target.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: scopeA1, viewKey: 'view-A', retained: false, reason: 'connected' },
    }));
    target.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
    expect(resets).toEqual([]);

    // 3. Same-view transient disconnect + reconnect with a NEW ephemeral scope.viewKey (`connection-2`): MUST NOT reset
    currentSnapshot = {
      ...currentSnapshot,
      runtime: { status: 'recovering' },
      view: { viewKey: 'view-A', scope: null },
      revoked: false,
    };
    target.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: null, viewKey: 'view-A', retained: true, reason: 'transient-disconnect' },
    }));
    target.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
    expect(resets).toEqual([]);

    const scopeA2 = { viewKey: 'connection-2', signal: new AbortController().signal, client: {} as never, features: {} as never };
    currentSnapshot = {
      ...currentSnapshot,
      runtime: { status: 'connected', scope: scopeA2 },
      view: { viewKey: 'view-A', scope: scopeA2 },
      revoked: false,
    };
    target.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: scopeA2, viewKey: 'view-A', retained: true, reason: 'connected' },
    }));
    target.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
    expect(resets).toEqual([]);

    // 4. Direct viewKey switch (`view-A` -> `view-B`): resets ONCE across same-tick events
    const scopeB = { viewKey: 'connection-3', signal: new AbortController().signal, client: {} as never, features: {} as never };
    currentSnapshot = {
      ...currentSnapshot,
      identity: { status: 'signed-in', user: null, viewKey: 'identity-2', signal: new AbortController().signal },
      runtime: { status: 'connected', scope: scopeB },
      view: { viewKey: 'view-B', scope: scopeB },
      revoked: false,
    };
    target.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: scopeB, viewKey: 'view-B', retained: false, reason: 'connected' },
    }));
    target.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
    expect(resets).toEqual(['view-switched']);

    // 5. Explicit sign-out resets once
    currentSnapshot = {
      ...currentSnapshot,
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected', reason: 'signed-out' },
      view: null,
      revoked: false,
    };
    target.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: null, viewKey: null, retained: false, reason: 'signed-out' },
    }));
    target.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
    expect(resets).toEqual(['view-switched', 'signed-out']);

    // 6. Reconnect to `view-C` and revoke (`nimi:revoked` + same-tick events): resets ONCE
    const scopeC = { viewKey: 'connection-4', signal: new AbortController().signal, client: {} as never, features: {} as never };
    currentSnapshot = {
      ...currentSnapshot,
      identity: { status: 'signed-in', user: null, viewKey: 'identity-3', signal: new AbortController().signal },
      runtime: { status: 'connected', scope: scopeC },
      view: { viewKey: 'view-C', scope: scopeC },
      revoked: false,
    };
    target.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: scopeC, viewKey: 'view-C', retained: false, reason: 'connected' },
    }));
    target.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));

    currentSnapshot = {
      ...currentSnapshot,
      runtime: { status: 'disconnected' },
      view: null,
      revoked: true,
    };
    target.dispatchEvent(new CustomEvent('nimi:revoked', { detail: { reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED' } }));
    target.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: null, viewKey: null, retained: false, reason: 'revoked' },
    }));
    target.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
    expect(resets).toEqual(['view-switched', 'signed-out', 'revoked']);

    detach();
  });
});
