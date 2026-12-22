import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiRequireRuntimeBlockedResult,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
} from '@nimiplatform/app-shell';
import type { NimiLocalAppTextMessage } from '@nimiplatform/sdk';

export const ASSISTANT_SLOT_ID = 'assistant';
export const EZBOOKKEEPING_LEDGER_INTEGRATION_ID =
  'io.github.nimiplatform.ezbookkeeping.ledger.v1';
export const EZBOOKKEEPING_RECORD_OPERATION = 'ledger.record_transaction';

export type BillingCopilotMode = 'draft-items' | 'overdue-followup' | 'aging-summary';

export interface InvoiceShelfCurrencyView {
  readonly id: number;
  readonly code: string;
  readonly symbol: string;
  readonly precision: number;
}

export interface InvoiceShelfCustomerView {
  readonly id: number;
  readonly name: string;
  readonly contactName: string;
  readonly companyName: string;
  readonly email: string;
  readonly phone: string;
  readonly currencyCode: string;
  readonly currencySymbol: string;
}

export interface InvoiceShelfLineItemView {
  readonly name: string;
  readonly description: string;
  readonly quantity: number;
  readonly price: number;
  readonly total: number;
}

export interface InvoiceShelfInvoiceView {
  readonly id: number;
  readonly invoiceNumber: string;
  readonly type: string;
  readonly status: string;
  readonly paidStatus: string;
  readonly invoiceDate: string;
  readonly dueDate: string;
  readonly customerId: number;
  readonly customerName: string;
  readonly customerEmail: string;
  readonly currencyCode: string;
  readonly currencySymbol: string;
  readonly subTotal: number;
  readonly tax: number;
  readonly total: number;
  readonly dueAmount: number;
  readonly paidAmount: number;
  readonly daysOverdue: number;
  readonly isOverdue: boolean;
  readonly referenceNumber: string;
  readonly notes: string;
  readonly items: readonly InvoiceShelfLineItemView[];
}

export interface InvoiceShelfPaymentView {
  readonly id: number;
  readonly paymentNumber: string;
  readonly paymentDate: string;
  readonly amount: number;
  readonly currencyCode: string;
  readonly currencySymbol: string;
  readonly customerId: number;
  readonly customerName: string;
  readonly paymentMethod: string;
  readonly notes: string;
}

export interface InvoiceShelfCatalogItemView {
  readonly id: number;
  readonly name: string;
  readonly description: string;
  readonly price: number;
  readonly currencyCode: string;
}

export interface InvoiceShelfAgingView {
  readonly current: number;
  readonly days1To30: number;
  readonly days31To60: number;
  readonly days61To90: number;
  readonly days90Plus: number;
}

export interface InvoiceShelfSummaryView {
  readonly invoiceCount: number;
  readonly customerCount: number;
  readonly paymentCount: number;
  readonly draftCount: number;
  readonly unpaidCount: number;
  readonly partiallyPaidCount: number;
  readonly paidCount: number;
  readonly overdueCount: number;
  readonly totalInvoiced: number;
  readonly totalCollected: number;
  readonly totalOutstanding: number;
  readonly totalOverdue: number;
}

export interface InvoiceShelfLiveSnapshot {
  readonly asOf: string;
  readonly companyName: string;
  readonly currency: InvoiceShelfCurrencyView;
  readonly summary: InvoiceShelfSummaryView;
  readonly aging: InvoiceShelfAgingView;
  readonly customers: readonly InvoiceShelfCustomerView[];
  readonly invoices: readonly InvoiceShelfInvoiceView[];
  readonly payments: readonly InvoiceShelfPaymentView[];
  readonly catalogItems: readonly InvoiceShelfCatalogItemView[];
}

export type BillingCopilotRunResult =
  | { readonly status: 'completed'; readonly text: string }
  | { readonly status: 'canceled'; readonly text: string }
  | { readonly status: 'connection-required'; readonly blocked: NimiRequireRuntimeBlockedResult }
  | { readonly status: 'failed'; readonly message: string; readonly text: string };

