import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
} from '@nimiplatform/app-shell';
import {
  addDaysIso,
  createId,
  getTodayIso,
  nextSequenceNumber,
  roundMoney,
} from './calculations';
import type {
  Customer,
  Invoice,
  InvoiceShelfWorkspace,
  LineItem,
} from './types';

export const KIMAI_TIMESHEETS_INTEGRATION_ID =
  'io.github.nimiplatform.kimai.timesheets.v1';
export const KIMAI_LIST_UNBILLED_OPERATION = 'timesheets.list_unbilled';

export const EZBOOKKEEPING_LEDGER_INTEGRATION_ID =
  'io.github.nimiplatform.ezbookkeeping.ledger.v1';
export const EZBOOKKEEPING_RECORD_OPERATION = 'ledger.record_transaction';

export interface KimaiUnbilledEntry {
  readonly id: string;
  readonly customerName: string;
  readonly customerEmail?: string;
  readonly projectName: string;
  readonly activityName: string;
  readonly description: string;
  readonly hours: number;
  readonly hourlyRate: number;
  readonly totalAmount: number;
  readonly currency: string;
  readonly date: string;
}

export interface ImportKimaiInput {
  readonly customerName?: string;
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}

export type ImportKimaiOutcome =
  | { readonly status: 'completed'; readonly entries: readonly KimaiUnbilledEntry[] }
  | { readonly status: 'empty'; readonly message: string }
  | { readonly status: 'connection-required' }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string }
  | { readonly status: 'failed'; readonly message: string };

export interface RecordInvoicePaymentToLedgerInput {
  readonly invoice: Pick<Invoice, 'id' | 'number' | 'currency' | 'issueDate' | 'dueDate'>;
  readonly customerName: string;
  readonly amount: number;
  readonly date?: string;
  readonly paymentNumber?: string;
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}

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

export type RecordInvoicePaymentToLedgerOutcome =
  | { readonly status: 'completed'; readonly entry: RecordedLedgerEntry }
  | { readonly status: 'connection-required' }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string }
  | { readonly status: 'failed'; readonly message: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function extractNamedString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const name = (value as { name?: unknown }).name;
    if (typeof name === 'string') return name.trim();
  }
  return '';
}

/**
 * Parses `timesheets.list_unbilled` response payloads into normalized Kimai entries.
 */
