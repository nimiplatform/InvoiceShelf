import type {
  BillingAddress,
  Customer,
  DashboardMetrics,
  DiscountType,
  DocumentTotals,
  Estimate,
  EstimateStatus,
  Invoice,
  InvoiceShelfWorkspace,
  InvoiceStatus,
  LineItem,
  LineItemComputed,
  MonthlyChartPoint,
  Payment,
} from './types';

export const SUPPORTED_CURRENCIES = [
  { code: 'USD', symbol: '$', name: 'US Dollar', rateToUsd: 1 },
  { code: 'EUR', symbol: '€', name: 'Euro', rateToUsd: 1.08 },
  { code: 'GBP', symbol: '£', name: 'British Pound', rateToUsd: 1.27 },
  { code: 'CAD', symbol: 'CA$', name: 'Canadian Dollar', rateToUsd: 0.73 },
  { code: 'AUD', symbol: 'A$', name: 'Australian Dollar', rateToUsd: 0.65 },
  { code: 'CHF', symbol: 'CHF ', name: 'Swiss Franc', rateToUsd: 1.13 },
  { code: 'JPY', symbol: '¥', name: 'Japanese Yen', rateToUsd: 0.0065 },
] as const;

const CURRENCY_USD_RATES: Record<string, number> = Object.fromEntries(
  SUPPORTED_CURRENCIES.map((c) => [c.code, c.rateToUsd]),
);

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function getTodayIso(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function addDaysIso(isoDate: string, days: number): string {
  const base = isValidIsoDate(isoDate) ? isoDate : getTodayIso();
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Math.round(days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  if (!isValidIsoDate(fromIso) || !isValidIsoDate(toIso)) return 0;
  const [y1, m1, d1] = fromIso.split('-').map(Number);
  const [y2, m2, d2] = toIso.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86_400_000);
}

export function convertToCurrency(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
): number {
  const from = fromCurrency.trim().toUpperCase() || 'USD';
  const to = toCurrency.trim().toUpperCase() || 'USD';
  if (from === to) return roundMoney(amount);
  const fromRate = CURRENCY_USD_RATES[from] ?? 1;
  const toRate = CURRENCY_USD_RATES[to] ?? 1;
  return roundMoney((amount * fromRate) / toRate);
}

export function formatMoney(amount: number, currency = 'USD'): string {
  const code = currency.trim().toUpperCase() || 'USD';
  const safe = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: code === 'JPY' ? 0 : 2,
      maximumFractionDigits: code === 'JPY' ? 0 : 2,
    }).format(safe);
  } catch {
    return `${code} ${roundMoney(safe).toFixed(2)}`;
  }
}

export function formatAddressLines(address: BillingAddress): string[] {
  const cityStatePostal = [
    address.city,
    [address.state, address.postalCode].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join(', ');
  return [address.street, cityStatePostal, address.country].filter(
    (line) => line.trim().length > 0,
  );
}

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function nextSequenceNumber(
  existingNumbers: readonly string[],
  prefix: string,
  padLength = 6,
): string {
  const normalizedPrefix = prefix.trim() || 'DOC';
  const regex = new RegExp(`^${normalizedPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`, 'i');
  let highest = 0;
  for (const num of existingNumbers) {
    const match = regex.exec(num.trim());
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > highest) {
        highest = parsed;
      }
    }
  }
  return `${normalizedPrefix}-${String(highest + 1).padStart(padLength, '0')}`;
}

/**
 * Computes exact gross, discount, net, tax, and line total for a single line item.
 */
export function computeLineItem(item: LineItem): LineItemComputed {
  const qty = Math.max(0, Number.isFinite(item.quantity) ? item.quantity : 0);
  const price = Math.max(0, Number.isFinite(item.unitPrice) ? item.unitPrice : 0);
  const gross = roundMoney(qty * price);

  const rawDiscount = Math.max(0, Number.isFinite(item.discount) ? item.discount : 0);
  const discountAmount =
    item.discountType === 'percentage'
      ? roundMoney(gross * (clamp(rawDiscount, 0, 100) / 100))
      : Math.min(gross, roundMoney(rawDiscount));

  const netAmount = roundMoney(Math.max(0, gross - discountAmount));
  const taxRate = clamp(Number.isFinite(item.taxRate) ? item.taxRate : 0, 0, 100);
  const taxAmount = roundMoney(netAmount * (taxRate / 100));
  const total = roundMoney(netAmount + taxAmount);

  return {
    gross,
    discountAmount,
    netAmount,
    taxAmount,
    total,
  };
}

/**
 * Computes document-level subtotal, per-line discounts, document-level discount,
 * proportional tax total, and grand total.
 */