export interface RecordedLedgerEntry {
  readonly ok: true;
  readonly recordedAt: string;
  readonly type: 'expense' | 'income';
  readonly amount: number;
  readonly currency: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly categoryName: string;
  readonly comment: string;
}

export interface EzBookkeepingTargetSummary {
  readonly targetRef: string;
  readonly displayName: string;
  readonly available: boolean;
  readonly canRecord: boolean;
}

export interface EzBookkeepingCatalogEntry {
  readonly targetRef: string;
  readonly integrationId: string;
  readonly displayName?: string;
  readonly available: boolean;
  readonly permittedOperations: readonly string[];
  readonly operations?: ReadonlyArray<{ readonly name: string }>;
}

export type RecordInvoiceIncomeOutcome =
  | { readonly status: 'completed'; readonly targetRef: string; readonly entry: RecordedLedgerEntry }
  | { readonly status: 'connection-required' }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string }
  | { readonly status: 'failed'; readonly message: string };

export interface RecordInvoiceIncomeInput {
  readonly invoice: Pick<
    InvoiceShelfInvoiceView,
    'invoiceNumber' | 'customerName' | 'total' | 'paidAmount' | 'currencyCode' | 'invoiceDate'
  >;
  readonly amount?: number;
  readonly date?: string;
  readonly accountId?: string;
  readonly preferredTargetRef?: string;
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function toFiniteNumber(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function mapRawLineItems(raw: unknown): InvoiceShelfLineItemView[] {
  if (!Array.isArray(raw)) return [];
  const out: InvoiceShelfLineItemView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    out.push({
      name: typeof rec.name === 'string' ? rec.name : '',
      description: typeof rec.description === 'string' ? rec.description : '',
      quantity: toFiniteNumber(rec.quantity, 0),
      price: toFiniteNumber(rec.price, 0),
      total: toFiniteNumber(rec.total, 0),
    });
  }
  return out;
}

function mapRawInvoices(raw: unknown): InvoiceShelfInvoiceView[] {
  if (!Array.isArray(raw)) return [];
  const out: InvoiceShelfInvoiceView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = Math.trunc(toFiniteNumber(rec.id, 0));
    if (!Number.isSafeInteger(id) || id < 1) continue;
    out.push({
      id,
      invoiceNumber: typeof rec.invoice_number === 'string' ? rec.invoice_number : `INV-${id}`,
      type: typeof rec.type === 'string' && rec.type ? rec.type.toUpperCase() : 'INVOICE',
      status: typeof rec.status === 'string' && rec.status ? rec.status.toUpperCase() : 'DRAFT',
      paidStatus: typeof rec.paid_status === 'string' && rec.paid_status ? rec.paid_status.toUpperCase() : 'UNPAID',
      invoiceDate: typeof rec.invoice_date === 'string' ? rec.invoice_date : '',
      dueDate: typeof rec.due_date === 'string' ? rec.due_date : '',
      customerId: Math.trunc(toFiniteNumber(rec.customer_id, 0)),
      customerName: typeof rec.customer_name === 'string' && rec.customer_name ? rec.customer_name : 'Unknown customer',
      customerEmail: typeof rec.customer_email === 'string' ? rec.customer_email : '',
      currencyCode: typeof rec.currency_code === 'string' && rec.currency_code ? rec.currency_code.toUpperCase() : 'USD',
      currencySymbol: typeof rec.currency_symbol === 'string' && rec.currency_symbol ? rec.currency_symbol : '$',
      subTotal: toFiniteNumber(rec.sub_total, 0),
      tax: toFiniteNumber(rec.tax, 0),
      total: toFiniteNumber(rec.total, 0),
      dueAmount: toFiniteNumber(rec.due_amount, 0),
      paidAmount: toFiniteNumber(rec.paid_amount, 0),
      daysOverdue: Math.max(0, Math.trunc(toFiniteNumber(rec.days_overdue, 0))),
      isOverdue: Boolean(rec.is_overdue),
      referenceNumber: typeof rec.reference_number === 'string' ? rec.reference_number : '',
      notes: typeof rec.notes === 'string' ? rec.notes : '',
      items: mapRawLineItems(rec.items),
    });
  }
  return out;
}

