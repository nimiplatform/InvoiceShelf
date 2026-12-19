import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { NimiIntegrationProviderCall } from '@nimiplatform/sdk/app';

export type BillingIntegrationClient = Pick<
  NimiElectronAppBusinessServices['integration'],
  'registerProvider' | 'pollProvider' | 'completeProvider' | 'unregisterProvider'
>;

export interface BillingBackendClient {
  apiRequest(
    pathname: string,
    search?: string,
    init?: {
      readonly method?: string;
      readonly body?: string;
      readonly headers?: Record<string, string>;
      readonly signal?: AbortSignal;
    },
  ): Promise<Response>;
}

export const INVOICESHELF_BILLING_INTEGRATION_ID = 'io.github.nimiplatform.invoiceshelf.billing.v1';

export interface BillingInvoiceRecord {
  readonly id: number;
  readonly invoice_number: string;
  readonly type: string;
  readonly status: string;
  readonly paid_status: string;
  readonly invoice_date: string;
  readonly due_date: string;
  readonly customer_id: number;
  readonly customer_name: string;
  readonly customer_email: string;
  readonly currency_code: string;
  readonly currency_symbol: string;
  readonly total: number;
  readonly due_amount: number;
  readonly paid_amount: number;
  readonly base_total: number;
  readonly base_due_amount: number;
  readonly days_overdue: number;
  readonly is_overdue: boolean;
}

export const BILLING_OPERATIONS = [
  {
    name: 'billing.list_invoices',
    displayName: 'List invoices',
    description: 'Read live invoices, balances, due dates, and customer details from the local InvoiceShelf SQLite database.',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['ALL', 'DRAFT', 'SENT', 'VIEWED', 'COMPLETED'] },
        paid_status: { type: 'string', enum: ['ALL', 'UNPAID', 'PARTIALLY_PAID', 'PAID'] },
        overdue_only: { type: 'boolean' },
        customer_name: { type: 'string', maxLength: 120 },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      required: [],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
  {
    name: 'billing.aging_summary',
    displayName: 'Receivables aging summary',
    description: 'Summarize live invoiced totals, collected receipts, outstanding receivables, and overdue aging buckets (current, 1-30d, 31-60d, 61-90d, 90+d) from the local InvoiceShelf SQLite database.',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        as_of: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        include_drafts: { type: 'boolean' },
      },
      required: [],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
] as const;

type BillingOperationName = (typeof BILLING_OPERATIONS)[number]['name'];
const OPERATION_NAMES = new Set<string>(BILLING_OPERATIONS.map((op) => op.name));
const ALLOWED_STATUSES = new Set(['ALL', 'DRAFT', 'SENT', 'VIEWED', 'COMPLETED']);
const ALLOWED_PAID_STATUSES = new Set(['ALL', 'UNPAID', 'PARTIALLY_PAID', 'PAID']);

interface RawSnapshotPayload {
  readonly ok?: unknown;
  readonly as_of?: unknown;
  readonly company?: {
    readonly id?: unknown;
    readonly name?: unknown;
    readonly currency?: {
      readonly code?: unknown;
      readonly symbol?: unknown;
      readonly precision?: unknown;
    };
  };
  readonly invoices?: unknown;
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function roundMoney(value: number, precision = 2): number {
  const factor = 10 ** Math.max(0, Math.min(6, precision));
  return Math.round(value * factor) / factor;
}

function parseJsonObjectInput(rawInputJson: string): Record<string, unknown> {
  const trimmed = rawInputJson.trim();
  if (!trimmed) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('INVOICESHELF_INVALID_INPUT');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('INVOICESHELF_INVALID_INPUT');
  }
  return parsed as Record<string, unknown>;
}

function assertOnlyAllowedKeys(input: Record<string, unknown>, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(input)) {
    if (!allowedSet.has(key)) {
      throw new Error('INVOICESHELF_INVALID_INPUT');
    }
  }
}

function daysBetweenIsoDates(fromDateIso: string, toDateIso: string): number | null {
  const fromMatch = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(fromDateIso);
  const toMatch = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(toDateIso);
  if (!fromMatch || !toMatch) {
    return null;
  }
  const fromMs = Date.UTC(Number(fromMatch[1]), Number(fromMatch[2]) - 1, Number(fromMatch[3]));
  const toMs = Date.UTC(Number(toMatch[1]), Number(toMatch[2]) - 1, Number(toMatch[3]));
  return Math.round((toMs - fromMs) / 86_400_000);
}

