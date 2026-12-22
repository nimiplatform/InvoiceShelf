import type {
  NimiAppSessionSnapshot,
  NimiScopeChangeReason,
} from '@nimiplatform/app-shell';

export type InvoiceShelfScopeResetReason =
  | 'revoked'
  | 'signed-out'
  | 'manual-disconnect'
  | 'session-changed'
  | 'view-switched';

export interface InvoiceShelfScopeLifecycleOptions {
  readonly getSnapshot?: () => NimiAppSessionSnapshot | null;
  readonly onAccountReset: (reason: InvoiceShelfScopeResetReason) => void;
  readonly onTransientDisconnect?: () => void;
  readonly onConnected?: (viewKey: string | null) => void;
}

/**
 * Resolves stable view identity strictly from `@nimiplatform/app-shell@0.28.0`
 * `snapshot.view.viewKey` (never ephemeral `scope.viewKey` or `identity.viewKey`).
 */
export function resolveInvoiceShelfSnapshotViewKey(
  snapshot: NimiAppSessionSnapshot | null | undefined,
): string | null {
  const key = snapshot?.view?.viewKey;
  return typeof key === 'string' && key.length > 0 ? key : null;
}

interface ScopeChangeEventDetail {
  readonly scope?: unknown;
  readonly viewKey?: string | null;
  readonly retained?: boolean;
  readonly reason?: NimiScopeChangeReason;
}

interface StateChangeEventDetail {
  readonly snapshot?: NimiAppSessionSnapshot | null;
}

/**
 * Attaches strict `@nimiplatform/app-shell@0.28.0` lifecycle listeners to `<nimi-shell>`:
 * - Reads `snapshot.revoked` and `snapshot.view?.viewKey ?? null` only.
 * - Handles late-mount `snapshot.revoked === true` immediately.
 * - Never treats `snapshot.view === null` (with `revoked === false`) as revocation.
 * - Preserves drafts & local InvoiceShelf SQLite data across first-time connect and
 *   same-view transient disconnects/reconnects.
 * - Immediately triggers `onAccountReset` on revocation, sign-out, manual disconnect,
 *   `session-changed`, or direct `viewKey` switch without double-firing on same-tick events.
 */
export function attachInvoiceShelfScopeLifecycle(
  target: EventTarget | null | undefined,
  options: InvoiceShelfScopeLifecycleOptions,
): () => void {
  let activeViewKey: string | null = null;
  let hadSession = false;
  let clearedForCurrentLoss = false;

  const readSnapshot = (): NimiAppSessionSnapshot | null => {
    if (typeof options.getSnapshot === 'function') {
      return options.getSnapshot() ?? null;
    }
    const candidate = target as { snapshot?: NimiAppSessionSnapshot | null } | null | undefined;
    return candidate?.snapshot ?? null;
  };

  const triggerReset = (reason: InvoiceShelfScopeResetReason, force = false): void => {
    activeViewKey = null;
    hadSession = false;
    if (!force && clearedForCurrentLoss) {
      return;
    }
    clearedForCurrentLoss = true;
    options.onAccountReset(reason);
  };

  const applySnapshot = (snapshot: NimiAppSessionSnapshot | null): void => {
    if (!snapshot) return;

    if (snapshot.revoked === true) {
      triggerReset('revoked');
      return;
    }

    const nextViewKey = resolveInvoiceShelfSnapshotViewKey(snapshot);

    if (snapshot.identity?.status === 'signed-out') {
      if (hadSession || activeViewKey !== null) {
        triggerReset('signed-out');
      } else {
        activeViewKey = null;
        hadSession = false;
      }
      return;
    }

    if (
      snapshot.runtime?.status === 'disconnected'
      && snapshot.runtime.reason === 'manual-disconnect'
    ) {
      if (hadSession || activeViewKey !== null) {
        triggerReset('manual-disconnect');
      } else {
        activeViewKey = null;
        hadSession = false;
      }
      return;
    }

    if (nextViewKey !== null) {
      const switchedView = activeViewKey !== null && activeViewKey !== nextViewKey;
      if (switchedView) {
        triggerReset('view-switched', true);
      }
      activeViewKey = nextViewKey;
      hadSession = true;
      clearedForCurrentLoss = false;
      if (snapshot.runtime?.status === 'connected') {
        options.onConnected?.(nextViewKey);
      } else {
        options.onTransientDisconnect?.();
      }
      return;
    }

    // `snapshot.view === null` with `revoked === false`: NEVER treat as revocation.
    if (hadSession || activeViewKey !== null) {
      triggerReset('session-changed');
    }
  };

  const handleRevoked = (): void => {
    triggerReset('revoked');
  };

  const handleScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<ScopeChangeEventDetail | undefined>).detail ?? {};
    const snapshot = readSnapshot();

    if (detail.reason === 'revoked' || snapshot?.revoked === true) {
      triggerReset('revoked');
      return;
    }

    const nextViewKey = Object.prototype.hasOwnProperty.call(detail, 'viewKey')
      ? (typeof detail.viewKey === 'string' && detail.viewKey.length > 0 ? detail.viewKey : null)
      : resolveInvoiceShelfSnapshotViewKey(snapshot);

    if (detail.reason === 'signed-out' || snapshot?.identity?.status === 'signed-out') {
      if (hadSession || activeViewKey !== null) {
        triggerReset('signed-out');
      } else {
        activeViewKey = null;
        hadSession = false;
      }
      return;
    }

    if (detail.reason === 'manual-disconnect') {
      if (hadSession || activeViewKey !== null) {
        triggerReset('manual-disconnect');
      } else {
        activeViewKey = null;
        hadSession = false;
      }
      return;
    }

    if (detail.reason === 'session-changed') {
      if (hadSession || activeViewKey !== null) {
        triggerReset('session-changed');
      } else {
        activeViewKey = null;
        hadSession = false;
      }
      return;
    }

    if (detail.reason === 'transient-disconnect' || (detail.scope == null && detail.retained === true)) {
      if (nextViewKey !== null) {
        if (activeViewKey !== null && activeViewKey !== nextViewKey) {
          triggerReset('view-switched', true);
          clearedForCurrentLoss = false;
        }
        activeViewKey = nextViewKey;
        hadSession = true;
      }
      options.onTransientDisconnect?.();
      return;
    }

    if (detail.reason === 'connected' || detail.scope != null) {
      const switchedView = activeViewKey !== null && nextViewKey !== null && activeViewKey !== nextViewKey;
      if (switchedView) {
        triggerReset('view-switched', true);
      }
      activeViewKey = nextViewKey;
      hadSession = nextViewKey !== null || detail.scope != null;
      clearedForCurrentLoss = false;
      options.onConnected?.(nextViewKey);
      return;
    }

    if (detail.retained === false && (hadSession || activeViewKey !== null)) {
      triggerReset('session-changed');
    }
  };

  const handleStateChange = (event: Event): void => {
    const detail = (event as CustomEvent<StateChangeEventDetail | undefined>).detail;
    applySnapshot(detail?.snapshot ?? readSnapshot());
  };

  if (target && typeof target.addEventListener === 'function') {
    target.addEventListener('nimi:revoked', handleRevoked);
    target.addEventListener('nimi:scope-change', handleScopeChange);
    target.addEventListener('nimi:state-change', handleStateChange);
  }

  applySnapshot(readSnapshot());

  return () => {
    if (!target || typeof target.removeEventListener !== 'function') return;
    target.removeEventListener('nimi:revoked', handleRevoked);
    target.removeEventListener('nimi:scope-change', handleScopeChange);
    target.removeEventListener('nimi:state-change', handleStateChange);
  };
}
