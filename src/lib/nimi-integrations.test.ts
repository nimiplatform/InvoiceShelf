import { describe, expect, it, vi } from 'vitest';
import type { NimiRequireRuntimeResult } from '@nimiplatform/app-shell';
import {
  buildDraftInvoiceFromKimaiEntries,
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
  importUnbilledFromKimai,
  KIMAI_LIST_UNBILLED_OPERATION,
  KIMAI_TIMESHEETS_INTEGRATION_ID,
  parseKimaiUnbilledResponse,
  recordInvoicePaymentInEzBookkeeping,
} from '@/lib/nimi-integrations';
import { createStarterWorkspace } from '@/lib/starter-data';

function createRuntimeScope(integration: {
  listCatalog: ReturnType<typeof vi.fn>;
  invoke: ReturnType<typeof vi.fn>;
  getCall?: ReturnType<typeof vi.fn>;
}): NimiRequireRuntimeResult {
  return {
    ok: true,
    scope: {
      viewKey: 'v1',
      signal: new AbortController().signal,
      features: {} as never,
      client: {
        integration: {
          listCatalog: integration.listCatalog,
          invoke: integration.invoke,
          getCall: integration.getCall ?? vi.fn(),
        },
      } as never,
    },
  };
}

describe('Kimai unbilled timesheet consumer (io.github.nimiplatform.kimai.timesheets.v1)', () => {
  it('calls requireNimiRuntime without an action field and imports unbilled entries after polling accepted calls', async () => {
    const requireRuntimeFn = vi.fn().mockResolvedValue(
      createRuntimeScope({
        listCatalog: vi.fn().mockResolvedValue([
          {
            targetRef: 'target-kimai-1',
            integrationId: KIMAI_TIMESHEETS_INTEGRATION_ID,
            displayName: 'Kimai · Timesheets',
            available: true,
            operations: [{ name: KIMAI_LIST_UNBILLED_OPERATION }],
            permittedOperations: [KIMAI_LIST_UNBILLED_OPERATION],
          },
        ]),
        invoke: vi.fn().mockResolvedValue({
          callId: 'kimai-call-1',
          status: 'accepted',
          resultJson: '',
          errorCode: '',
        }),
        getCall: vi.fn().mockResolvedValue({
          callId: 'kimai-call-1',
          status: 'completed',
          resultJson: JSON.stringify({
            currency: 'USD',
            entries: [
              {
                id: 'ts-101',
                customerName: 'Meridian Cloud Systems',
                projectName: 'Telemetry V3',
                activityName: 'Backend Architecture',
                description: 'Streaming ingestion refactor',
                durationSeconds: 16200, // 4.5 hours
                hourlyRate: 145,
                date: '2026-12-16',
              },
              {
                id: 'ts-102',
                customerName: 'Meridian Cloud Systems',
                projectName: 'Telemetry V3',
                activityName: 'UI Polish',
                description: 'Chart tooltip layout',
                hours: 3,
                hourlyRate: 130,
                date: '2026-12-17',
              },
            ],
          }),
          errorCode: '',
        }),
      }),
    );

    const outcome = await importUnbilledFromKimai({ requireRuntimeFn });
    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.entries).toHaveLength(2);
      expect(outcome.entries[0].hours).toBe(4.5);
      expect(outcome.entries[0].hourlyRate).toBe(145);

      const ws = createStarterWorkspace('2026-12-18');
      const built = buildDraftInvoiceFromKimaiEntries(outcome.entries, ws, '2026-12-18');
      expect(built.newCustomer).toBeNull();
      expect(built.invoice.customerId).toBe('cust-meridian');
      expect(built.invoice.status).toBe('draft');
      expect(built.invoice.items).toHaveLength(2);
      expect(built.totalHours).toBe(7.5);
      expect(built.invoice.sourceKimaiEntryIds).toEqual(['ts-101', 'ts-102']);
    }

    // Verify NO `action` field was passed to requireNimiRuntime
    expect(requireRuntimeFn).toHaveBeenCalledTimes(1);
    const guardArg = requireRuntimeFn.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(guardArg.feature).toBe('Import from Kimai');
    expect('action' in guardArg).toBe(false);
  });

  it('creates a new Customer record with email from Kimai groups and parses Kimai exact ListUnbilledTimesheetsOutput shape', () => {
    const entries = parseKimaiUnbilledResponse(
      JSON.stringify({
        asOfDate: '2026-12-18',
        totalUnbilledEntries: 1,
        totalUnbilledHours: 2.5,
        totalsByCurrency: [{ currency: 'EUR', hours: 2.5, amount: 350, entryCount: 1 }],
        groups: [
          {
            customerId: 'c-vanguard',
            customerName: 'Vanguard Robotics',
            customerEmail: 'ap@vanguardrobotics.eu',
            projectId: 'p-fleet',
            projectName: 'Fleet Console',
            currency: 'EUR',
            totalHours: 2.5,
            hourlyRate: 140,
            totalAmount: 350,
            entries: [],
          },
        ],
        entries: [
          {
            entryId: 'ts-501',
            date: '2026-12-14',
            startTime: '09:00',
            endTime: '11:30',
            durationSeconds: 9000,
            hours: 2.5,
            customerId: 'c-vanguard',
            customerName: 'Vanguard Robotics',
            projectId: 'p-fleet',
            projectName: 'Fleet Console',
            activityId: 'a-fe',
            activityName: 'Frontend Sprint',
            description: 'Telemetry map panel',
            tags: ['frontend'],
            hourlyRate: 140,
            currency: 'EUR',
            amount: 350,
          },
        ],
      }),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe('ts-501');
    expect(entries[0].hours).toBe(2.5);
    expect(entries[0].hourlyRate).toBe(140);
    expect(entries[0].currency).toBe('EUR');
    expect(entries[0].customerEmail).toBe('ap@vanguardrobotics.eu');
    expect(entries[0].date).toBe('2026-12-14');

    const ws = createStarterWorkspace('2026-12-18');
    const built = buildDraftInvoiceFromKimaiEntries(entries, ws, '2026-12-18');
    expect(built.newCustomer).not.toBeNull();
    expect(built.newCustomer?.name).toBe('Vanguard Robotics');
    expect(built.newCustomer?.email).toBe('ap@vanguardrobotics.eu');
    expect(built.invoice.currency).toBe('EUR');
    expect(built.invoice.sourceKimaiEntryIds).toEqual(['ts-501']);
  });

  it('handles provider-unavailable, permission-required, and connection-required cleanly', async () => {
    const disconnected = await importUnbilledFromKimai({
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: false,
        reason: 'disconnected',
        reasonCode: 'NIMI_CONNECTION_REQUIRED',
        prompted: true,
      }),
    });
    expect(disconnected.status).toBe('connection-required');

    const unavailable = await importUnbilledFromKimai({
      requireRuntimeFn: vi.fn().mockResolvedValue(
        createRuntimeScope({
          listCatalog: vi.fn().mockResolvedValue([]),
          invoke: vi.fn(),
        }),
      ),
    });
    expect(unavailable.status).toBe('provider-unavailable');

    const denied = await importUnbilledFromKimai({
      requireRuntimeFn: vi.fn().mockResolvedValue(
        createRuntimeScope({
          listCatalog: vi.fn().mockResolvedValue([
            {
              targetRef: 'target-kimai-1',
              integrationId: KIMAI_TIMESHEETS_INTEGRATION_ID,
              displayName: 'Kimai · Timesheets',
              available: true,
              operations: [{ name: KIMAI_LIST_UNBILLED_OPERATION }],
              permittedOperations: [],
            },
          ]),
          invoke: vi.fn(),
        }),
      ),
    });
    expect(denied.status).toBe('permission-required');
  });
});