export function computeDocumentTotals(
  items: readonly LineItem[],
  discountType: DiscountType = 'fixed',
  discount = 0,
): DocumentTotals {
  const computedLines = items.map(computeLineItem);
  const subtotal = roundMoney(computedLines.reduce((sum, l) => sum + l.gross, 0));
  const itemDiscountTotal = roundMoney(
    computedLines.reduce((sum, l) => sum + l.discountAmount, 0),
  );
  const netAfterLineDiscounts = roundMoney(
    computedLines.reduce((sum, l) => sum + l.netAmount, 0),
  );

  const safeDocDiscount = Math.max(0, Number.isFinite(discount) ? discount : 0);
  const documentDiscountAmount =
    discountType === 'percentage'
      ? roundMoney(netAfterLineDiscounts * (clamp(safeDocDiscount, 0, 100) / 100))
      : Math.min(netAfterLineDiscounts, roundMoney(safeDocDiscount));

  const taxableAmount = roundMoney(
    Math.max(0, netAfterLineDiscounts - documentDiscountAmount),
  );

  let taxTotal = 0;
  if (documentDiscountAmount === 0 || netAfterLineDiscounts === 0) {
    taxTotal = roundMoney(computedLines.reduce((sum, l) => sum + l.taxAmount, 0));
  } else {
    const scale = taxableAmount / netAfterLineDiscounts;
    taxTotal = roundMoney(
      items.reduce((sum, item, idx) => {
        const lineNetScaled = computedLines[idx].netAmount * scale;
        const rate = clamp(Number.isFinite(item.taxRate) ? item.taxRate : 0, 0, 100);
        return sum + roundMoney(lineNetScaled * (rate / 100));
      }, 0),
    );
  }

  const totalDiscount = roundMoney(itemDiscountTotal + documentDiscountAmount);
  const grandTotal = roundMoney(taxableAmount + taxTotal);

  return {
    subtotal,
    itemDiscountTotal,
    documentDiscountAmount,
    totalDiscount,
    taxableAmount,
    taxTotal,
    grandTotal,
  };
}

export function getInvoiceTotals(invoice: Pick<Invoice, 'items' | 'discountType' | 'discount'>): DocumentTotals {
  return computeDocumentTotals(invoice.items, invoice.discountType, invoice.discount);
}

export function getInvoiceBalanceDue(invoice: Invoice): number {
  const { grandTotal } = getInvoiceTotals(invoice);
  return Math.max(0, roundMoney(grandTotal - Math.max(0, invoice.paidAmount)));
}

export function getEffectiveInvoiceStatus(
  invoice: Invoice,
  todayIso: string = getTodayIso(),
): InvoiceStatus {
  if (invoice.status === 'draft') return 'draft';
  const totals = getInvoiceTotals(invoice);
  const balanceDue = getInvoiceBalanceDue(invoice);
  if (invoice.status === 'paid' || (totals.grandTotal > 0 && balanceDue <= 0.005)) {
    return 'paid';
  }
  if (isValidIsoDate(invoice.dueDate) && invoice.dueDate < todayIso && balanceDue > 0) {
    return 'overdue';
  }
  return invoice.status;
}

export function getEffectiveEstimateStatus(
  estimate: Estimate,
  todayIso: string = getTodayIso(),
): EstimateStatus {
  if (
    estimate.status === 'accepted' ||
    estimate.status === 'rejected' ||
    estimate.status === 'draft'
  ) {
    return estimate.status;
  }
  if (isValidIsoDate(estimate.expiryDate) && estimate.expiryDate < todayIso) {
    return 'expired';
  }
  return estimate.status;
}

/**
 * Converts an Estimate into a clean Draft Invoice in 1 click, preserving
 * customer, currency, itemized line items, discounts, tax rates, notes & terms.
 */
