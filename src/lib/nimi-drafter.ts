import type { NimiLocalAppTextMessage } from '@nimiplatform/sdk/app';
import {
  addDaysIso,
  clamp,
  computeDocumentTotals,
  createId,
  daysBetweenIso,
  formatMoney,
  getInvoiceBalanceDue,
  getTodayIso,
  isValidIsoDate,
  roundMoney,
} from './calculations';
import type {
  Customer,
  DiscountType,
  DocumentTotals,
  Invoice,
  InvoiceShelfWorkspace,
  LineItem,
} from './types';

export type DraftDocKind = 'invoice' | 'estimate';
export type ReminderTone = 'friendly' | 'firm' | 'final';

export interface ParsedBillingDraft {
  readonly docKind: DraftDocKind;
  readonly customerId: string;
  readonly suggestedCustomerName: string;
  readonly currency: string;
  readonly issueDate: string;
  readonly dueDate: string;
  readonly referenceNumber: string;
  readonly items: readonly LineItem[];
  readonly discountType: DiscountType;
  readonly discount: number;
  readonly notes: string;
  readonly terms: string;
  readonly totals: DocumentTotals;
}

export interface ParsedReminderEmail {
  readonly subject: string;
  readonly body: string;
}

export function extractJsonBlock(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const candidates: string[] = [];
  const fencedRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fencedRegex.exec(trimmed)) !== null) {
    if (match[1]?.trim()) {
      candidates.push(match[1].trim());
    }
  }
  candidates.push(trimmed);

  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    candidates.push(trimmed.slice(firstObj, lastObj + 1));
  }
  const firstArr = trimmed.indexOf('[');
  const lastArr = trimmed.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    candidates.push(trimmed.slice(firstArr, lastArr + 1));
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function matchCustomer(
  customers: readonly Customer[],
  query: unknown,
  fallbackId: string,
): { readonly customerId: string; readonly matched: boolean } {
  if (typeof query === 'string' && query.trim()) {
    const q = query.trim().toLowerCase();
    const exact = customers.find(
      (c) =>
        c.name.toLowerCase() === q ||
        c.companyName.toLowerCase() === q ||
        c.contactName.toLowerCase() === q,
    );
    if (exact) return { customerId: exact.id, matched: true };
    const partial = customers.find(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        q.includes(c.name.toLowerCase()) ||
        c.companyName.toLowerCase().includes(q),
    );
    if (partial) return { customerId: partial.id, matched: true };
  }
  return {
    customerId: fallbackId || customers[0]?.id || '',
    matched: false,
  };
}

/**
 * Builds grounded prompts to turn natural-language project scopes or work notes
 * into an itemized Invoice or Estimate draft.
 */
export function buildScopeToInvoiceMessages(
  workspace: InvoiceShelfWorkspace,
  scopeNotes: string,
  docKind: DraftDocKind,
  selectedCustomerId = '',
  todayIso: string = getTodayIso(),
): readonly NimiLocalAppTextMessage[] {
  const selectedCustomer = workspace.customers.find((c) => c.id === selectedCustomerId);
  const customerList = workspace.customers
    .map((c) => `${c.name} (${c.currency})`)
    .join(', ');
  const catalogList = workspace.catalogItems
    .map(
      (item) =>
        `- ${item.name}: ${formatMoney(item.unitPrice, workspace.company.defaultCurrency)}/${item.unit} (tax ${item.taxRate}%) — ${item.description}`,
    )
    .join('\n');

  const systemPrompt = [
    `You are the InvoiceShelf AI Billing Drafter for ${workspace.company.name}.`,
    `Convert the freelancer's natural-language project scope or work notes into a crisp, client-ready itemized ${docKind}.`,
    `Today is ${todayIso}. Default currency is ${selectedCustomer?.currency ?? workspace.company.defaultCurrency}. Default payment terms: Net ${workspace.company.defaultPaymentTermsDays} days.`,
    `Known clients: ${customerList || 'None yet'}`,
    selectedCustomer
      ? `Selected client: ${selectedCustomer.name} (${selectedCustomer.currency})`
      : 'If a client is named in the notes, match a known client when possible or include their exact name.',
    'Service catalog reference rates (use these rates when notes omit explicit rates):',
    catalogList || '- General Consulting: $125/hr',
    'Output a brief 1-sentence summary followed by a ```json``` fenced block containing a JSON object with keys:',
    '  - "customerName": string (matched client name or new client name)',
    '  - "currency": string (3-letter ISO currency code, e.g. USD, EUR, GBP)',
    '  - "issueDate": string ("YYYY-MM-DD", default today)',
    `  - "dueDate": string ("YYYY-MM-DD", ${docKind === 'estimate' ? 'expiry date, e.g. +30 days' : `due date, e.g. +${workspace.company.defaultPaymentTermsDays} days`})`,
    '  - "referenceNumber": string (optional PO or project code, or empty string)',
    '  - "discountType": "fixed" | "percentage"',
    '  - "discount": number (document-level discount, 0 if none)',
    '  - "items": Array<{ name: string, description: string, quantity: number, unit: string, unitPrice: number, discountType?: "fixed"|"percentage", discount?: number, taxRate?: number }>',
    '  - "notes": string (brief thank-you or scope summary for the client)',
    '  - "terms": string (clear payment or estimate validity terms)',
  ].join('\n');

  return [
    { role: 'system', text: systemPrompt },
    { role: 'user', text: scopeNotes.trim() },
  ];
}

