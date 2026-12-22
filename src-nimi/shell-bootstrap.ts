import {
  getNimiShell,
  registerNimiShellElements,
  type NimiShellElement,
} from '@nimiplatform/app-shell/runtime';

export {
  attachInvoiceShelfScopeLifecycle,
  resolveInvoiceShelfSnapshotViewKey,
  type InvoiceShelfScopeLifecycleOptions,
  type InvoiceShelfScopeResetReason,
} from './scope-lifecycle.js';

declare const __NIMI_APP_SHELL_BOOTSTRAP__: unknown;

export const INVOICESHELF_APP_ID = 'io.github.nimiplatform.invoiceshelf';

let initialized = false;

/**
 * Registers the native `<nimi-shell>` custom elements once, injects
 * `#nimi-shell-bootstrap` into `<head>`, and mounts a single empty
 * `<nimi-shell>` sibling on `document.body` outside InvoiceShelf's Vue root.
 */
export function initNimiShellForInvoiceShelf(): NimiShellElement | null {
  if (typeof document === 'undefined') {
    return null;
  }
  if (initialized) {
    return getNimiShell(document);
  }
  initialized = true;

  if (
    !document.getElementById('nimi-shell-bootstrap')
    && typeof __NIMI_APP_SHELL_BOOTSTRAP__ !== 'undefined'
  ) {
    const script = document.createElement('script');
    script.type = 'application/json';
    script.id = 'nimi-shell-bootstrap';
    script.textContent = JSON.stringify(__NIMI_APP_SHELL_BOOTSTRAP__);
    document.head.appendChild(script);
  }

  registerNimiShellElements();

  if (!document.querySelector('nimi-shell') && document.body) {
    const shell = document.createElement('nimi-shell');
    shell.setAttribute('app-id', INVOICESHELF_APP_ID);
    document.body.appendChild(shell);
  }

  return getNimiShell(document);
}