function mapRawCustomers(raw: unknown): InvoiceShelfCustomerView[] {
  if (!Array.isArray(raw)) return [];
  const out: InvoiceShelfCustomerView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = Math.trunc(toFiniteNumber(rec.id, 0));
    if (!Number.isSafeInteger(id) || id < 1) continue;
    out.push({
      id,
      name: typeof rec.name === 'string' ? rec.name : `Customer #${id}`,
      contactName: typeof rec.contact_name === 'string' ? rec.contact_name : '',
      companyName: typeof rec.company_name === 'string' ? rec.company_name : '',
      email: typeof rec.email === 'string' ? rec.email : '',
      phone: typeof rec.phone === 'string' ? rec.phone : '',
      currencyCode: typeof rec.currency_code === 'string' && rec.currency_code ? rec.currency_code.toUpperCase() : 'USD',
      currencySymbol: typeof rec.currency_symbol === 'string' && rec.currency_symbol ? rec.currency_symbol : '$',
    });
  }
  return out;
}

function mapRawPayments(raw: unknown): InvoiceShelfPaymentView[] {
  if (!Array.isArray(raw)) return [];
  const out: InvoiceShelfPaymentView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = Math.trunc(toFiniteNumber(rec.id, 0));
    if (!Number.isSafeInteger(id) || id < 1) continue;
    out.push({
      id,
      paymentNumber: typeof rec.payment_number === 'string' ? rec.payment_number : `PAY-${id}`,
      paymentDate: typeof rec.payment_date === 'string' ? rec.payment_date : '',
      amount: toFiniteNumber(rec.amount, 0),
      currencyCode: typeof rec.currency_code === 'string' && rec.currency_code ? rec.currency_code.toUpperCase() : 'USD',
      currencySymbol: typeof rec.currency_symbol === 'string' && rec.currency_symbol ? rec.currency_symbol : '$',
      customerId: Math.trunc(toFiniteNumber(rec.customer_id, 0)),
      customerName: typeof rec.customer_name === 'string' && rec.customer_name ? rec.customer_name : 'Unknown customer',
      paymentMethod: typeof rec.payment_method === 'string' ? rec.payment_method : '',
      notes: typeof rec.notes === 'string' ? rec.notes : '',
    });
  }
  return out;
}

function mapRawCatalogItems(raw: unknown): InvoiceShelfCatalogItemView[] {
  if (!Array.isArray(raw)) return [];
  const out: InvoiceShelfCatalogItemView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = Math.trunc(toFiniteNumber(rec.id, 0));
    if (!Number.isSafeInteger(id) || id < 1) continue;
    out.push({
      id,
      name: typeof rec.name === 'string' ? rec.name : `Item #${id}`,
      description: typeof rec.description === 'string' ? rec.description : '',
      price: toFiniteNumber(rec.price, 0),
      currencyCode: typeof rec.currency_code === 'string' && rec.currency_code ? rec.currency_code.toUpperCase() : 'USD',
    });
  }
  return out;
}

