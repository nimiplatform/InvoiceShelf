import React, { useEffect, useRef, useState } from 'react';
import { Download, RotateCcw, Upload, X } from 'lucide-react';
import {
  exportInvoicesCsv,
  exportPaymentsCsv,
  SUPPORTED_CURRENCIES,
} from '@/lib/calculations';
import { downloadTextFile, isValidWorkspace } from '@/lib/storage';
import type {
  CompanyProfile,
  InvoiceShelfWorkspace,
  ThemePreference,
} from '@/lib/types';

interface SettingsModalProps {
  readonly open: boolean;
  readonly workspace: InvoiceShelfWorkspace;
  readonly todayIso: string;
  readonly onClose: () => void;
  readonly onUpdateCompany: (company: CompanyProfile) => void;
  readonly onUpdateTheme: (theme: ThemePreference) => void;
  readonly onImportWorkspace: (workspace: InvoiceShelfWorkspace) => void;
  readonly onResetStarter: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  workspace,
  todayIso,
  onClose,
  onUpdateCompany,
  onUpdateTheme,
  onImportWorkspace,
  onResetStarter,
}) => {
  const [company, setCompany] = useState<CompanyProfile>(workspace.company);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setCompany({
        ...workspace.company,
        address: { ...workspace.company.address },
      });
      setImportStatus(null);
    }
  }, [open, workspace.company]);

  if (!open) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateCompany(company);
    onClose();
  };

  const handleExportJson = () => {
    downloadTextFile(
      `invoiceshelf-backup-${todayIso}.json`,
      JSON.stringify(workspace, null, 2),
      'application/json;charset=utf-8',
    );
  };

  const handleExportInvoicesCsv = () => {
    const csv = exportInvoicesCsv(
      workspace.invoices,
      workspace.customers,
      todayIso,
    );
    downloadTextFile(
      `invoiceshelf-invoices-${todayIso}.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
  };

  const handleExportPaymentsCsv = () => {
    const csv = exportPaymentsCsv(
      workspace.payments,
      workspace.customers,
      workspace.invoices,
    );
    downloadTextFile(
      `invoiceshelf-payments-${todayIso}.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (!isValidWorkspace(parsed)) {
        setImportStatus('Invalid InvoiceShelf backup file format.');
        return;
      }
      onImportWorkspace(parsed);
      setImportStatus('Workspace backup imported successfully.');
    } catch {
      setImportStatus('Could not parse JSON backup file.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      data-testid="invoiceshelf-settings-modal"
    >
      <form
        onSubmit={handleSave}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--color-surface)',
          borderColor: 'var(--color-line-default)',
        }}
      >
        <div
          className="flex items-center justify-between px-6 py-4"
          style={{ borderBottom: '1px solid var(--color-line-light)' }}
        >
          <div>
            <h2 className="text-base font-extrabold" style={{ color: 'var(--color-heading)' }}>
              Business Settings &amp; Data Backup
            </h2>
            <p className="text-xs" style={{ color: 'var(--color-muted)' }}>
              Issuer profile shown on printable PDFs, defaults, and JSON/CSV export &amp; import
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1.5"
            style={{ color: 'var(--color-muted)' }}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Business Identity */}
          <div className="space-y-3">
            <h3 className="text-xs font-extrabold tracking-wide uppercase" style={{ color: 'var(--color-muted)' }}>
              Business Profile
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="set-company-name">
                  Business / Studio Name
                </label>
                <input
                  id="set-company-name"
                  value={company.name}
                  onChange={(e) => setCompany({ ...company, name: e.target.value })}
                  className="is-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="set-company-email">
                  Billing Email
                </label>
                <input
                  id="set-company-email"
                  value={company.email}
                  onChange={(e) => setCompany({ ...company, email: e.target.value })}
                  className="is-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="set-company-tax">
                  Tax / EIN / VAT ID
                </label>
                <input
                  id="set-company-tax"
                  value={company.taxId}
                  onChange={(e) => setCompany({ ...company, taxId: e.target.value })}
                  className="is-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="set-currency">
                  Default Currency
                </label>
                <select
                  id="set-currency"
                  value={company.defaultCurrency}
                  onChange={(e) =>
                    setCompany({ ...company, defaultCurrency: e.target.value })
                  }
                  className="is-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="set-tax-rate">
                  Default Tax Rate (%)
                </label>
                <input
                  id="set-tax-rate"
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  value={company.defaultTaxRate}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      defaultTaxRate: Number(e.target.value) || 0,
                    })
                  }
                  className="is-input tabular-nums w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="set-terms-days">
                  Default Payment Terms (Days)
                </label>
                <input
                  id="set-terms-days"
                  type="number"
                  min="0"
                  max="365"
                  value={company.defaultPaymentTermsDays}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      defaultPaymentTermsDays: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="is-input tabular-nums w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold" htmlFor="set-terms-text">
                Default Invoice Terms &amp; Payment Instructions
              </label>
              <textarea
                id="set-terms-text"
                rows={2}
                value={company.defaultTermsText}
                onChange={(e) =>
                  setCompany({ ...company, defaultTermsText: e.target.value })
                }
                className="is-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
          </div>

          {/* Appearance */}
          <div className="space-y-2">
            <h3 className="text-xs font-extrabold tracking-wide uppercase" style={{ color: 'var(--color-muted)' }}>
              Appearance
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {(['auto', 'light', 'dark'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onUpdateTheme(t)}
                  className="rounded-xl border px-3 py-2 text-xs font-bold capitalize"
                  style={
                    workspace.theme === t
                      ? {
                          borderColor: 'var(--color-primary-500)',
                          backgroundColor: 'var(--color-primary-50)',
                          color: 'var(--color-primary-600)',
                        }
                      : {
                          borderColor: 'var(--color-line-light)',
                          color: 'var(--color-muted)',
                        }
                  }
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {/* Data Export & Import */}
          <div
            className="space-y-3 rounded-2xl border p-4"
            style={{
              backgroundColor: 'var(--color-surface-secondary)',
              borderColor: 'var(--color-line-light)',
            }}
          >
            <h3 className="text-xs font-extrabold tracking-wide uppercase" style={{ color: 'var(--color-muted)' }}>
              Local Data Export &amp; Backup
            </h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleExportJson}
                className="is-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export JSON Backup</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="is-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Import JSON Backup</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => void handleFileImport(e)}
              />
              <button
                type="button"
                onClick={handleExportInvoicesCsv}
                className="is-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Invoices CSV</span>
              </button>
              <button
                type="button"
                onClick={handleExportPaymentsCsv}
                className="is-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Payments CSV</span>
              </button>
              <button
                type="button"
                onClick={onResetStarter}
                className="is-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                style={{ color: 'var(--color-status-red)' }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Starter Data</span>
              </button>
            </div>
            {importStatus && (
              <p className="text-xs font-semibold" style={{ color: 'var(--color-primary-600)' }}>
                {importStatus}
              </p>
            )}
          </div>
        </div>

        <div
          className="flex justify-end gap-2 px-6 py-4"
          style={{
            borderTop: '1px solid var(--color-line-light)',
            backgroundColor: 'var(--color-surface-secondary)',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            className="is-btn-secondary rounded-xl px-4 py-2 text-xs font-bold"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="is-btn-primary rounded-xl px-5 py-2 text-xs font-bold"
          >
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
};
