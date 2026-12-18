import { createStarterWorkspace } from './starter-data';
import type { InvoiceShelfWorkspace, ThemePreference } from './types';

export const STORAGE_KEY = 'invoiceshelf.workspace.v1';

export function isValidWorkspace(candidate: unknown): candidate is InvoiceShelfWorkspace {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return false;
  }
  const obj = candidate as Record<string, unknown>;
  return (
    obj.version === 1 &&
    typeof obj.company === 'object' &&
    obj.company !== null &&
    Array.isArray(obj.customers) &&
    Array.isArray(obj.catalogItems) &&
    Array.isArray(obj.invoices) &&
    Array.isArray(obj.estimates) &&
    Array.isArray(obj.payments)
  );
}

export function loadWorkspace(): InvoiceShelfWorkspace {
  if (typeof window === 'undefined') {
    return createStarterWorkspace();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createStarterWorkspace();
    }
    const parsed: unknown = JSON.parse(raw);
    if (isValidWorkspace(parsed)) {
      return parsed;
    }
    return createStarterWorkspace();
  } catch {
    return createStarterWorkspace();
  }
}

export function saveWorkspace(workspace: InvoiceShelfWorkspace): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore storage quota errors cleanly in restricted environments.
  }
}

export function resolveEffectiveTheme(preference: ThemePreference): 'light' | 'dark' {
  if (preference === 'light' || preference === 'dark') return preference;
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

export function applyThemeToDocument(preference: ThemePreference): void {
  if (typeof document === 'undefined') return;
  const effective = resolveEffectiveTheme(preference);
  document.documentElement.setAttribute('data-theme', effective);
  document.documentElement.classList.toggle('dark', effective === 'dark');
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8',
): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