export function parseKimaiUnbilledResponse(
  resultJson: string,
): readonly KimaiUnbilledEntry[] {
  if (!resultJson.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(resultJson);
  } catch {
    return [];
  }

  const rootObj =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;

  const fallbackCurrency =
    rootObj && typeof rootObj.currency === 'string' && rootObj.currency.trim()
      ? rootObj.currency.trim().toUpperCase()
      : 'USD';

  // Extract optional customerEmail lookup from Kimai `groups`
  const emailByCustomer = new Map<string, string>();
  if (rootObj && Array.isArray(rootObj.groups)) {
    for (const grp of rootObj.groups) {
      if (grp && typeof grp === 'object' && !Array.isArray(grp)) {
        const g = grp as Record<string, unknown>;
        const name = typeof g.customerName === 'string' ? g.customerName.trim().toLowerCase() : '';
        const email = typeof g.customerEmail === 'string' ? g.customerEmail.trim() : '';
        if (name && email) {
          emailByCustomer.set(name, email);
        }
      }
    }
  }

  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(rootObj?.entries)
      ? (rootObj.entries as unknown[])
      : Array.isArray(rootObj?.timesheets)
        ? (rootObj.timesheets as unknown[])
        : Array.isArray(rootObj?.items)
          ? (rootObj.items as unknown[])
          : Array.isArray(rootObj?.unbilled)
            ? (rootObj.unbilled as unknown[])
            : [];

  const entries: KimaiUnbilledEntry[] = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const raw = rawList[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const obj = raw as Record<string, unknown>;

    let hours = Number(obj.hours ?? obj.durationHours ?? NaN);
    if (!Number.isFinite(hours) || hours <= 0) {
      const minutes = Number(obj.durationMinutes ?? obj.minutes ?? NaN);
      if (Number.isFinite(minutes) && minutes > 0) {
        hours = minutes / 60;
      } else {
        const seconds = Number(obj.durationSeconds ?? obj.duration ?? NaN);
        if (Number.isFinite(seconds) && seconds > 0) {
          hours = seconds / 3600;
        }
      }
    }
    if (!Number.isFinite(hours) || hours <= 0) continue;
    hours = roundMoney(hours);

    let hourlyRate = Number(
      obj.hourlyRate ?? obj.rate ?? obj.unitPrice ?? obj.billableRate ?? NaN,
    );
    const explicitTotal = Number(
      obj.totalAmount ?? obj.billableAmount ?? obj.total ?? obj.amount ?? NaN,
    );
    if ((!Number.isFinite(hourlyRate) || hourlyRate <= 0) && Number.isFinite(explicitTotal) && explicitTotal > 0) {
      hourlyRate = roundMoney(explicitTotal / hours);
    }
    if (!Number.isFinite(hourlyRate) || hourlyRate < 0) {
      hourlyRate = 0;
    } else {
      hourlyRate = roundMoney(hourlyRate);
    }

    const totalAmount =
      Number.isFinite(explicitTotal) && explicitTotal >= 0
        ? roundMoney(explicitTotal)
        : roundMoney(hours * hourlyRate);

    const id =
      typeof obj.entryId === 'string' && obj.entryId.trim()
        ? obj.entryId.trim()
        : typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim()
          : typeof obj.id === 'number'
            ? String(obj.id)
            : `kimai-entry-${i + 1}`;

    const customerName =
      extractNamedString(obj.customerName) ||
      extractNamedString(obj.customer) ||
      extractNamedString(obj.clientName) ||
      extractNamedString(obj.client);

    const projectName =
      extractNamedString(obj.projectName) ||
      extractNamedString(obj.project);

    const activityName =
      extractNamedString(obj.activityName) ||
      extractNamedString(obj.activity) ||
      extractNamedString(obj.task) ||
      extractNamedString(obj.title);

    const description =
      typeof obj.description === 'string'
        ? obj.description.trim()
        : typeof obj.notes === 'string'
          ? obj.notes.trim()
          : typeof obj.comment === 'string'
            ? obj.comment.trim()
            : '';

    const currency =
      typeof obj.currency === 'string' && obj.currency.trim()
        ? obj.currency.trim().toUpperCase().slice(0, 8)
        : typeof obj.currencyCode === 'string' && obj.currencyCode.trim()
          ? obj.currencyCode.trim().toUpperCase().slice(0, 8)
          : fallbackCurrency;

    const rawDate =
      typeof obj.date === 'string'
        ? obj.date.trim()
        : typeof obj.startedAt === 'string'
          ? obj.startedAt.trim()
          : typeof obj.start === 'string'
            ? obj.start.trim()
            : '';
    const date = rawDate.slice(0, 10);

    const customerEmail =
      typeof obj.customerEmail === 'string' && obj.customerEmail.trim()
        ? obj.customerEmail.trim()
        : customerName
          ? emailByCustomer.get(customerName.toLowerCase())
          : undefined;

    entries.push({
      id,
      customerName,
      customerEmail,
      projectName,
      activityName,
      description,
      hours,
      hourlyRate,
      totalAmount,
      currency,
      date,
    });
  }

  return entries;
}

/**
 * Turns unbilled Kimai timesheet entries into a ready-to-review Draft Invoice
 * (plus an optional newly created Customer record if the Kimai client is new).
 */
