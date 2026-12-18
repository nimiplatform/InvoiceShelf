import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  BookCheck,
  CheckCircle2,
  Clock,
  DollarSign,
  Download,
  Eye,
  FileEdit,
  FilePlus2,
  Loader2,
  Mail,
  Sparkles,
  Wallet,
} from 'lucide-react';
import {
  computeDashboardMetrics,
  formatMoney,
  getEffectiveEstimateStatus,
  getEffectiveInvoiceStatus,
  getInvoiceBalanceDue,
  getInvoiceTotals,
} from '@/lib/calculations';
import type {
  Estimate,
  Invoice,
  InvoiceShelfWorkspace,
  NavSection,
} from '@/lib/types';
import { StatusBadge } from './StatusBadge';

interface DashboardViewProps {
  readonly workspace: InvoiceShelfWorkspace;
  readonly todayIso: string;
  readonly kimaiBusy: boolean;
  readonly ezBusyInvoiceId: string | null;
  readonly onNavigate: (nav: NavSection) => void;
  readonly onNewInvoice: () => void;
  readonly onNewEstimate: () => void;
  readonly onImportKimai: () => void;
  readonly onOpenAiDrafter: (invoiceForReminder?: Invoice) => void;
  readonly onPreviewInvoice: (invoice: Invoice) => void;
  readonly onPreviewEstimate: (estimate: Estimate) => void;
  readonly onRecordPayment: (invoice: Invoice) => void;
  readonly onSendToEzBookkeeping: (invoice: Invoice) => void;
  readonly onConvertEstimate: (estimate: Estimate) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  workspace,
  todayIso,
  kimaiBusy,
  ezBusyInvoiceId,
  onNavigate,
  onNewInvoice,
  onNewEstimate,
  onImportKimai,
  onOpenAiDrafter,
  onPreviewInvoice,
  onPreviewEstimate,
  onRecordPayment,
  onSendToEzBookkeeping,
  onConvertEstimate,
}) => {
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);

  const metrics = useMemo(
    () => computeDashboardMetrics(workspace, todayIso),
    [workspace, todayIso],
  );

  const customerMap = useMemo(
    () => new Map(workspace.customers.map((c) => [c.id, c])),
    [workspace.customers],
  );

  const recentInvoices = useMemo(
    () =>
      [...workspace.invoices]
        .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.number.localeCompare(a.number))
        .slice(0, 6),
    [workspace.invoices],
  );

  const recentEstimates = useMemo(
    () =>
      [...workspace.estimates]
        .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.number.localeCompare(a.number))
        .slice(0, 5),
    [workspace.estimates],
  );

  const maxChartValue = useMemo(() => {
    const peak = Math.max(
      1000,
      ...metrics.monthlySeries.map((pt) => Math.max(pt.invoiced, pt.collected)),
    );
    return Math.ceil(peak / 1000) * 1000;
  }, [metrics.monthlySeries]);

  const totalInvoiced12m = useMemo(
    () => metrics.monthlySeries.reduce((sum, pt) => sum + pt.invoiced, 0),
    [metrics.monthlySeries],
  );
  const totalCollected12m = useMemo(
    () => metrics.monthlySeries.reduce((sum, pt) => sum + pt.collected, 0),
    [metrics.monthlySeries],
  );

  const activeHoverPoint =
    metrics.monthlySeries.find((pt) => pt.monthKey === hoveredMonth) ?? null;

  return (
    <div className="space-y-6" data-testid="invoiceshelf-dashboard-view">
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1
            className="text-2xl font-extrabold tracking-tight"
            style={{ color: 'var(--color-heading)' }}
          >
            Dashboard
          </h1>
          <p className="mt-0.5 text-sm" style={{ color: 'var(--color-muted)' }}>
            Receivables overview, monthly cashflow, and active estimates for{' '}
            <span className="font-semibold" style={{ color: 'var(--color-heading)' }}>
              {workspace.company.name}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="invoiceshelf-import-kimai-btn"
            onClick={onImportKimai}
            disabled={kimaiBusy}
            className="is-btn-secondary inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold"
          >
            {kimaiBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" style={{ color: 'var(--color-primary-600)' }} />
            )}
            <span>Import Unbilled from Kimai</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenAiDrafter()}
            className="is-btn-secondary inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold"
          >
            <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--color-primary-600)' }} />
            <span>AI Scope → Invoice</span>
          </button>

          <button
            type="button"
            data-testid="invoiceshelf-dashboard-new-invoice-btn"
            onClick={onNewInvoice}
            className="is-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold shadow-sm"
          >
            <FilePlus2 className="h-4 w-4" />
            <span>New Invoice</span>
          </button>
        </div>
      </div>

      {/* KPI Row: Amount Due (Hero), Overdue Total, Paid This Year, Draft Invoices */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div
          data-testid="invoiceshelf-kpi-amount-due"
          className="rounded-2xl p-5 text-white shadow-sm"
          style={{
            background:
              'linear-gradient(135deg, var(--color-hero-from) 0%, var(--color-hero-to) 100%)',
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold tracking-wide text-indigo-100 uppercase">
              Amount Due
            </span>
            <span className="rounded-lg bg-white/15 p-1.5">
              <DollarSign className="h-4 w-4 text-white" />
            </span>
          </div>
          <div className="tabular-nums mt-3 text-3xl font-extrabold tracking-tight">
            {formatMoney(metrics.amountDue, metrics.baseCurrency)}
          </div>
          <div className="mt-1.5 text-xs text-indigo-100/90">
            Across {metrics.unpaidInvoicesCount}{' '}
            {metrics.unpaidInvoicesCount === 1 ? 'unpaid invoice' : 'unpaid invoices'}
          </div>
        </div>

        <div className="is-card p-5" data-testid="invoiceshelf-kpi-overdue">
          <div className="flex items-center justify-between">
            <span
              className="text-xs font-semibold tracking-wide uppercase"
              style={{ color: 'var(--color-muted)' }}
            >
              Overdue Total
            </span>
            <span
              className="rounded-lg p-1.5"
              style={{
                backgroundColor: 'var(--color-status-red-bg)',
                color: 'var(--color-status-red)',
              }}
            >
              <AlertTriangle className="h-4 w-4" />
            </span>
          </div>
          <div
            className="tabular-nums mt-3 text-3xl font-extrabold tracking-tight"
            style={{
              color:
                metrics.overdueTotal > 0
                  ? 'var(--color-status-red)'
                  : 'var(--color-heading)',
            }}
          >
            {formatMoney(metrics.overdueTotal, metrics.baseCurrency)}
          </div>
          <div className="mt-1.5 text-xs" style={{ color: 'var(--color-muted)' }}>
            {metrics.overdueCount}{' '}
            {metrics.overdueCount === 1 ? 'invoice past due' : 'invoices past due'}
          </div>
        </div>

        <div className="is-card p-5" data-testid="invoiceshelf-kpi-paid-year">
          <div className="flex items-center justify-between">
            <span
              className="text-xs font-semibold tracking-wide uppercase"
              style={{ color: 'var(--color-muted)' }}
            >
              Paid This Year
            </span>
            <span
              className="rounded-lg p-1.5"
              style={{
                backgroundColor: 'var(--color-status-green-bg)',
                color: 'var(--color-status-green)',
              }}
            >
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <div
            className="tabular-nums mt-3 text-3xl font-extrabold tracking-tight"
            style={{ color: 'var(--color-heading)' }}
          >
            {formatMoney(metrics.paidThisYear, metrics.baseCurrency)}
          </div>
          <div className="mt-1.5 text-xs" style={{ color: 'var(--color-muted)' }}>
            {todayIso.slice(0, 4)} collected payments ({metrics.baseCurrency} eq.)
          </div>
        </div>

        <div className="is-card p-5" data-testid="invoiceshelf-kpi-drafts">
          <div className="flex items-center justify-between">
            <span
              className="text-xs font-semibold tracking-wide uppercase"
              style={{ color: 'var(--color-muted)' }}
            >
              Draft Invoices
            </span>
            <span
              className="rounded-lg p-1.5"
              style={{
                backgroundColor: 'var(--color-primary-50)',
                color: 'var(--color-primary-600)',
              }}
            >
              <FileEdit className="h-4 w-4" />
            </span>
          </div>
          <div
            className="tabular-nums mt-3 text-3xl font-extrabold tracking-tight"
            style={{ color: 'var(--color-heading)' }}
          >
            {metrics.draftCount}
          </div>
          <div className="mt-1.5 text-xs" style={{ color: 'var(--color-muted)' }}>
            {metrics.openEstimatesCount} open &amp; {metrics.acceptedEstimatesCount} accepted estimates
          </div>
        </div>
      </div>

      {/* Monthly Invoiced vs Collected SVG Chart */}
      <section className="is-card p-5" data-testid="invoiceshelf-monthly-chart">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              className="text-base font-extrabold"
              style={{ color: 'var(--color-heading)' }}
            >
              Monthly Invoiced vs Collected
            </h2>
            <p className="text-xs" style={{ color: 'var(--color-muted)' }}>
              Trailing 12 months in {metrics.baseCurrency} equivalent
              {activeHoverPoint && (
                <span className="ml-2 font-semibold" style={{ color: 'var(--color-heading)' }}>
                  · {activeHoverPoint.monthKey}: Invoiced{' '}
                  {formatMoney(activeHoverPoint.invoiced, metrics.baseCurrency)} / Collected{' '}
                  {formatMoney(activeHoverPoint.collected, metrics.baseCurrency)}
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
            <div className="flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 rounded-sm"
                style={{ backgroundColor: 'var(--color-chart-invoiced)' }}
              />
              <span style={{ color: 'var(--color-muted)' }}>Invoiced</span>
              <span className="tabular-nums font-bold" style={{ color: 'var(--color-heading)' }}>
                {formatMoney(totalInvoiced12m, metrics.baseCurrency)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 rounded-sm"
                style={{ backgroundColor: 'var(--color-chart-collected)' }}
              />
              <span style={{ color: 'var(--color-muted)' }}>Collected</span>
              <span className="tabular-nums font-bold" style={{ color: 'var(--color-heading)' }}>
                {formatMoney(totalCollected12m, metrics.baseCurrency)}
              </span>
            </div>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <svg
            viewBox="0 0 760 220"
            className="h-56 w-full min-w-[540px]"
            role="img"
            aria-label="Monthly Invoiced versus Collected bar chart"
          >
            {/* Horizontal grid lines */}
            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
              const y = 180 - ratio * 150;
              const tickVal = Math.round(maxChartValue * ratio);
              return (
                <g key={ratio}>
                  <line
                    x1={56}
                    y1={y}
                    x2={744}
                    y2={y}
                    stroke="var(--color-line-light)"
                    strokeDasharray={ratio === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={48}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--color-muted)"
                    className="tabular-nums"
                  >
                    {tickVal >= 1000 ? `${Math.round(tickVal / 1000)}k` : tickVal}
                  </text>
                </g>
              );
            })}

            {metrics.monthlySeries.map((point, idx) => {
              const slotWidth = 680 / 12;
              const baseX = 64 + idx * slotWidth;
              const invoicedH = Math.max(
                point.invoiced > 0 ? 4 : 0,
                (point.invoiced / maxChartValue) * 150,
              );
              const collectedH = Math.max(
                point.collected > 0 ? 4 : 0,
                (point.collected / maxChartValue) * 150,
              );
              const isHovered = hoveredMonth === point.monthKey;

              return (
                <g
                  key={point.monthKey}
                  onMouseEnter={() => setHoveredMonth(point.monthKey)}
                  onMouseLeave={() => setHoveredMonth(null)}
                  className="cursor-pointer"
                >
                  {isHovered && (
                    <rect
                      x={baseX - 4}
                      y={22}
                      width={44}
                      height={162}
                      rx={6}
                      fill="var(--color-hover)"
                    />
                  )}
                  <rect
                    x={baseX + 2}
                    y={180 - invoicedH}
                    width={14}
                    height={invoicedH}
                    rx={3}
                    fill="var(--color-chart-invoiced)"
                    opacity={isHovered ? 1 : 0.9}
                  >
                    <title>
                      {point.monthKey} Invoiced:{' '}
                      {formatMoney(point.invoiced, metrics.baseCurrency)}
                    </title>
                  </rect>
                  <rect
                    x={baseX + 19}
                    y={180 - collectedH}
                    width={14}
                    height={collectedH}
                    rx={3}
                    fill="var(--color-chart-collected)"
                    opacity={isHovered ? 1 : 0.9}
                  >
                    <title>
                      {point.monthKey} Collected:{' '}
                      {formatMoney(point.collected, metrics.baseCurrency)}
                    </title>
                  </rect>
                  <text
                    x={baseX + 17}
                    y={202}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight={isHovered ? '700' : '500'}
                    fill={isHovered ? 'var(--color-heading)' : 'var(--color-muted)'}
                  >
                    {point.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      {/* Recent Invoices & Recent Estimates Tables */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Recent Invoices */}
        <section className="is-card overflow-hidden xl:col-span-7">
          <div
            className="flex items-center justify-between px-5 py-4"
            style={{ borderBottom: '1px solid var(--color-line-light)' }}
          >
            <div>
              <h2
                className="text-base font-extrabold"
                style={{ color: 'var(--color-heading)' }}
              >
                Recent Invoices
              </h2>
              <p className="text-xs" style={{ color: 'var(--color-muted)' }}>
                Quickly preview PDFs, log payments, or send paid income to ezBookkeeping
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('invoices')}
              className="text-xs font-bold hover:underline"
              style={{ color: 'var(--color-primary-600)' }}
            >
              View All ({workspace.invoices.length})
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr
                  className="text-[11px] font-bold uppercase"
                  style={{
                    backgroundColor: 'var(--color-surface-secondary)',
                    color: 'var(--color-muted)',
                  }}
                >
                  <th className="px-4 py-2.5">Invoice</th>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {recentInvoices.map((inv) => {
                  const customer = customerMap.get(inv.customerId);
                  const totals = getInvoiceTotals(inv);
                  const balanceDue = getInvoiceBalanceDue(inv);
                  const effStatus = getEffectiveInvoiceStatus(inv, todayIso);

                  return (
                    <tr
                      key={inv.id}
                      data-testid={`invoiceshelf-dashboard-invoice-${inv.number}`}
                      style={{ borderTop: '1px solid var(--color-line-light)' }}
                    >
                      <td className="px-4 py-3">
                        <div
                          className="font-bold"
                          style={{ color: 'var(--color-heading)' }}
                        >
                          {inv.number}
                        </div>
                        <div className="tabular-nums text-[11px]" style={{ color: 'var(--color-muted)' }}>
                          Due {inv.dueDate}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-medium" style={{ color: 'var(--color-heading)' }}>
                        {customer?.name ?? 'Unknown'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={effStatus} />
                      </td>
                      <td className="tabular-nums px-4 py-3 text-right">
                        <div className="font-bold" style={{ color: 'var(--color-heading)' }}>
                          {formatMoney(totals.grandTotal, inv.currency)}
                        </div>
                        {balanceDue > 0 && effStatus !== 'draft' && (
                          <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                            Due {formatMoney(balanceDue, inv.currency)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onPreviewInvoice(inv)}
                            title="Print / PDF Preview"
                            className="is-btn-secondary rounded-lg p-1.5"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          {effStatus !== 'paid' && (
                            <button
                              type="button"
                              onClick={() => onRecordPayment(inv)}
                              title="Record Payment"
                              className="is-btn-secondary rounded-lg p-1.5"
                            >
                              <Wallet className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {effStatus === 'overdue' && (
                            <button
                              type="button"
                              onClick={() => onOpenAiDrafter(inv)}
                              title="Draft Overdue Reminder Email"
                              className="is-btn-secondary rounded-lg p-1.5"
                            >
                              <Mail className="h-3.5 w-3.5" style={{ color: 'var(--color-status-red)' }} />
                            </button>
                          )}
                          {effStatus === 'paid' && (
                            <button
                              type="button"
                              data-testid="invoiceshelf-send-ezbookkeeping-btn"
                              disabled={ezBusyInvoiceId === inv.id}
                              onClick={() => onSendToEzBookkeeping(inv)}
                              title={
                                inv.ezBookkeepingRecordedAt
                                  ? `Recorded in ezBookkeeping (${inv.ezBookkeepingAccountName || 'Ledger'})`
                                  : 'Record Payment in ezBookkeeping'
                              }
                              className="is-btn-secondary inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold"
                            >
                              {ezBusyInvoiceId === inv.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <BookCheck
                                  className="h-3.5 w-3.5"
                                  style={{ color: 'var(--color-status-green)' }}
                                />
                              )}
                              <span>
                                {inv.ezBookkeepingRecordedAt ? 'Booked' : 'ezBookkeeping'}
                              </span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {recentInvoices.length === 0 && (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-8 text-center text-xs"
                      style={{ color: 'var(--color-muted)' }}
                    >
                      No invoices yet. Create an invoice or import unbilled hours from Kimai.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Recent Estimates */}
        <section className="is-card overflow-hidden xl:col-span-5">
          <div
            className="flex items-center justify-between px-5 py-4"
            style={{ borderBottom: '1px solid var(--color-line-light)' }}
          >
            <div>
              <h2
                className="text-base font-extrabold"
                style={{ color: 'var(--color-heading)' }}
              >
                Recent Estimates
              </h2>
              <p className="text-xs" style={{ color: 'var(--color-muted)' }}>
                Convert approved client proposals to invoices in 1 click
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onNewEstimate}
                className="is-btn-secondary rounded-lg px-2.5 py-1 text-[11px] font-bold"
              >
                + New
              </button>
              <button
                type="button"
                onClick={() => onNavigate('estimates')}
                className="text-xs font-bold hover:underline"
                style={{ color: 'var(--color-primary-600)' }}
              >
                All ({workspace.estimates.length})
              </button>
            </div>
          </div>

          <div className="divide-y" style={{ borderColor: 'var(--color-line-light)' }}>
            {recentEstimates.map((est) => {
              const customer = customerMap.get(est.customerId);
              const totals = getInvoiceTotals(est);
              const effStatus = getEffectiveEstimateStatus(est, todayIso);

              return (
                <div
                  key={est.id}
                  className="flex items-center justify-between gap-3 px-5 py-3.5"
                  style={{ borderColor: 'var(--color-line-light)' }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="text-xs font-extrabold"
                        style={{ color: 'var(--color-heading)' }}
                      >
                        {est.number}
                      </span>
                      <StatusBadge status={effStatus} />
                    </div>
                    <div
                      className="mt-0.5 truncate text-xs font-medium"
                      style={{ color: 'var(--color-body)' }}
                    >
                      {customer?.name ?? 'Unknown'}
                    </div>
                    <div
                      className="mt-0.5 flex items-center gap-1.5 text-[11px]"
                      style={{ color: 'var(--color-muted)' }}
                    >
                      <Clock className="h-3 w-3" />
                      <span>Expires {est.expiryDate}</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <div
                      className="tabular-nums text-sm font-extrabold"
                      style={{ color: 'var(--color-heading)' }}
                    >
                      {formatMoney(totals.grandTotal, est.currency)}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onPreviewEstimate(est)}
                        className="is-btn-secondary rounded-lg p-1.5"
                        title="Preview Estimate"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onConvertEstimate(est)}
                        className="is-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold"
                      >
                        <ArrowRightLeft className="h-3 w-3" />
                        <span>Convert → Invoice</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            {recentEstimates.length === 0 && (
              <div
                className="px-5 py-8 text-center text-xs"
                style={{ color: 'var(--color-muted)' }}
              >
                No estimates yet. Create a proposal or draft one with AI Billing Drafter.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