export async function fetchLiveInvoiceShelfSnapshot(
  fetchImpl: typeof fetch = fetch,
): Promise<InvoiceShelfLiveSnapshot> {
  const resp = await fetchImpl('/_nimi/api/billing-snapshot', {
    headers: { Accept: 'application/json' },
    credentials: 'same-origin',
  });
  if (resp.status === 401) {
    throw new Error('Sign in to InvoiceShelf to inspect live SQLite billing records.');
  }
  if (!resp.ok) {
    throw new Error(`Failed to read InvoiceShelf SQLite billing snapshot (HTTP ${resp.status}).`);
  }
  const raw = (await resp.json()) as Record<string, unknown>;
  const rawCompany = (raw.company && typeof raw.company === 'object' ? raw.company : {}) as Record<string, unknown>;
  const rawCurrency = (rawCompany.currency && typeof rawCompany.currency === 'object'
    ? rawCompany.currency
    : {}) as Record<string, unknown>;
  const rawSummary = (raw.summary && typeof raw.summary === 'object' ? raw.summary : {}) as Record<string, unknown>;
  const rawAging = (raw.aging && typeof raw.aging === 'object' ? raw.aging : {}) as Record<string, unknown>;

  const invoices = mapRawInvoices(raw.invoices);
  const customers = mapRawCustomers(raw.customers);
  const payments = mapRawPayments(raw.payments);
  const catalogItems = mapRawCatalogItems(raw.catalog_items);

  return {
    asOf: typeof raw.as_of === 'string' && raw.as_of ? raw.as_of : new Date().toISOString().slice(0, 10),
    companyName: typeof rawCompany.name === 'string' && rawCompany.name ? rawCompany.name : 'My Studio',
    currency: {
      id: Math.trunc(toFiniteNumber(rawCurrency.id, 1)),
      code: typeof rawCurrency.code === 'string' && rawCurrency.code ? rawCurrency.code.toUpperCase() : 'USD',
      symbol: typeof rawCurrency.symbol === 'string' && rawCurrency.symbol ? rawCurrency.symbol : '$',
      precision: Math.max(0, Math.min(6, Math.trunc(toFiniteNumber(rawCurrency.precision, 2)))),
    },
    summary: {
      invoiceCount: Math.trunc(toFiniteNumber(rawSummary.invoice_count, invoices.length)),
      customerCount: Math.trunc(toFiniteNumber(rawSummary.customer_count, customers.length)),
      paymentCount: Math.trunc(toFiniteNumber(rawSummary.payment_count, payments.length)),
      draftCount: Math.trunc(toFiniteNumber(rawSummary.draft_count, 0)),
      unpaidCount: Math.trunc(toFiniteNumber(rawSummary.unpaid_count, 0)),
      partiallyPaidCount: Math.trunc(toFiniteNumber(rawSummary.partially_paid_count, 0)),
      paidCount: Math.trunc(toFiniteNumber(rawSummary.paid_count, 0)),
      overdueCount: Math.trunc(toFiniteNumber(rawSummary.overdue_count, 0)),
      totalInvoiced: toFiniteNumber(rawSummary.total_invoiced, 0),
      totalCollected: toFiniteNumber(rawSummary.total_collected, 0),
      totalOutstanding: toFiniteNumber(rawSummary.total_outstanding, 0),
      totalOverdue: toFiniteNumber(rawSummary.total_overdue, 0),
    },
    aging: {
      current: toFiniteNumber(rawAging.current, 0),
      days1To30: toFiniteNumber(rawAging.days_1_30, 0),
      days31To60: toFiniteNumber(rawAging.days_31_60, 0),
      days61To90: toFiniteNumber(rawAging.days_61_90, 0),
      days90Plus: toFiniteNumber(rawAging.days_90_plus, 0),
    },
    customers,
    invoices,
    payments,
    catalogItems,
  };
}