describe('ezBookkeeping income ledger consumer (io.github.nimiplatform.ezbookkeeping.ledger.v1)', () => {
  it('records paid invoice income with type="income" and NO action field on requireNimiRuntime', async () => {
    const invokeMock = vi.fn().mockResolvedValue({
      callId: 'ezb-call-1',
      status: 'completed',
      resultJson: JSON.stringify({
        ok: true,
        recordedAt: '2026-12-18T14:00:00.000Z',
        type: 'income',
        amount: 5910,
        currency: 'USD',
        accountId: 'acc-biz',
        accountName: 'Business Checking',
        categoryName: 'Freelance Income',
        comment: 'Invoice INV-000101 — Meridian Cloud Systems (PAY-000051)',
      }),
      errorCode: '',
    });

    const requireRuntimeFn = vi.fn().mockResolvedValue(
      createRuntimeScope({
        listCatalog: vi.fn().mockResolvedValue([
          {
            targetRef: 'target-ezb-1',
            integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
            displayName: 'ezBookkeeping · Personal Ledger',
            available: true,
            operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
            permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
          },
        ]),
        invoke: invokeMock,
      }),
    );

    const outcome = await recordInvoicePaymentInEzBookkeeping({
      invoice: {
        id: 'inv-1001',
        number: 'INV-000101',
        currency: 'USD',
        issueDate: '2026-08-14',
        dueDate: '2026-08-28',
      },
      customerName: 'Meridian Cloud Systems',
      amount: 5910,
      date: '2026-08-23',
      paymentNumber: 'PAY-000051',
      requireRuntimeFn,
    });

    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.entry.type).toBe('income');
      expect(outcome.entry.accountName).toBe('Business Checking');
    }

    const guardArg = requireRuntimeFn.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(guardArg.feature).toBe('Record Payment in ezBookkeeping');
    expect('action' in guardArg).toBe(false);

    const invokePayload = JSON.parse(
      (invokeMock.mock.calls[0]?.[0] as { inputJson: string }).inputJson,
    ) as Record<string, unknown>;
    expect(invokePayload).toMatchObject({
      type: 'income',
      amount: 5910,
      currency: 'USD',
      date: '2026-08-23',
      sourceApp: 'InvoiceShelf',
    });
    expect(String(invokePayload.comment)).toContain('INV-000101');
  });

  it('handles provider-unavailable and permission-required for ezBookkeeping cleanly', async () => {
    const unavailable = await recordInvoicePaymentInEzBookkeeping({
      invoice: {
        id: 'inv-1',
        number: 'INV-000001',
        currency: 'USD',
        issueDate: '2026-12-01',
        dueDate: '2026-12-15',
      },
      customerName: 'Client A',
      amount: 500,
      requireRuntimeFn: vi.fn().mockResolvedValue(
        createRuntimeScope({
          listCatalog: vi.fn().mockResolvedValue([]),
          invoke: vi.fn(),
        }),
      ),
    });
    expect(unavailable.status).toBe('provider-unavailable');

    const denied = await recordInvoicePaymentInEzBookkeeping({
      invoice: {
        id: 'inv-1',
        number: 'INV-000001',
        currency: 'USD',
        issueDate: '2026-12-01',
        dueDate: '2026-12-15',
      },
      customerName: 'Client A',
      amount: 500,
      requireRuntimeFn: vi.fn().mockResolvedValue(
        createRuntimeScope({
          listCatalog: vi.fn().mockResolvedValue([
            {
              targetRef: 'target-ezb-1',
              integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
              displayName: 'ezBookkeeping · Personal Ledger',
              available: true,
              operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
              permittedOperations: [],
            },
          ]),
          invoke: vi.fn(),
        }),
      ),
    });
    expect(denied.status).toBe('permission-required');
  });
});