export function buildDraftInvoiceFromKimaiEntries(
  entries: readonly KimaiUnbilledEntry[],
  workspace: InvoiceShelfWorkspace,
  todayIso: string = getTodayIso(),
): {
  readonly invoice: Invoice;
  readonly newCustomer: Customer | null;
  readonly totalHours: number;
  readonly customerName: string;
} {
  const firstNamedCustomer = entries.find((e) => e.customerName)?.customerName ?? '';
  const matchedCustomer = firstNamedCustomer
    ? workspace.customers.find(
        (c) =>
          c.name.toLowerCase() === firstNamedCustomer.toLowerCase() ||
          c.companyName.toLowerCase() === firstNamedCustomer.toLowerCase() ||
          c.name.toLowerCase().includes(firstNamedCustomer.toLowerCase()) ||
          firstNamedCustomer.toLowerCase().includes(c.name.toLowerCase()),
      )
    : workspace.customers[0];

  const primaryCurrency =
    entries.find((e) => e.currency)?.currency ||
    matchedCustomer?.currency ||
    workspace.company.defaultCurrency ||
    'USD';

  const nowIso = new Date().toISOString();
  let newCustomer: Customer | null = null;
  let customerId = matchedCustomer?.id ?? '';
  let customerName = matchedCustomer?.name ?? '';

  if (!matchedCustomer) {
    customerName = firstNamedCustomer || 'Kimai Client';
    const kimaiEmail = entries.find((e) => e.customerEmail)?.customerEmail ?? '';
    customerId = createId('cust');
    newCustomer = {
      id: customerId,
      name: customerName,
      companyName: customerName,
      contactName: '',
      email: kimaiEmail,
      phone: '',
      billingAddress: {
        street: '',
        city: '',
        state: '',
        postalCode: '',
        country: '',
      },
      currency: primaryCurrency,
      taxId: '',
      notes: 'Created automatically from Kimai unbilled timesheet import.',
      createdAt: nowIso,
    };
  }

  const fallbackRate = workspace.catalogItems[0]?.unitPrice ?? 125;
  const lineItems: LineItem[] = entries.map((entry) => {
    const labelParts = [entry.projectName, entry.activityName].filter(Boolean);
    const name = labelParts.length > 0 ? labelParts.join(' — ') : 'Billable Time';
    const descParts = [
      entry.description,
      entry.date ? `Logged ${entry.date}` : '',
    ].filter(Boolean);

    return {
      id: createId('li'),
      name,
      description: descParts.join(' · '),
      quantity: entry.hours,
      unit: 'hr',
      unitPrice: entry.hourlyRate > 0 ? entry.hourlyRate : fallbackRate,
      discountType: 'fixed',
      discount: 0,
      taxRate: workspace.company.defaultTaxRate,
    };
  });

  const totalHours = roundMoney(entries.reduce((sum, e) => sum + e.hours, 0));
  const nextNumber = nextSequenceNumber(
    workspace.invoices.map((i) => i.number),
    workspace.company.invoicePrefix || 'INV',
  );

  const invoice: Invoice = {
    id: createId('inv'),
    number: nextNumber,
    customerId,
    status: 'draft',
    issueDate: todayIso,
    dueDate: addDaysIso(todayIso, workspace.company.defaultPaymentTermsDays || 14),
    currency: primaryCurrency,
    referenceNumber: 'KIMAI-UNBILLED',
    items: lineItems,
    discountType: 'fixed',
    discount: 0,
    notes: `Imported ${entries.length} unbilled timesheet ${entries.length === 1 ? 'entry' : 'entries'} (${totalHours} hrs) from Kimai.`,
    terms: workspace.company.defaultTermsText,
    paidAmount: 0,
    sourceKimaiEntryIds: entries.map((e) => e.id),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    invoice,
    newCustomer,
    totalHours,
    customerName,
  };
}

/**
 * Fetches unbilled billable hours from Kimai over Nimi's local `integration.consume`
 * bridge (`io.github.nimiplatform.kimai.timesheets.v1` → `timesheets.list_unbilled`).
 *
 * Calls `requireNimiRuntime({ feature: 'Import from Kimai' })` with NO `action` field.
 */