/**
 * Parses and validates an AI Scope-to-Invoice / Estimate response into a
 * ready-to-save structured billing draft with computed totals.
 */
export function parseInvoiceDraftFromAi(
  rawText: string,
  workspace: InvoiceShelfWorkspace,
  docKind: DraftDocKind = 'invoice',
  selectedCustomerId = '',
  todayIso: string = getTodayIso(),
): ParsedBillingDraft | null {
  const parsed = extractJsonBlock(rawText);
  if (!parsed || typeof parsed !== 'object') return null;

  const obj = Array.isArray(parsed)
    ? ({ items: parsed } as Record<string, unknown>)
    : (parsed as Record<string, unknown>);

  const rawItems = Array.isArray(obj.items)
    ? obj.items
    : Array.isArray(obj.lineItems)
      ? obj.lineItems
      : Array.isArray(obj.lines)
        ? obj.lines
        : [];

  const items: LineItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const line = raw as Record<string, unknown>;
    const name =
      typeof line.name === 'string' && line.name.trim()
        ? line.name.trim()
        : typeof line.title === 'string' && line.title.trim()
          ? line.title.trim()
          : '';
    if (!name) continue;

    const description =
      typeof line.description === 'string' ? line.description.trim() : '';
    const quantity = Number(line.quantity ?? line.qty ?? line.hours ?? 1);
    const unitPrice = Number(line.unitPrice ?? line.price ?? line.rate ?? 0);
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    if (!Number.isFinite(unitPrice) || unitPrice < 0) continue;

    const unit =
      typeof line.unit === 'string' && line.unit.trim()
        ? line.unit.trim().slice(0, 24)
        : 'hr';

    const rawLineDiscountType =
      typeof line.discountType === 'string'
        ? line.discountType.toLowerCase().trim()
        : 'fixed';
    const discountType: DiscountType =
      rawLineDiscountType === 'percentage' || rawLineDiscountType === 'percent'
        ? 'percentage'
        : 'fixed';

    const rawLineDiscount = Number(line.discount ?? 0);
    const discount = Number.isFinite(rawLineDiscount)
      ? Math.max(0, roundMoney(rawLineDiscount))
      : 0;

    const rawTaxRate = Number(
      line.taxRate ?? line.tax ?? workspace.company.defaultTaxRate,
    );
    const taxRate = Number.isFinite(rawTaxRate) ? clamp(rawTaxRate, 0, 100) : 0;

    items.push({
      id: createId('li'),
      name,
      description,
      quantity: roundMoney(quantity),
      unit,
      unitPrice: roundMoney(unitPrice),
      discountType,
      discount,
      taxRate,
    });
  }

  if (items.length === 0) return null;

  const rawCustomerName =
    typeof obj.customerName === 'string'
      ? obj.customerName.trim()
      : typeof obj.customer === 'string'
        ? obj.customer.trim()
        : typeof obj.client === 'string'
          ? obj.client.trim()
          : '';

  const fallbackCustomerId = selectedCustomerId || workspace.customers[0]?.id || '';
  const match = selectedCustomerId
    ? { customerId: selectedCustomerId, matched: true }
    : matchCustomer(workspace.customers, rawCustomerName, fallbackCustomerId);

  const matchedCustomer = workspace.customers.find((c) => c.id === match.customerId);
  const rawCurrency =
    typeof obj.currency === 'string' && obj.currency.trim()
      ? obj.currency.trim().toUpperCase().slice(0, 8)
      : matchedCustomer?.currency ?? workspace.company.defaultCurrency ?? 'USD';

  const rawIssueDate = typeof obj.issueDate === 'string' ? obj.issueDate.trim() : '';
  const issueDate = isValidIsoDate(rawIssueDate) ? rawIssueDate : todayIso;

  const defaultOffset =
    docKind === 'estimate' ? 30 : workspace.company.defaultPaymentTermsDays || 14;
  const rawDueDate =
    typeof obj.dueDate === 'string'
      ? obj.dueDate.trim()
      : typeof obj.expiryDate === 'string'
        ? obj.expiryDate.trim()
        : '';
  const dueDate = isValidIsoDate(rawDueDate)
    ? rawDueDate
    : addDaysIso(issueDate, defaultOffset);

  const rawDocDiscountType =
    typeof obj.discountType === 'string'
      ? obj.discountType.toLowerCase().trim()
      : 'fixed';
  const discountType: DiscountType =
    rawDocDiscountType === 'percentage' || rawDocDiscountType === 'percent'
      ? 'percentage'
      : 'fixed';
  const rawDocDiscount = Number(obj.discount ?? 0);
  const discount = Number.isFinite(rawDocDiscount)
    ? Math.max(0, roundMoney(rawDocDiscount))
    : 0;

  const referenceNumber =
    typeof obj.referenceNumber === 'string' ? obj.referenceNumber.trim() : '';
  const notes = typeof obj.notes === 'string' ? obj.notes.trim() : '';
  const terms =
    typeof obj.terms === 'string' && obj.terms.trim()
      ? obj.terms.trim()
      : workspace.company.defaultTermsText;

  const totals = computeDocumentTotals(items, discountType, discount);

  return {
    docKind,
    customerId: match.customerId,
    suggestedCustomerName:
      rawCustomerName || matchedCustomer?.name || 'New Client',
    currency: rawCurrency,
    issueDate,
    dueDate,
    referenceNumber,
    items,
    discountType,
    discount,
    notes,
    terms,
    totals,
  };
}

