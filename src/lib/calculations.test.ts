import { describe, expect, it } from 'vitest';
import {
  computeDashboardMetrics,
  computeDocumentTotals,
  computeLineItem,
  convertEstimateToInvoice,
  exportInvoicesCsv,
  getEffectiveInvoiceStatus,
  getInvoiceBalanceDue,
  nextSequenceNumber,
} from '@/lib/calculations';
import { createStarterWorkspace } from '@/lib/starter-data';
import type { Estimate, Invoice, LineItem } from '@/lib/types';

describe('InvoiceShelf line-item, tax, discount, and document totals math', () => {
  it('calculates fixed and percentage line-item discounts and tax accurately', () => {
    const fixedDiscountItem: LineItem = {
      id: 'l1',
      name: 'Engineering Sprint',
      description: 'API design',
      quantity: 10,
      unit: 'hr',
      unitPrice: 150,
      discountType: 'fixed',
      discount: 100,
      taxRate: 10,
    };
    const r1 = computeLineItem(fixedDiscountItem);
    expect(r1.gross).toBe(1500);
    expect(r1.discountAmount).toBe(100);
    expect(r1.netAmount).toBe(1400);
    expect(r1.taxAmount).toBe(140);
    expect(r1.total).toBe(1540);

    const pctDiscountItem: LineItem = {
      id: 'l2',
      name: 'Design System',
      description: 'Tokens',
      quantity: 8,
      unit: 'hr',
      unitPrice: 125,
      discountType: 'percentage',
      discount: 15,
      taxRate: 8.25,
    };
    const r2 = computeLineItem(pctDiscountItem);
    expect(r2.gross).toBe(1000);
    expect(r2.discountAmount).toBe(150);
    expect(r2.netAmount).toBe(850);
    expect(r2.taxAmount).toBe(70.13);
    expect(r2.total).toBe(920.13);
  });

  it('clamps excessive fixed or percentage discounts cleanly without negative totals', () => {
    const overDiscounted = computeLineItem({
      id: 'l3',
      name: 'Audit',
      description: '',
      quantity: 1,
      unit: 'project',
      unitPrice: 200,
      discountType: 'fixed',
      discount: 999,
      taxRate: 20,
    });
    expect(overDiscounted.discountAmount).toBe(200);
    expect(overDiscounted.netAmount).toBe(0);
    expect(overDiscounted.taxAmount).toBe(0);
    expect(overDiscounted.total).toBe(0);

    const overPct = computeLineItem({
      id: 'l4',
      name: 'Audit',
      description: '',
      quantity: 2,
      unit: 'hr',
      unitPrice: 100,
      discountType: 'percentage',
      discount: 150,
      taxRate: 10,
    });
    expect(overPct.discountAmount).toBe(200);
    expect(overPct.total).toBe(0);
  });

  it('combines per-line discounts with document-level discount and scales tax proportionally', () => {
    const items: LineItem[] = [
      {
        id: 'a',
        name: 'Taxable Work',
        description: '',
        quantity: 10,
        unit: 'hr',
        unitPrice: 100,
        discountType: 'fixed',
        discount: 0,
        taxRate: 10,
      },
      {
        id: 'b',
        name: 'Zero-Rated Advisory',
        description: '',
        quantity: 10,
        unit: 'hr',
        unitPrice: 100,
        discountType: 'fixed',
        discount: 0,
        taxRate: 0,
      },
    ];

    // Subtotal = 2000; 10% document discount = 200; taxable subtotal = 1800
    // Line A scaled net = 900 * 10% tax = 90; Line B tax = 0 -> Grand Total = 1890
    const totals = computeDocumentTotals(items, 'percentage', 10);
    expect(totals.subtotal).toBe(2000);
    expect(totals.documentDiscountAmount).toBe(200);
    expect(totals.totalDiscount).toBe(200);
    expect(totals.taxableAmount).toBe(1800);
    expect(totals.taxTotal).toBe(90);
    expect(totals.grandTotal).toBe(1890);
  });

  it('determines effective invoice status and balance due across overdue, partial, and paid invoices', () => {
    const baseInvoice: Invoice = {
      id: 'inv-1',
      number: 'INV-000010',
      customerId: 'c1',
      status: 'sent',
      issueDate: '2026-10-01',
      dueDate: '2026-10-15',
      currency: 'USD',
      referenceNumber: '',
      items: [
        {
          id: 'i1',
          name: 'Build',
          description: '',
          quantity: 10,
          unit: 'hr',
          unitPrice: 100,
          discountType: 'fixed',
          discount: 0,
          taxRate: 0,
        },
      ],
      discountType: 'fixed',
      discount: 0,
      notes: '',
      terms: '',
      paidAmount: 400,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
    };

    expect(getInvoiceBalanceDue(baseInvoice)).toBe(600);
    expect(getEffectiveInvoiceStatus(baseInvoice, '2026-10-10')).toBe('sent');
    expect(getEffectiveInvoiceStatus(baseInvoice, '2026-10-20')).toBe('overdue');
    expect(
      getEffectiveInvoiceStatus({ ...baseInvoice, paidAmount: 1000 }, '2026-10-20'),
    ).toBe('paid');
    expect(
      getEffectiveInvoiceStatus({ ...baseInvoice, status: 'draft' }, '2026-10-20'),
    ).toBe('draft');
  });

  it('converts an Estimate into a Draft Invoice preserving items, currency, discount, and link', () => {
    const estimate: Estimate = {
      id: 'est-99',
      number: 'EST-000099',
      customerId: 'cust-atelier-nord',
      status: 'accepted',
      issueDate: '2026-11-01',
      expiryDate: '2026-12-01',
      currency: 'EUR',
      referenceNumber: 'RFP-77',
      items: [
        {
          id: 'orig-li-1',
          name: 'UX Sprint',
          description: 'Portal screens',
          quantity: 16,
          unit: 'hr',
          unitPrice: 125,
          discountType: 'percentage',
          discount: 5,
          taxRate: 0,
        },
      ],
      discountType: 'fixed',
      discount: 50,
      notes: 'Approved scope',
      terms: 'Net 14 SEPA',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-02T00:00:00.000Z',
    };

    const invoice = convertEstimateToInvoice(estimate, 'INV-000108', '2026-11-10', 14);
    expect(invoice.number).toBe('INV-000108');
    expect(invoice.status).toBe('draft');
    expect(invoice.customerId).toBe('cust-atelier-nord');
    expect(invoice.currency).toBe('EUR');
    expect(invoice.issueDate).toBe('2026-11-10');
    expect(invoice.dueDate).toBe('2026-11-24');
    expect(invoice.paidAmount).toBe(0);
    expect(invoice.sourceEstimateId).toBe('est-99');
    expect(invoice.discount).toBe(50);
    expect(invoice.items).toHaveLength(1);
    expect(invoice.items[0].name).toBe('UX Sprint');
    expect(invoice.items[0].id).not.toBe('orig-li-1');
  });

  it('computes dashboard KPIs, 12-month series, sequential numbering, and CSV exports', () => {
    const ws = createStarterWorkspace('2026-12-18');
    const metrics = computeDashboardMetrics(ws, '2026-12-18');

    expect(metrics.baseCurrency).toBe('USD');
    expect(metrics.amountDue).toBeGreaterThan(0);
    expect(metrics.overdueTotal).toBeGreaterThan(0);
    expect(metrics.overdueCount).toBe(1);
    expect(metrics.paidThisYear).toBeGreaterThan(0);
    expect(metrics.draftCount).toBe(1);
    expect(metrics.monthlySeries).toHaveLength(12);
    expect(metrics.monthlySeries[11].monthKey).toBe('2026-12');

    expect(
      nextSequenceNumber(['INV-000101', 'INV-000107', 'INV-000104'], 'INV'),
    ).toBe('INV-000108');

    const csv = exportInvoicesCsv(ws.invoices, ws.customers, '2026-12-18');
    expect(csv.split('\n')[0]).toContain('Invoice Number,Customer,Status');
    expect(csv).toContain('INV-000104');
  });
});