export async function importUnbilledFromKimai(
  input: ImportKimaiInput = {},
): Promise<ImportKimaiOutcome> {
  const requireFn = input.requireRuntimeFn ?? requireNimiRuntime;
  const guard = await requireFn({
    feature: 'Import from Kimai',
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
    const candidates = targets.filter(
      (target) =>
        target.integrationId === KIMAI_TIMESHEETS_INTEGRATION_ID ||
        target.operations.some((op) => op.name === KIMAI_LIST_UNBILLED_OPERATION),
    );
    const liveTarget =
      candidates.find(
        (target) =>
          target.available &&
          target.permittedOperations.includes(KIMAI_LIST_UNBILLED_OPERATION),
      ) ??
      candidates.find((target) => target.available) ??
      candidates[0];

    if (!liveTarget || !liveTarget.available) {
      return {
        status: 'provider-unavailable',
        message: 'Open Kimai in Nimi to import unbilled timesheet hours.',
      };
    }

    if (!liveTarget.permittedOperations.includes(KIMAI_LIST_UNBILLED_OPERATION)) {
      return {
        status: 'permission-required',
        message:
          'Allow InvoiceShelf to use "Kimai · Billable Timesheets" under Nimi Home → Integrations.',
      };
    }

    const requestPayload = input.customerName?.trim()
      ? { customerName: input.customerName.trim() }
      : {};

    let call = await scope.client.integration.invoke({
      targetRef: liveTarget.targetRef,
      operation: KIMAI_LIST_UNBILLED_OPERATION,
      inputJson: JSON.stringify(requestPayload),
    });

    const deadline = Date.now() + 20_000;
    while (call.status === 'accepted' && Date.now() < deadline) {
      if (input.signal?.aborted || scope.signal.aborted) {
        return { status: 'failed', message: 'Request cancelled.' };
      }
      await sleep(250);
      call = await scope.client.integration.getCall({ callId: call.callId });
    }

    if (call.status !== 'completed') {
      return {
        status: 'failed',
        message: call.errorCode
          ? `Kimai returned an error (${call.errorCode}).`
          : `Kimai integration ended with status "${call.status}".`,
      };
    }

    const entries = parseKimaiUnbilledResponse(call.resultJson || '[]');
    if (entries.length === 0) {
      return {
        status: 'empty',
        message: 'No unbilled billable hours were found in Kimai.',
      };
    }

    return { status: 'completed', entries };
  } catch (error) {
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Records a paid invoice income entry directly into ezBookkeeping over Nimi's
 * local `integration.consume` bridge (`io.github.nimiplatform.ezbookkeeping.ledger.v1`).
 *
 * Calls `requireNimiRuntime({ feature: 'Record Payment in ezBookkeeping' })` with NO `action` field.
 */
export async function recordInvoicePaymentInEzBookkeeping(
  input: RecordInvoicePaymentToLedgerInput,
): Promise<RecordInvoicePaymentToLedgerOutcome> {
  const requireFn = input.requireRuntimeFn ?? requireNimiRuntime;
  const guard = await requireFn({
    feature: 'Record Payment in ezBookkeeping',
    signal: input.signal,
  });

  if (isNimiConnectionRequiredResult(guard) || !guard.ok) {
    return { status: 'connection-required' };
  }

  const { scope } = guard;
  if (input.signal?.aborted || scope.signal.aborted) {
    return { status: 'failed', message: 'Request cancelled.' };
  }

  const amount = roundMoney(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { status: 'failed', message: 'Payment amount must be greater than zero.' };
  }

  try {
    const targets = await scope.client.integration.listCatalog();
    const candidates = targets.filter(
      (target) =>
        target.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID ||
        target.operations.some((op) => op.name === EZBOOKKEEPING_RECORD_OPERATION),
    );
    const liveTarget =
      candidates.find(
        (target) =>
          target.available &&
          target.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION),
      ) ??
      candidates.find((target) => target.available) ??
      candidates[0];

    if (!liveTarget || !liveTarget.available) {
      return {
        status: 'provider-unavailable',
        message: 'Open ezBookkeeping in Nimi to record this invoice income.',
      };
    }

    if (!liveTarget.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION)) {
      return {
        status: 'permission-required',
        message:
          'Allow InvoiceShelf to use "ezBookkeeping · Personal Ledger" under Nimi Home → Integrations.',
      };
    }

    const suffix = input.paymentNumber ? ` (${input.paymentNumber})` : '';
    const comment = `Invoice ${input.invoice.number} — ${input.customerName}${suffix}`
      .trim()
      .slice(0, 256);

    const payload = {
      type: 'income' as const,
      amount,
      currency: input.invoice.currency.trim().toUpperCase() || 'USD',
      comment,
      date: input.date ?? getTodayIso(),
      sourceApp: 'InvoiceShelf',
    };

    let call = await scope.client.integration.invoke({
      targetRef: liveTarget.targetRef,
      operation: EZBOOKKEEPING_RECORD_OPERATION,
      inputJson: JSON.stringify(payload),
    });

    const deadline = Date.now() + 20_000;
    while (call.status === 'accepted' && Date.now() < deadline) {
      if (input.signal?.aborted || scope.signal.aborted) {
        return { status: 'failed', message: 'Request cancelled.' };
      }
      await sleep(250);
      call = await scope.client.integration.getCall({ callId: call.callId });
    }

    if (call.status !== 'completed') {
      return {
        status: 'failed',
        message: call.errorCode
          ? `ezBookkeeping rejected the entry (${call.errorCode}).`
          : `ezBookkeeping integration ended with status "${call.status}".`,
      };
    }

    const parsed = JSON.parse(call.resultJson || '{}') as RecordedLedgerEntry;
    return { status: 'completed', entry: parsed };
  } catch (error) {
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