/**
 * Builds grounded prompts to draft a polite overdue payment reminder email.
 */
export function buildOverdueReminderMessages(
  workspace: InvoiceShelfWorkspace,
  invoice: Invoice,
  customer: Customer | undefined,
  tone: ReminderTone,
  todayIso: string = getTodayIso(),
): readonly NimiLocalAppTextMessage[] {
  const balanceDue = getInvoiceBalanceDue(invoice);
  const overdueDays = Math.max(0, daysBetweenIso(invoice.dueDate, todayIso));
  const itemSummary = invoice.items
    .map((li) => `- ${li.name} (${li.quantity} ${li.unit})`)
    .join('\n');

  const toneInstruction =
    tone === 'friendly'
      ? 'Warm, collaborative, and courteous — assume it simply slipped through accounts payable.'
      : tone === 'firm'
        ? 'Polite yet direct and professional — ask for a concrete payment date this week.'
        : 'Calm, formal final notice — clearly state the overdue period and request prompt settlement to avoid pausing ongoing work.';

  const systemPrompt = [
    `You are drafting a client payment reminder email on behalf of ${workspace.company.name} (${workspace.company.email}).`,
    `Tone: ${toneInstruction}`,
    'Keep the email concise, respectful, and accurate to the exact invoice figures.',
    'Return a ```json``` fenced block with keys:',
    '  - "subject": string (concise email subject line including invoice number)',
    '  - "body": string (ready-to-send email body with greeting, key invoice details, payment instructions, and sign-off)',
  ].join('\n');

  const userPrompt = [
    `Client: ${customer?.name ?? 'Client'} (Contact: ${customer?.contactName || customer?.name || 'Accounts Payable'}, Email: ${customer?.email || 'N/A'})`,
    `Invoice Number: ${invoice.number}`,
    `Reference: ${invoice.referenceNumber || 'None'}`,
    `Issue Date: ${invoice.issueDate}`,
    `Due Date: ${invoice.dueDate} (${overdueDays > 0 ? `${overdueDays} days overdue` : 'upcoming/due now'})`,
    `Balance Due: ${formatMoney(balanceDue, invoice.currency)}`,
    `Payment Terms: ${invoice.terms || workspace.company.defaultTermsText}`,
    'Work Covered:',
    itemSummary,
  ].join('\n');

  return [
    { role: 'system', text: systemPrompt },
    { role: 'user', text: userPrompt },
  ];
}

/**
 * Extracts a reminder email subject + body from JSON or plain text model output.
 */
export function parseOverdueReminderFromAi(
  rawText: string,
  invoice: Invoice,
  customer?: Customer,
): ParsedReminderEmail | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const parsed = extractJsonBlock(trimmed);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    const subject = typeof obj.subject === 'string' ? obj.subject.trim() : '';
    const body = typeof obj.body === 'string' ? obj.body.trim() : '';
    if (subject && body) {
      return { subject, body };
    }
  }

  const subjectMatch = /^Subject:\s*(.+)$/im.exec(trimmed);
  if (subjectMatch) {
    const subject = subjectMatch[1].trim();
    const body = trimmed.replace(subjectMatch[0], '').trim();
    if (body) return { subject, body };
  }

  return {
    subject: `Payment Reminder: Invoice ${invoice.number}${customer ? ` — ${customer.name}` : ''}`,
    body: trimmed,
  };
}