function mapRawInvoices(raw: unknown, asOfIso: string): BillingInvoiceRecord[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: BillingInvoiceRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const id = Math.trunc(toFiniteNumber(row.id, 0));
    if (!Number.isSafeInteger(id) || id < 1) continue;
    const docType = typeof row.type === 'string' && row.type ? row.type.toUpperCase() : 'INVOICE';
    const status = typeof row.status === 'string' && row.status ? row.status.toUpperCase() : 'DRAFT';
    const paidStatus = typeof row.paid_status === 'string' && row.paid_status ? row.paid_status.toUpperCase() : 'UNPAID';
    const dueDate = typeof row.due_date === 'string' ? row.due_date.trim().slice(0, 10) : '';
    const dueAmount = toFiniteNumber(row.due_amount, 0);
    const total = toFiniteNumber(row.total, 0);
    const rawBaseTotal = toFiniteNumber(row.base_total, total);
    const rawBaseDue = toFiniteNumber(row.base_due_amount, dueAmount);
    const baseTotal = rawBaseTotal === 0 && total !== 0 ? total : rawBaseTotal;
    const baseDue = rawBaseDue === 0 && dueAmount !== 0 ? dueAmount : rawBaseDue;
    const paidAmount = toFiniteNumber(row.paid_amount, Math.max(0, roundMoney(total - dueAmount)));
    const diff = dueDate ? daysBetweenIsoDates(dueDate, asOfIso) : null;
    const isOverdue = docType === 'INVOICE' && status !== 'DRAFT' && dueAmount > 0 && paidStatus !== 'PAID' && diff !== null && diff > 0;
    const daysOverdue = isOverdue && diff !== null ? diff : 0;

    out.push({
      id,
      invoice_number: typeof row.invoice_number === 'string' ? row.invoice_number : '',
      type: docType,
      status,
      paid_status: paidStatus,
      invoice_date: typeof row.invoice_date === 'string' ? row.invoice_date.trim().slice(0, 10) : '',
      due_date: dueDate,
      customer_id: Math.trunc(toFiniteNumber(row.customer_id, 0)),
      customer_name: typeof row.customer_name === 'string' ? row.customer_name : 'Unknown customer',
      customer_email: typeof row.customer_email === 'string' ? row.customer_email : '',
      currency_code: typeof row.currency_code === 'string' && row.currency_code ? row.currency_code : 'USD',
      currency_symbol: typeof row.currency_symbol === 'string' && row.currency_symbol ? row.currency_symbol : '$',
      total,
      due_amount: dueAmount,
      paid_amount: paidAmount,
      base_total: baseTotal,
      base_due_amount: baseDue,
      days_overdue: daysOverdue,
      is_overdue: isOverdue,
    });
  }
  return out;
}

export class BillingCompanion {
  private readonly lifetime = new AbortController();
  private target?: string;
  private readonly active = new Map<string, AbortController>();

  constructor(
    private readonly integration: BillingIntegrationClient,
    private readonly backend: BillingBackendClient,
    private readonly nowProvider: () => Date = () => new Date(),
  ) {}

  getTargetRef(): string | undefined {
    return this.target;
  }

  async serve(): Promise<void> {
    const registration = await this.integration.registerProvider({
      integrationId: INVOICESHELF_BILLING_INTEGRATION_ID,
      displayName: 'InvoiceShelf billing on this PC',
      operations: [...BILLING_OPERATIONS],
      skill: 'Read live invoices, customer balances, payment status, and receivables aging buckets directly from the local InvoiceShelf SQLite database. Home grants each operation individually.',
    });
    this.target = registration.targetRef;

    try {
      while (!this.lifetime.signal.aborted) {
        const batch = await this.integration.pollProvider({ waitMs: 25_000 });
        if (this.lifetime.signal.aborted) {
          break;
        }
        for (const canceledCallId of batch.canceledCallIds) {
          this.active.get(canceledCallId)?.abort();
        }
        for (const call of batch.calls) {
          void this.handleCall(call).catch(() => {
            // Invalidated sessions cannot deliver completions.
          });
        }
      }
    } finally {
      this.stop();
      if (this.target) {
        try {
          await this.integration.unregisterProvider({ targetRef: this.target });
        } catch {
          // Ignore unregister failure after session invalidation or shutdown.
        }
      }
    }
  }

  stop(): void {
    this.lifetime.abort();
    for (const controller of this.active.values()) {
      controller.abort();
    }
  }

