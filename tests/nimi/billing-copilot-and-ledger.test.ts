import { describe, expect, it, vi } from 'vitest';
import type { NimiRequireRuntimeResult } from '@nimiplatform/app-shell';
import {
  ASSISTANT_SLOT_ID,
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
  buildBillingCopilotMessages,
  recordInvoiceIncomeInEzBookkeeping,
  runBillingCopilotStream,
  type EzBookkeepingCatalogEntry,
  type InvoiceShelfLiveSnapshot,
} from '../../src-nimi/billing-copilot.js';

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
});