export function buildBillingCopilotMessages(
  mode: BillingCopilotMode,
  userPrompt: string,
  snapshot: InvoiceShelfLiveSnapshot,
  todayIso = snapshot.asOf || new Date().toISOString().slice(0, 10),
): NimiLocalAppTextMessage[] {
  const curCode = snapshot.currency.code;
  const overdue = snapshot.invoices.filter((inv) => inv.isOverdue);
  const recentInvoices = snapshot.invoices.slice(0, 20);
  const recentPayments = snapshot.payments.slice(0, 10);

  const formatInvoice = (inv: InvoiceShelfInvoiceView): string => {
    const parts = [
      `${inv.invoiceNumber} (${inv.customerName}${inv.customerEmail ? ` <${inv.customerEmail}>` : ''})`,
      `status=${inv.status}/${inv.paidStatus}`,
      `total=${inv.total.toFixed(2)} ${inv.currencyCode}`,
      `due=${inv.dueAmount.toFixed(2)} ${inv.currencyCode}`,
      `issued=${inv.invoiceDate || 'n/a'}`,
      `due_date=${inv.dueDate || 'n/a'}`,
    ];
    if (inv.isOverdue) {
      parts.push(`OVERDUE ${inv.daysOverdue}d`);
    }
    if (inv.items.length > 0) {
      const itemsText = inv.items.slice(0, 4).map((i) => `${i.name} (${i.quantity} × ${i.price.toFixed(2)})`).join('; ');
      parts.push(`items=[${itemsText}]`);
    }
    return `- ${parts.join(' | ')}`;
  };

  const formatCustomer = (cust: InvoiceShelfCustomerView): string =>
    `- ${cust.name}${cust.companyName ? ` (${cust.companyName})` : ''}${cust.email ? ` <${cust.email}>` : ''} [${cust.currencyCode}]`;

  const formatPayment = (pay: InvoiceShelfPaymentView): string =>
    `- ${pay.paymentNumber}: ${pay.amount.toFixed(2)} ${pay.currencyCode} from ${pay.customerName} on ${pay.paymentDate}${pay.paymentMethod ? ` via ${pay.paymentMethod}` : ''}`;

  const formatCatalogItem = (item: InvoiceShelfCatalogItemView): string =>
    `- ${item.name}: ${item.price.toFixed(2)} ${item.currencyCode}${item.description ? ` — ${item.description.slice(0, 80)}` : ''}`;

  const modeGuidance: Record<BillingCopilotMode, string> = {
    'draft-items':
      'Focus on drafting clean, ready-to-paste invoice line items (item name, concise scope description, quantity/unit, unit rate, line total, and suggested payment terms) grounded in the company catalog and existing billing patterns.',
    'overdue-followup':
      'Focus on drafting polite, firm, professional overdue payment reminder emails with subject line, invoice number, exact balance due, original due date, and clear next step. Never fabricate invoice numbers or balances.',
    'aging-summary':
      'Focus on analyzing live receivables health, aging buckets (Current, 1-30d, 31-60d, 61-90d, 90+d), collection efficiency, concentration risk by customer, and concrete cashflow follow-up priorities.',
  };

  const defaultPrompts: Record<BillingCopilotMode, string> = {
    'draft-items':
      'Draft itemized invoice line items based on my catalog rates and typical deliverables, including subtotal and Net 14 payment terms.',
    'overdue-followup':
      'Draft polite, professional overdue payment follow-up emails for my currently overdue invoices with exact invoice numbers, amounts, and due dates.',
    'aging-summary':
      'Summarize my live receivables aging buckets, cashflow collection rate, and prioritized follow-up actions.',
  };

  const systemText = [
    `You are the InvoiceShelf AI Billing Copilot for "${snapshot.companyName}".`,
    `Today is ${todayIso}. Ground every number, customer, invoice, and payment strictly in the live local InvoiceShelf SQLite data below. Never invent invoices, balances, or client emails.`,
    modeGuidance[mode],
    '',
    `Summary (${curCode}): ${snapshot.summary.invoiceCount} invoices (${snapshot.summary.paidCount} paid, ${snapshot.summary.partiallyPaidCount} partial, ${snapshot.summary.unpaidCount} unpaid, ${snapshot.summary.draftCount} draft, ${snapshot.summary.overdueCount} overdue) | Customers: ${snapshot.summary.customerCount}`,
    `Totals (${curCode}): Invoiced ${snapshot.summary.totalInvoiced.toFixed(2)} | Collected ${snapshot.summary.totalCollected.toFixed(2)} | Outstanding ${snapshot.summary.totalOutstanding.toFixed(2)} | Overdue ${snapshot.summary.totalOverdue.toFixed(2)}`,
    `Aging Buckets (${curCode}): Current ${snapshot.aging.current.toFixed(2)} | 1-30d ${snapshot.aging.days1To30.toFixed(2)} | 31-60d ${snapshot.aging.days31To60.toFixed(2)} | 61-90d ${snapshot.aging.days61To90.toFixed(2)} | 90+d ${snapshot.aging.days90Plus.toFixed(2)}`,
    '',
    'Overdue invoices:',
    overdue.length > 0 ? overdue.map(formatInvoice).join('\n') : '- (none)',
    '',
    'Recent invoices:',
    recentInvoices.length > 0 ? recentInvoices.map(formatInvoice).join('\n') : '- (none)',
    '',
    'Customers:',
    snapshot.customers.length > 0 ? snapshot.customers.slice(0, 20).map(formatCustomer).join('\n') : '- (none)',
    '',
    'Recent payments:',
    recentPayments.length > 0 ? recentPayments.map(formatPayment).join('\n') : '- (none)',
    '',
    'Catalog items:',
    snapshot.catalogItems.length > 0 ? snapshot.catalogItems.slice(0, 20).map(formatCatalogItem).join('\n') : '- (none)',
  ].join('\n');

  return [
    { role: 'system', text: systemText },
    { role: 'user', text: userPrompt.trim() || defaultPrompts[mode] },
  ];
}