  private async fetchLiveSnapshot(signal: AbortSignal): Promise<RawSnapshotPayload> {
    const resp = await this.backend.apiRequest('/_nimi/api/billing-snapshot', '', {
      method: 'GET',
      headers: { 'x-nimi-companion': '1' },
      signal,
    });
    if (!resp.ok) {
      throw new Error(`INVOICESHELF_REQUEST_${resp.status}`);
    }
    return (await resp.json()) as RawSnapshotPayload;
  }

  async executeOperation(
    operation: BillingOperationName,
    rawInputJson: string,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const input = parseJsonObjectInput(rawInputJson);
    signal.throwIfAborted();

    switch (operation) {
      case 'billing.list_invoices': {
        assertOnlyAllowedKeys(input, ['status', 'paid_status', 'overdue_only', 'customer_name', 'limit']);

        let statusFilter = 'ALL';
        if (input.status !== undefined) {
          if (typeof input.status !== 'string' || !ALLOWED_STATUSES.has(input.status.toUpperCase())) {
            throw new Error('INVOICESHELF_INVALID_INPUT');
          }
          statusFilter = input.status.toUpperCase();
        }

        let paidStatusFilter = 'ALL';
        if (input.paid_status !== undefined) {
          if (typeof input.paid_status !== 'string' || !ALLOWED_PAID_STATUSES.has(input.paid_status.toUpperCase())) {
            throw new Error('INVOICESHELF_INVALID_INPUT');
          }
          paidStatusFilter = input.paid_status.toUpperCase();
        }

        let overdueOnly = false;
        if (input.overdue_only !== undefined) {
          if (typeof input.overdue_only !== 'boolean') {
            throw new Error('INVOICESHELF_INVALID_INPUT');
          }
          overdueOnly = input.overdue_only;
        }

        let customerFilter = '';
        if (input.customer_name !== undefined) {
          if (typeof input.customer_name !== 'string' || input.customer_name.length > 120) {
            throw new Error('INVOICESHELF_INVALID_INPUT');
          }
          customerFilter = input.customer_name.trim().toLowerCase();
        }

        let limit = 50;
        if (input.limit !== undefined) {
          if (
            typeof input.limit !== 'number'
            || !Number.isSafeInteger(input.limit)
            || input.limit < 1
            || input.limit > 200
          ) {
            throw new Error('INVOICESHELF_INVALID_INPUT');
          }
          limit = input.limit;
        }

        const payload = await this.fetchLiveSnapshot(signal);
        const asOfIso = this.nowProvider().toISOString().slice(0, 10);
        const currencyCode = typeof payload.company?.currency?.code === 'string'
          ? payload.company.currency.code
          : 'USD';
        const currencySymbol = typeof payload.company?.currency?.symbol === 'string'
          ? payload.company.currency.symbol
          : '$';

        const allInvoices = mapRawInvoices(payload.invoices, asOfIso).filter((inv) => inv.type === 'INVOICE');
        const filtered = allInvoices.filter((inv) => {
          if (statusFilter !== 'ALL' && inv.status !== statusFilter) return false;
          if (paidStatusFilter !== 'ALL' && inv.paid_status !== paidStatusFilter) return false;
          if (overdueOnly && !inv.is_overdue) return false;
          if (customerFilter && !inv.customer_name.toLowerCase().includes(customerFilter)) return false;
          return true;
        });

        const sliced = filtered.slice(0, limit);
        return {
          as_of: asOfIso,
          currency: { code: currencyCode, symbol: currencySymbol },
          total_count: filtered.length,
          count: sliced.length,
          invoices: sliced,
        };
      }

      case 'billing.aging_summary': {
        assertOnlyAllowedKeys(input, ['as_of', 'include_drafts']);

        let asOfIso = this.nowProvider().toISOString().slice(0, 10);
        if (input.as_of !== undefined) {
          if (typeof input.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(input.as_of)) {
            throw new Error('INVOICESHELF_INVALID_INPUT');
          }
          asOfIso = input.as_of;
        }

        let includeDrafts = false;
        if (input.include_drafts !== undefined) {
          if (typeof input.include_drafts !== 'boolean') {
            throw new Error('INVOICESHELF_INVALID_INPUT');
          }
          includeDrafts = input.include_drafts;
        }

        const payload = await this.fetchLiveSnapshot(signal);
        const precision = Math.trunc(toFiniteNumber(payload.company?.currency?.precision, 2));
        const currencyCode = typeof payload.company?.currency?.code === 'string'
          ? payload.company.currency.code
          : 'USD';
        const currencySymbol = typeof payload.company?.currency?.symbol === 'string'
          ? payload.company.currency.symbol
          : '$';

        const allInvoices = mapRawInvoices(payload.invoices, asOfIso).filter((inv) => inv.type === 'INVOICE');
        let draftCount = 0;
        let unpaidCount = 0;
        let partiallyPaidCount = 0;
        let paidCount = 0;
        let overdueCount = 0;
        let invoiced = 0;
        let collected = 0;
        let outstanding = 0;
        let overdue = 0;
        const buckets = {
          current: 0,
          days_1_30: 0,
          days_31_60: 0,
          days_61_90: 0,
          days_90_plus: 0,
        };
        const overdueInvoices: BillingInvoiceRecord[] = [];

        for (const inv of allInvoices) {
          const isDraft = inv.status === 'DRAFT';
          if (isDraft) {
            draftCount++;
            if (!includeDrafts) continue;
          }
          if (inv.paid_status === 'PAID') paidCount++;
          else if (inv.paid_status === 'PARTIALLY_PAID') partiallyPaidCount++;
          else unpaidCount++;

          invoiced += inv.base_total;
          collected += Math.max(0, inv.base_total - inv.base_due_amount);

          if (inv.base_due_amount > 0 && inv.paid_status !== 'PAID') {
            outstanding += inv.base_due_amount;
            const diff = inv.due_date ? daysBetweenIsoDates(inv.due_date, asOfIso) : null;
            if (diff !== null && diff > 0) {
              overdueCount++;
              overdue += inv.base_due_amount;
              overdueInvoices.push({ ...inv, days_overdue: diff, is_overdue: true });
              if (diff <= 30) buckets.days_1_30 += inv.base_due_amount;
              else if (diff <= 60) buckets.days_31_60 += inv.base_due_amount;
              else if (diff <= 90) buckets.days_61_90 += inv.base_due_amount;
              else buckets.days_90_plus += inv.base_due_amount;
            } else {
              buckets.current += inv.base_due_amount;
            }
          }
        }

        overdueInvoices.sort((a, b) => b.days_overdue - a.days_overdue || b.base_due_amount - a.base_due_amount);

        return {
          as_of: asOfIso,
          include_drafts: includeDrafts,
          currency: { code: currencyCode, symbol: currencySymbol },
          counts: {
            total: allInvoices.length,
            draft: draftCount,
            unpaid: unpaidCount,
            partially_paid: partiallyPaidCount,
            paid: paidCount,
            overdue: overdueCount,
          },
          totals: {
            invoiced: roundMoney(invoiced, precision),
            collected: roundMoney(collected, precision),
            outstanding: roundMoney(outstanding, precision),
            overdue: roundMoney(overdue, precision),
          },
          buckets: {
            current: roundMoney(buckets.current, precision),
            days_1_30: roundMoney(buckets.days_1_30, precision),
            days_31_60: roundMoney(buckets.days_31_60, precision),
            days_61_90: roundMoney(buckets.days_61_90, precision),
            days_90_plus: roundMoney(buckets.days_90_plus, precision),
          },
          top_overdue: overdueInvoices.slice(0, 10),
        };
      }
    }
  }

  private async dispatch(
    call: NimiIntegrationProviderCall,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (call.targetRef !== this.target || !call.consumerRef || !OPERATION_NAMES.has(call.operation)) {
      throw new Error('INVOICESHELF_OPERATION_UNAVAILABLE');
    }
    return this.executeOperation(call.operation as BillingOperationName, call.inputJson, signal);
  }

  private async handleCall(call: NimiIntegrationProviderCall): Promise<void> {
    const controller = new AbortController();
    this.active.set(call.callId, controller);
    try {
      let resultJson = '';
      let errorCode = '';
      try {
        resultJson = JSON.stringify(await this.dispatch(call, controller.signal));
      } catch (error) {
        errorCode = error instanceof Error && /^INVOICESHELF_[A-Z0-9_]+$/u.test(error.message)
          ? error.message
          : 'INVOICESHELF_REQUEST_FAILED';
      }
      if (controller.signal.aborted || this.lifetime.signal.aborted) {
        return;
      }
      await this.integration.completeProvider({
        callId: call.callId,
        resultJson,
        errorCode,
      });
    } finally {
      this.active.delete(call.callId);
    }
  }
}
