import React from 'react';
import {
  CreditCard,
  FileCheck2,
  FileText,
  LayoutDashboard,
  Moon,
  Package,
  Settings,
  Sparkles,
  Sun,
  SunMoon,
  Users,
} from 'lucide-react';
import { InvoiceShelfLogo } from './InvoiceShelfLogo';
import type { NavSection, ThemePreference } from '@/lib/types';

interface SidebarProps {
  readonly activeNav: NavSection;
  readonly companyName: string;
  readonly overdueCount: number;
  readonly openEstimatesCount: number;
  readonly theme: ThemePreference;
  readonly onSelectNav: (nav: NavSection) => void;
  readonly onOpenAiDrafter: () => void;
  readonly onOpenSettings: () => void;
  readonly onCycleTheme: () => void;
}

const NAV_ITEMS: ReadonlyArray<{
  readonly id: NavSection;
  readonly label: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'invoices', label: 'Invoices', icon: FileText },
  { id: 'estimates', label: 'Estimates', icon: FileCheck2 },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'items', label: 'Items', icon: Package },
  { id: 'payments', label: 'Payments', icon: CreditCard },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeNav,
  companyName,
  overdueCount,
  openEstimatesCount,
  theme,
  onSelectNav,
  onOpenAiDrafter,
  onOpenSettings,
  onCycleTheme,
}) => {
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : SunMoon;
  const themeLabel =
    theme === 'auto' ? 'Auto Theme' : theme === 'dark' ? 'Dark Theme' : 'Light Theme';

  return (
    <aside
      className="no-print flex w-full shrink-0 flex-col justify-between lg:w-64"
      style={{
        backgroundColor: 'var(--color-chrome)',
        color: 'var(--color-chrome-fg)',
        borderRight: '1px solid var(--color-chrome-line)',
      }}
    >
      <div>
        <div
          className="flex items-center justify-between px-5 py-4"
          style={{ borderBottom: '1px solid var(--color-chrome-line)' }}
        >
          <button
            type="button"
            onClick={() => onSelectNav('dashboard')}
            className="text-left focus:outline-none"
          >
            <InvoiceShelfLogo size={34} showWordmark lightText />
            <div
              className="mt-0.5 truncate pl-[44px] text-[11px] font-medium"
              style={{ color: 'var(--color-chrome-muted)' }}
            >
              {companyName}
            </div>
          </button>
        </div>

        <nav
          aria-label="Primary navigation"
          className="flex gap-1 overflow-x-auto px-3 py-3 lg:flex-col lg:overflow-x-visible"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            const badge =
              item.id === 'invoices' && overdueCount > 0
                ? { value: overdueCount, danger: true }
                : item.id === 'estimates' && openEstimatesCount > 0
                  ? { value: openEstimatesCount, danger: false }
                  : null;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`invoiceshelf-nav-${item.id}`}
                onClick={() => onSelectNav(item.id)}
                className="flex shrink-0 items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors"
                style={{
                  backgroundColor: active ? 'var(--color-chrome-active)' : 'transparent',
                  color: active ? '#ffffff' : 'var(--color-chrome-muted)',
                }}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {badge && (
                  <span
                    className="tabular-nums rounded-full px-2 py-0.5 text-[10px] font-bold"
                    style={
                      badge.danger
                        ? { backgroundColor: '#d9342b', color: '#ffffff' }
                        : {
                            backgroundColor: 'rgb(255 255 255 / 0.14)',
                            color: '#f4f3ff',
                          }
                    }
                  >
                    {badge.value}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div
        className="flex flex-wrap items-center gap-1.5 px-3 py-3 lg:flex-col lg:items-stretch"
        style={{ borderTop: '1px solid var(--color-chrome-line)' }}
      >
        <button
          type="button"
          data-testid="invoiceshelf-ai-drafter-btn"
          onClick={onOpenAiDrafter}
          className="flex items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-bold transition-colors lg:justify-start"
          style={{
            backgroundColor: 'rgb(167 157 255 / 0.16)',
            color: '#e5e2ff',
            border: '1px solid rgb(167 157 255 / 0.28)',
          }}
        >
          <Sparkles className="h-4 w-4 shrink-0" style={{ color: '#c4beff' }} />
          <span>AI Billing Drafter</span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="invoiceshelf-settings-btn"
            onClick={onOpenSettings}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors lg:justify-start"
            style={{ color: 'var(--color-chrome-muted)' }}
          >
            <Settings className="h-4 w-4 shrink-0" />
            <span>Settings</span>
          </button>

          <button
            type="button"
            data-testid="invoiceshelf-theme-btn"
            onClick={onCycleTheme}
            title={themeLabel}
            aria-label={themeLabel}
            className="flex items-center justify-center rounded-xl p-2 transition-colors"
            style={{
              color: 'var(--color-chrome-muted)',
              backgroundColor: 'var(--color-chrome-hover)',
            }}
          >
            <ThemeIcon className="h-4 w-4" />
          </button>
        </div>
      </div>
    </aside>
  );
};