export async function runBillingCopilotStream(options: {
  readonly mode: BillingCopilotMode;
  readonly prompt: string;
  readonly snapshot: InvoiceShelfLiveSnapshot;
  readonly onDelta?: (accumulatedText: string) => void;
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}): Promise<BillingCopilotRunResult> {
  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const runtimeResult = await requireFn({
    feature: 'AI Billing Copilot',
    action: 'ai',
    slotId: ASSISTANT_SLOT_ID,
    signal: options.signal,
  });

  if (isNimiConnectionRequiredResult(runtimeResult)) {
    return { status: 'connection-required', blocked: runtimeResult };
  }
  if (!runtimeResult.ok) {
    return { status: 'failed', message: 'Nimi Runtime is currently unavailable.', text: '' };
  }

  const { scope } = runtimeResult;
  if (options.signal?.aborted || scope.signal.aborted) {
    return { status: 'canceled', text: '' };
  }

  const messages = buildBillingCopilotMessages(options.mode, options.prompt, options.snapshot);
  const stream = await scope.client.ai.text.streamTurn({
    selection: { slotId: ASSISTANT_SLOT_ID },
    messages,
    temperature: 0.35,
    maxTokens: 1600,
  });

  if (options.signal?.aborted || scope.signal.aborted) {
    void Promise.resolve(stream.cancel()).catch(() => undefined);
    return { status: 'canceled', text: '' };
  }

  let accumulated = '';
  let canceled = false;

  const cancelStream = (): void => {
    if (canceled) return;
    canceled = true;
    void Promise.resolve(stream.cancel()).catch(() => undefined);
  };

  options.signal?.addEventListener('abort', cancelStream, { once: true });
  scope.signal.addEventListener('abort', cancelStream, { once: true });

  try {
    for await (const event of stream) {
      if (canceled || options.signal?.aborted || scope.signal.aborted) {
        cancelStream();
        return { status: 'canceled', text: accumulated };
      }
      if (event.type === 'delta') {
        accumulated += event.text;
        options.onDelta?.(accumulated);
        if (canceled || options.signal?.aborted || scope.signal.aborted) {
          cancelStream();
          return { status: 'canceled', text: accumulated };
        }
      } else if (event.type === 'failed') {
        return {
          status: 'failed',
          message: event.actionHint || event.reasonCode || 'AI Billing Copilot failed.',
          text: accumulated,
        };
      } else if (event.type === 'completed') {
        break;
      }
    }
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return { status: 'completed', text: accumulated };
  } catch (error) {
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : 'AI Billing Copilot failed.',
      text: accumulated,
    };
  } finally {
    options.signal?.removeEventListener('abort', cancelStream);
    scope.signal.removeEventListener('abort', cancelStream);
  }
}