export function convertEstimateToInvoice(
  estimate: Estimate,
  nextInvoiceNumber: string,
  todayIso: string = getTodayIso(),
  defaultDueDays = 30,
): Invoice {
  const nowIso = new Date().toISOString();
  const clonedItems: LineItem[] = estimate.items.map((item) => ({
    ...item,
    id: createId('li'),
  }));

  return {
    id: createId('inv'),
    number: nextInvoiceNumber,
    customerId: estimate.customerId,
    status: 'draft',
    issueDate: todayIso,
    dueDate: addDaysIso(todayIso, defaultDueDays),
    currency: estimate.currency,
    referenceNumber: estimate.referenceNumber || estimate.number,
    items: clonedItems,
    discountType: estimate.discountType,
    discount: estimate.discount,
    notes: estimate.notes,
    terms: estimate.terms,
    paidAmount: 0,
    sourceEstimateId: estimate.id,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Computes dashboard KPI metrics and a 12-month Invoiced vs Collected series.
 */
export function computeDashboardMetrics(
  workspace: InvoiceShelfWorkspace,
  todayIso: string = getTodayIso(),
): DashboardMetrics {
  const baseCurrency = workspace.company.defaultCurrency || 'USD';
  const currentYear = todayIso.slice(0, 4);

  let amountDue = 0;
  let unpaidInvoicesCount = 0;
  let overdueTotal = 0;
  let overdueCount = 0;
  let draftCount = 0;

  for (const inv of workspace.invoices) {
    const status = getEffectiveInvoiceStatus(inv, todayIso);
    if (status === 'draft') {
      draftCount += 1;
      continue;
    }
    const dueNative = getInvoiceBalanceDue(inv);
    if (status !== 'paid' && dueNative > 0) {
      const dueBase = convertToCurrency(dueNative, inv.currency, baseCurrency);
      amountDue = roundMoney(amountDue + dueBase);
      unpaidInvoicesCount += 1;
      if (status === 'overdue') {
        overdueTotal = roundMoney(overdueTotal + dueBase);
        overdueCount += 1;
      }
    }
  }

  let paidThisYear = 0;
  for (const pay of workspace.payments) {
    if (pay.date.startsWith(currentYear)) {
      paidThisYear = roundMoney(
        paidThisYear + convertToCurrency(pay.amount, pay.currency, baseCurrency),
      );
    }
  }

  let openEstimatesCount = 0;
  let acceptedEstimatesCount = 0;
  for (const est of workspace.estimates) {
    const status = getEffectiveEstimateStatus(est, todayIso);
    if (status === 'accepted') {
      acceptedEstimatesCount += 1;
    } else if (status === 'draft' || status === 'sent' || status === 'viewed') {
      openEstimatesCount += 1;
    }
  }

  // Build 12-month series ending in todayIso's month
  const [todayYear, todayMonth] = todayIso.split('-').map(Number);
  const monthKeys: string[] = [];
  const monthLabels: string[] = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const dt = new Date(Date.UTC(todayYear, todayMonth - 1 - offset, 1));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    monthKeys.push(`${y}-${String(m + 1).padStart(2, '0')}`);
    monthLabels.push(MONTH_SHORT[m]);
  }

  const invoicedByMonth = new Map<string, number>();
  const collectedByMonth = new Map<string, number>();

  for (const inv of workspace.invoices) {
    if (inv.status === 'draft') continue;
    const key = inv.issueDate.slice(0, 7);
    const totalBase = convertToCurrency(
      getInvoiceTotals(inv).grandTotal,
      inv.currency,
      baseCurrency,
    );
    invoicedByMonth.set(key, roundMoney((invoicedByMonth.get(key) ?? 0) + totalBase));
  }

  for (const pay of workspace.payments) {
    const key = pay.date.slice(0, 7);
    const amountBase = convertToCurrency(pay.amount, pay.currency, baseCurrency);
    collectedByMonth.set(
      key,
      roundMoney((collectedByMonth.get(key) ?? 0) + amountBase),
    );
  }

  const monthlySeries: MonthlyChartPoint[] = monthKeys.map((monthKey, idx) => ({
    monthKey,
    label: monthLabels[idx],
    invoiced: invoicedByMonth.get(monthKey) ?? 0,
    collected: collectedByMonth.get(monthKey) ?? 0,
  }));

  return {
    baseCurrency,
    amountDue,
    unpaidInvoicesCount,
    overdueTotal,
    overdueCount,
    paidThisYear,
    draftCount,
    totalInvoicesCount: workspace.invoices.length,
    openEstimatesCount,
    acceptedEstimatesCount,
    monthlySeries,
  };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportInvoicesCsv(
  invoices: readonly Invoice[],
  customers: readonly Customer[],
  todayIso: string = getTodayIso(),
): string {
  const customerMap = new Map(customers.map((c) => [c.id, c.name]));
  const headers = [
    'Invoice Number',
    'Customer',
    'Status',
    'Issue Date',
    'Due Date',
    'Currency',
    'Subtotal',
    'Discount',
    'Tax',
    'Grand Total',
    'Paid Amount',
    'Balance Due',
    'Reference',
  ];
  const rows = invoices.map((inv) => {
    const totals = getInvoiceTotals(inv);
    const balance = getInvoiceBalanceDue(inv);
    const status = getEffectiveInvoiceStatus(inv, todayIso);
    return [
      inv.number,
      customerMap.get(inv.customerId) ?? 'Unknown',
      status,
      inv.issueDate,
      inv.dueDate,
      inv.currency,
      totals.subtotal.toFixed(2),
      totals.totalDiscount.toFixed(2),
      totals.taxTotal.toFixed(2),
      totals.grandTotal.toFixed(2),
      inv.paidAmount.toFixed(2),
      balance.toFixed(2),
      inv.referenceNumber,
    ]
      .map(escapeCsvCell)
      .join(',');
  });
  return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
}

export function exportPaymentsCsv(
  payments: readonly Payment[],
  customers: readonly Customer[],
  invoices: readonly Invoice[],
): string {
  const customerMap = new Map(customers.map((c) => [c.id, c.name]));
  const invoiceMap = new Map(invoices.map((i) => [i.id, i.number]));
  const headers = [
    'Payment Number',
    'Date',
    'Customer',
    'Invoice Number',
    'Amount',
    'Currency',
    'Method',
    'Reference',
    'Notes',
  ];
  const rows = payments.map((pay) =>
    [
      pay.number,
      pay.date,
      customerMap.get(pay.customerId) ?? 'Unknown',
      invoiceMap.get(pay.invoiceId) ?? '',
      pay.amount.toFixed(2),
      pay.currency,
      pay.method,
      pay.reference,
      pay.notes,
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
}