export function resolveEzBookkeepingTarget(
  catalog: readonly EzBookkeepingCatalogEntry[],
  operation: string,
  preferredTargetRef?: string,
):
  | { readonly status: 'ready'; readonly target: EzBookkeepingCatalogEntry }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string } {
  // Strict preferredTargetRef binding: fail closed when an explicitly bound target is
  // blank, disconnected, unavailable, or lacks permission — never silently fall back to
  // a different ezBookkeeping instance.
  if (preferredTargetRef !== undefined) {
    const trimmedRef = preferredTargetRef.trim();
    if (!trimmedRef) {
      return {
        status: 'provider-unavailable',
        message: 'The bound ezBookkeeping ledger target is no longer valid. Re-select a connected ezBookkeeping instance.',
      };
    }
    const exactTarget = catalog.find(
      (target) =>
        target.targetRef === trimmedRef
        && target.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
    );
    if (!exactTarget || !exactTarget.available) {
      return {
        status: 'provider-unavailable',
        message: 'The bound ezBookkeeping instance is no longer connected in Nimi Home.',
      };
    }
    if (!exactTarget.permittedOperations.includes(operation)) {
      return {
        status: 'permission-required',
        message: `Allow InvoiceShelf to use "${exactTarget.displayName || 'ezBookkeeping · Personal Ledger'}" (${operation}) under Nimi Home → Integrations.`,
      };
    }
    return { status: 'ready', target: exactTarget };
  }

  const candidates = catalog.filter(
    (target) => target.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  );
  const liveTarget =
    candidates.find(
      (target) => target.available && target.permittedOperations.includes(operation),
    )
    ?? candidates.find((target) => target.available)
    ?? candidates[0];

  if (!liveTarget || !liveTarget.available) {
    return {
      status: 'provider-unavailable',
      message: 'Open ezBookkeeping in Nimi to record this invoice income.',
    };
  }

  if (!liveTarget.permittedOperations.includes(operation)) {
    return {
      status: 'permission-required',
      message:
        'Allow InvoiceShelf to use "ezBookkeeping · Personal Ledger" under Nimi Home → Integrations.',
    };
  }

  return { status: 'ready', target: liveTarget };
}

export async function listEzBookkeepingTargets(options: {
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
} = {}): Promise<
  | { readonly ok: true; readonly targets: readonly EzBookkeepingTargetSummary[] }
  | { readonly ok: false; readonly reason: 'connection-required' | 'failed'; readonly message: string }
> {
  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const guard = await requireFn({
    feature: 'Connect ezBookkeeping Ledger',
    action: 'partners',
    signal: options.signal,
  });
  if (isNimiConnectionRequiredResult(guard) || !guard.ok) {
    return {
      ok: false,
      reason: 'connection-required',
      message: 'Connect to Nimi Home to discover running ezBookkeeping ledgers.',
    };
  }
  if (options.signal?.aborted || guard.scope.signal.aborted) {
    return { ok: false, reason: 'failed', message: 'Request cancelled.' };
  }
  try {
    const catalog = await guard.scope.client.integration.listCatalog();
    if (options.signal?.aborted || guard.scope.signal.aborted) {
      return { ok: false, reason: 'failed', message: 'Request cancelled.' };
    }
    const targets: EzBookkeepingTargetSummary[] = catalog
      .filter((entry) => entry.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID)
      .map((entry) => ({
        targetRef: entry.targetRef,
        displayName: entry.displayName || 'ezBookkeeping · Personal Ledger',
        available: Boolean(entry.available),
        canRecord: Boolean(entry.available) && entry.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION),
      }));
    return { ok: true, targets };
  } catch (error) {
    return {
      ok: false,
      reason: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Records a live InvoiceShelf paid invoice directly into ezBookkeeping over Nimi's
 * local `integration.consume` bridge (`io.github.nimiplatform.ezbookkeeping.ledger.v1`)
 * as a real `income` transaction.
 *
 * When `preferredTargetRef` is provided, binding is strict and fail-closed: if that exact
 * ledger instance disappears, goes offline, or loses permission, zero `integration.invoke`
 * calls are made.
 */
export async function recordInvoiceIncomeInEzBookkeeping(
  input: RecordInvoiceIncomeInput,
): Promise<RecordInvoiceIncomeOutcome> {
  const { invoice } = input;
  const effectiveAmount = roundMoney(
    input.amount !== undefined
      ? input.amount
      : invoice.paidAmount > 0
        ? invoice.paidAmount
        : invoice.total,
  );
  if (!Number.isFinite(effectiveAmount) || effectiveAmount <= 0) {
    return { status: 'failed', message: 'Invoice income amount must be greater than zero.' };
  }

  const requireFn = input.requireRuntimeFn ?? requireNimiRuntime;
  const guard = await requireFn({
    feature: 'Record Income in ezBookkeeping',
    action: 'partners',
    signal: input.signal,
  });

  if (isNimiConnectionRequiredResult(guard) || !guard.ok) {
    return { status: 'connection-required' };
  }

  const { scope } = guard;
  if (input.signal?.aborted || scope.signal.aborted) {
    return { status: 'failed', message: 'Request cancelled.' };
  }

  try {
    const targets = await scope.client.integration.listCatalog();
    if (input.signal?.aborted || scope.signal.aborted) {
      return { status: 'failed', message: 'Request cancelled.' };
    }
    const resolved = resolveEzBookkeepingTarget(
      targets,
      EZBOOKKEEPING_RECORD_OPERATION,
      input.preferredTargetRef,
    );
    if (resolved.status !== 'ready') {
      return resolved;
    }

    const comment = `Invoice ${invoice.invoiceNumber} — ${invoice.customerName}`.trim().slice(0, 256);
    const payload: Record<string, unknown> = {
      type: 'income',
      amount: effectiveAmount,
      currency: invoice.currencyCode.trim().toUpperCase() || 'USD',
      comment,
      date: (input.date ?? invoice.invoiceDate).trim() || new Date().toISOString().slice(0, 10),
      sourceApp: 'InvoiceShelf',
    };
    if (input.accountId && input.accountId.trim()) {
      payload.accountId = input.accountId.trim().slice(0, 64);
    }

    let call = await scope.client.integration.invoke({
      targetRef: resolved.target.targetRef,
      operation: EZBOOKKEEPING_RECORD_OPERATION,
      inputJson: JSON.stringify(payload),
    });

    const deadline = Date.now() + 20_000;
    while (call.status === 'accepted' && Date.now() < deadline) {
      if (input.signal?.aborted || scope.signal.aborted) {
        return { status: 'failed', message: 'Request cancelled.' };
      }
      await sleep(250);
      if (input.signal?.aborted || scope.signal.aborted) {
        return { status: 'failed', message: 'Request cancelled.' };
      }
      call = await scope.client.integration.getCall({ callId: call.callId });
    }

    if (call.status !== 'completed') {
      return {
        status: 'failed',
        message: call.errorCode
          ? `ezBookkeeping rejected the entry (${call.errorCode}).`
          : `Integration call ended with status "${call.status}".`,
      };
    }

    const parsed = JSON.parse(call.resultJson || '{}') as RecordedLedgerEntry;
    return {
      status: 'completed',
      targetRef: resolved.target.targetRef,
      entry: parsed,
    };
  } catch (error) {
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
