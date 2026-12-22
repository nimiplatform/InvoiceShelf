import { getNimiShell, type NimiShellElement } from '@nimiplatform/app-shell/runtime';
import { attachInvoiceShelfScopeLifecycle, initNimiShellForInvoiceShelf } from './shell-bootstrap.js';
import {
  fetchLiveInvoiceShelfSnapshot,
  listEzBookkeepingTargets,
  recordInvoiceIncomeInEzBookkeeping,
  runBillingCopilotStream,
  type BillingCopilotMode,
  type EzBookkeepingTargetSummary,
  type InvoiceShelfInvoiceView,
  type InvoiceShelfLiveSnapshot,
} from './billing-copilot.js';

const AUTH_ONLY_PREFIXES = ['/login', '/forgot-password', '/reset-password', '/installation', '/register'];

function isEmbeddedOrAuthPage(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return true;
  }
  if (window.self !== window.top) {
    return true;
  }
  const pathname = window.location.pathname.toLowerCase();
  return AUTH_ONLY_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function isInvoiceShelfDarkTheme(): boolean {
  return (
    document.documentElement.getAttribute('data-theme') === 'dark'
    || document.documentElement.classList.contains('dark')
  );
}

function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function mountBillingCopilotDrawer(shell: NimiShellElement | null): void {
  if (document.getElementById('invoiceshelf-nimi-copilot-root')) {
    return;
  }

  const root = createElement('div');
  root.id = 'invoiceshelf-nimi-copilot-root';

  // On-demand floating trigger — never injects permanent Nimi status bars into InvoiceShelf chrome.
  const fab = createElement('button', 'ishelf-nimi-fab', 'Billing Copilot');
  fab.type = 'button';
  fab.setAttribute('aria-label', 'Open Nimi Billing Copilot');
  fab.title = 'Nimi Billing Copilot (Alt+I)';

  const backdrop = createElement('div', 'ishelf-nimi-backdrop');
  backdrop.hidden = true;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'ishelf-nimi-dialog-title');

  const panel = createElement('div', 'ishelf-nimi-panel');

  const header = createElement('div', 'ishelf-nimi-header');
  const titleWrap = createElement('div');
  const title = createElement('h2', 'ishelf-nimi-title', 'Billing Copilot');
  title.id = 'ishelf-nimi-dialog-title';
  const subtitle = createElement(
    'p',
    'ishelf-nimi-subtitle',
    'Reads live invoices, customers, and payments from your local InvoiceShelf SQLite database on demand.',
  );
  titleWrap.append(title, subtitle);

  const closeBtn = createElement('button', 'ishelf-nimi-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close Billing Copilot');
  header.append(titleWrap, closeBtn);

  const body = createElement('div', 'ishelf-nimi-body');
  const summaryBox = createElement('div', 'ishelf-nimi-summary');

  // --- Section 1: Grounded AI Billing Assistant ---
  const assistantSection = createElement('section', 'ishelf-nimi-section');
  const assistantTitle = createElement('h3', 'ishelf-nimi-section-title', 'AI Billing Assistant');
  const presetsRow = createElement('div', 'ishelf-nimi-presets');

  const promptInput = createElement('textarea', 'ishelf-nimi-input');
  promptInput.rows = 3;
  promptInput.placeholder =
    'Describe project deliverables to draft invoice line items, ask for an overdue reminder email, or request a receivables aging summary...';
  promptInput.setAttribute('aria-label', 'AI Billing Copilot prompt');

  const actionsRow = createElement('div', 'ishelf-nimi-actions');
  const runBtn = createElement('button', 'ishelf-nimi-btn ishelf-nimi-btn-primary', 'Generate with AI');
  runBtn.type = 'button';
  const cancelBtn = createElement('button', 'ishelf-nimi-btn ishelf-nimi-btn-secondary', 'Stop');
  cancelBtn.type = 'button';
  cancelBtn.hidden = true;
  const refreshBtn = createElement('button', 'ishelf-nimi-btn ishelf-nimi-btn-secondary', 'Refresh SQLite');
  refreshBtn.type = 'button';
  actionsRow.append(runBtn, cancelBtn, refreshBtn);

  const noticeBox = createElement('div', 'ishelf-nimi-notice');
  noticeBox.hidden = true;

  const outputBox = createElement('pre', 'ishelf-nimi-output');
  outputBox.hidden = true;

  assistantSection.append(assistantTitle, presetsRow, promptInput, actionsRow, noticeBox, outputBox);

  // --- Section 2: ezBookkeeping Income Handoff ---
  const ledgerSection = createElement('section', 'ishelf-nimi-section ishelf-nimi-ledger');
  const ledgerTitle = createElement('h3', 'ishelf-nimi-section-title', 'Record Paid Invoice in ezBookkeeping');
  const ledgerHelp = createElement(
    'p',
    'ishelf-nimi-hint',
    'Select a paid invoice from InvoiceShelf SQLite to record a reviewed income transaction directly into your connected ezBookkeeping ledger.',
  );

  const ledgerGrid = createElement('div', 'ishelf-nimi-ledger-controls');
  const invoiceSelect = createElement('select', 'ishelf-nimi-control');
  invoiceSelect.setAttribute('aria-label', 'Invoice to record in ezBookkeeping');
  invoiceSelect.setAttribute('data-testid', 'ishelf-ezb-invoice-select');

  const dateInput = createElement('input', 'ishelf-nimi-control');
  dateInput.type = 'date';
  dateInput.setAttribute('aria-label', 'Income booking date');
  dateInput.setAttribute('data-testid', 'ishelf-ezb-date-input');

  const targetRow = createElement('div', 'ishelf-nimi-ledger-row');
  const targetSelect = createElement('select', 'ishelf-nimi-control');
  targetSelect.setAttribute('aria-label', 'ezBookkeeping ledger instance');
  targetSelect.setAttribute('data-testid', 'ishelf-ezb-target-select');
  const defaultTargetOpt = createElement('option', undefined, 'Auto-select connected ezBookkeeping ledger');
  defaultTargetOpt.value = '';
  targetSelect.append(defaultTargetOpt);

  const discoverBtn = createElement('button', 'ishelf-nimi-btn ishelf-nimi-btn-secondary', 'Find Ledgers');
  discoverBtn.type = 'button';
  discoverBtn.setAttribute('data-testid', 'ishelf-ezb-discover-btn');
  targetRow.append(targetSelect, discoverBtn);

  const recordRow = createElement('div', 'ishelf-nimi-ledger-row');
  const recordBtn = createElement('button', 'ishelf-nimi-btn ishelf-nimi-btn-accent', 'Record Income in ezBookkeeping');
  recordBtn.type = 'button';
  recordBtn.setAttribute('data-testid', 'ishelf-ezb-record-btn');
  const ledgerStatus = createElement('span', 'ishelf-nimi-status');
  ledgerStatus.setAttribute('data-testid', 'ishelf-ezb-status');
  recordRow.append(recordBtn, ledgerStatus);

  ledgerGrid.append(invoiceSelect, dateInput);
  ledgerSection.append(ledgerTitle, ledgerHelp, ledgerGrid, targetRow, recordRow);

  body.append(summaryBox, assistantSection, ledgerSection);
  panel.append(header, body);
  backdrop.append(panel);
  root.append(fab, backdrop);
  document.body.append(root);

  let latestSnapshot: InvoiceShelfLiveSnapshot | null = null;
  let activeAbort: AbortController | null = null;
  let activeDiscoverAbort: AbortController | null = null;
  let activeRecordAbort: AbortController | null = null;
  let activeMode: BillingCopilotMode = 'draft-items';
  let boundLedgerTargetRef: string | undefined;
  let accountEpoch = 0;

  const presets: ReadonlyArray<{ label: string; mode: BillingCopilotMode; prompt: string }> = [
    {
      label: 'Draft line items',
      mode: 'draft-items',
      prompt: 'Draft itemized invoice lines from this scope: ',
    },
    {
      label: 'Overdue follow-up email',
      mode: 'overdue-followup',
      prompt: 'Draft polite, firm overdue payment reminder emails for my overdue invoices with exact invoice numbers, amounts, and due dates.',
    },
    {
      label: 'Cashflow aging summary',
      mode: 'aging-summary',
      prompt: 'Summarize my live receivables aging buckets (Current, 1-30d, 31-60d, 61-90d, 90+d), collection rate, and follow-up priorities.',
    },
  ];

  const chipButtons: HTMLButtonElement[] = [];
  for (const preset of presets) {
    const chip = createElement('button', 'ishelf-nimi-chip', preset.label);
    chip.type = 'button';
    chip.dataset.mode = preset.mode;
    if (preset.mode === activeMode) {
      chip.classList.add('ishelf-nimi-chip-active');
    }
    chip.addEventListener('click', () => {
      activeMode = preset.mode;
      for (const btn of chipButtons) {
        btn.classList.toggle('ishelf-nimi-chip-active', btn.dataset.mode === activeMode);
      }
      promptInput.value = preset.prompt;
      promptInput.focus();
    });
    chipButtons.push(chip);
    presetsRow.append(chip);
  }

  const syncThemeClass = () => {
    panel.classList.toggle('ishelf-nimi-dark', isInvoiceShelfDarkTheme());
  };

  const setNotice = (message: string | null, isError = false) => {
    if (!message) {
      noticeBox.hidden = true;
      noticeBox.textContent = '';
      noticeBox.classList.remove('ishelf-nimi-notice-error');
      return;
    }
    noticeBox.hidden = false;
    noticeBox.textContent = message;
    noticeBox.classList.toggle('ishelf-nimi-notice-error', isError);
  };

  const pickRecordableInvoices = (snapshot: InvoiceShelfLiveSnapshot): InvoiceShelfInvoiceView[] => {
    const standard = snapshot.invoices.filter((inv) => inv.type === 'INVOICE' && inv.total > 0);
    // Prioritize PAID and PARTIALLY_PAID invoices first for income recording.
    return [...standard].sort((a, b) => {
      const rank = (inv: InvoiceShelfInvoiceView) =>
        inv.paidStatus === 'PAID' ? 0 : inv.paidStatus === 'PARTIALLY_PAID' ? 1 : 2;
      return rank(a) - rank(b) || b.id - a.id;
    });
  };

  const populateInvoiceSelect = (snapshot: InvoiceShelfLiveSnapshot) => {
    const previousId = invoiceSelect.value;
    invoiceSelect.replaceChildren();
    const candidates = pickRecordableInvoices(snapshot);
    if (candidates.length === 0) {
      const opt = createElement('option', undefined, 'No invoices in InvoiceShelf yet');
      opt.value = '';
      invoiceSelect.append(opt);
      invoiceSelect.disabled = true;
      recordBtn.disabled = true;
      dateInput.value = new Date().toISOString().slice(0, 10);
      return;
    }
    invoiceSelect.disabled = false;
    recordBtn.disabled = false;
    for (const inv of candidates) {
      const amount = inv.paidAmount > 0 ? inv.paidAmount : inv.total;
      const label = `${inv.invoiceNumber} — ${inv.customerName} (${inv.currencySymbol}${amount.toFixed(2)} ${inv.currencyCode} · ${inv.paidStatus})`;
      const opt = createElement('option', undefined, label);
      opt.value = String(inv.id);
      invoiceSelect.append(opt);
    }
    if (previousId && candidates.some((i) => String(i.id) === previousId)) {
      invoiceSelect.value = previousId;
    }
    const selected = candidates.find((i) => String(i.id) === invoiceSelect.value) ?? candidates[0];
    if (selected) {
      dateInput.value = selected.invoiceDate || new Date().toISOString().slice(0, 10);
    }
  };

  const renderSummary = (snapshot: InvoiceShelfLiveSnapshot) => {
    summaryBox.replaceChildren();
    const { symbol, code } = snapshot.currency;
    const { summary } = snapshot;
    const head = createElement(
      'div',
      'ishelf-nimi-summary-head',
      `Live SQLite (${snapshot.companyName}): ${summary.invoiceCount} invoices · Outstanding ${symbol}${summary.totalOutstanding.toFixed(2)} ${code} · Overdue ${symbol}${summary.totalOverdue.toFixed(2)} (${summary.overdueCount})`,
    );
    summaryBox.append(head);

    const tags = createElement('div', 'ishelf-nimi-summary-tags');
    tags.append(
      createElement('span', 'ishelf-nimi-tag', `Collected: ${symbol}${summary.totalCollected.toFixed(2)} ${code}`),
      createElement('span', 'ishelf-nimi-tag', `Customers: ${summary.customerCount}`),
      createElement('span', 'ishelf-nimi-tag', `Paid: ${summary.paidCount}`),
      createElement('span', 'ishelf-nimi-tag', `Drafts: ${summary.draftCount}`),
    );
    summaryBox.append(tags);
    populateInvoiceSelect(snapshot);
  };

  const populateTargets = (targets: readonly EzBookkeepingTargetSummary[]) => {
    const prev = targetSelect.value;
    targetSelect.replaceChildren();
    const autoOpt = createElement('option', undefined, 'Auto-select connected ezBookkeeping ledger');
    autoOpt.value = '';
    targetSelect.append(autoOpt);
    for (const target of targets) {
      const statusLabel = !target.available
        ? ' (offline)'
        : target.canRecord
          ? ''
          : ' (permission required)';
      const opt = createElement('option', undefined, `${target.displayName}${statusLabel}`);
      opt.value = target.targetRef;
      targetSelect.append(opt);
    }
    if (prev && targets.some((t) => t.targetRef === prev)) {
      targetSelect.value = prev;
      boundLedgerTargetRef = prev;
    } else if (targets.length === 1 && targets[0]) {
      targetSelect.value = targets[0].targetRef;
      boundLedgerTargetRef = targets[0].targetRef;
    } else {
      targetSelect.value = '';
      boundLedgerTargetRef = undefined;
    }
  };

  const loadSnapshot = async () => {
    summaryBox.textContent = 'Reading live invoices & customers from InvoiceShelf SQLite...';
    try {
      latestSnapshot = await fetchLiveInvoiceShelfSnapshot();
      renderSummary(latestSnapshot);
    } catch (error) {
      summaryBox.textContent = error instanceof Error ? error.message : 'Unable to read InvoiceShelf SQLite records.';
    }
  };

  const openDrawer = () => {
    syncThemeClass();
    backdrop.hidden = false;
    setNotice(null);
    void loadSnapshot();
    promptInput.focus();
  };

  const closeDrawer = () => {
    activeAbort?.abort();
    activeAbort = null;
    backdrop.hidden = true;
  };

  fab.addEventListener('click', openDrawer);
  closeBtn.addEventListener('click', closeDrawer);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      closeDrawer();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.altKey && (event.key === 'i' || event.key === 'I')) {
      event.preventDefault();
      if (backdrop.hidden) openDrawer();
      else closeDrawer();
    } else if (event.key === 'Escape' && !backdrop.hidden) {
      closeDrawer();
    }
  });

  invoiceSelect.addEventListener('change', () => {
    const selected = latestSnapshot?.invoices.find((i) => String(i.id) === invoiceSelect.value);
    if (selected?.invoiceDate) {
      dateInput.value = selected.invoiceDate;
    }
  });

  targetSelect.addEventListener('change', () => {
    boundLedgerTargetRef = targetSelect.value ? targetSelect.value : undefined;
  });

  refreshBtn.addEventListener('click', () => {
    void loadSnapshot();
  });

  cancelBtn.addEventListener('click', () => {
    activeAbort?.abort();
  });

  const resetPrivateNimiState = () => {
    accountEpoch += 1;
    activeAbort?.abort();
    activeAbort = null;
    activeDiscoverAbort?.abort();
    activeDiscoverAbort = null;
    activeRecordAbort?.abort();
    activeRecordAbort = null;
    runBtn.disabled = false;
    cancelBtn.hidden = true;
    discoverBtn.disabled = false;
    recordBtn.disabled = invoiceSelect.disabled;
    outputBox.textContent = '';
    outputBox.hidden = true;
    setNotice(null);
    boundLedgerTargetRef = undefined;
    populateTargets([]);
    ledgerStatus.textContent = '';
  };

  const detachScopeLifecycle = attachInvoiceShelfScopeLifecycle(shell ?? document, {
    getSnapshot: () => getNimiShell(document)?.snapshot ?? shell?.snapshot ?? null,
    onAccountReset: () => {
      // Isolates private AI output & ezBookkeeping target binding on revocation/sign-out/account switch
      // while preserving InvoiceShelf's local SQLite billing records and drafts untouched.
      resetPrivateNimiState();
    },
  });

  window.addEventListener(
    'pagehide',
    () => {
      detachScopeLifecycle();
      activeAbort?.abort();
      activeAbort = null;
      activeDiscoverAbort?.abort();
      activeDiscoverAbort = null;
      activeRecordAbort?.abort();
      activeRecordAbort = null;
    },
    { once: true },
  );

  runBtn.addEventListener('click', async () => {
    if (activeAbort) return;
    const runEpoch = accountEpoch;
    setNotice(null);
    if (!latestSnapshot) {
      await loadSnapshot();
    }
    if (runEpoch !== accountEpoch) {
      return;
    }
    if (!latestSnapshot) {
      setNotice('Could not read live InvoiceShelf SQLite records.', true);
      return;
    }

    const controller = new AbortController();
    activeAbort = controller;
    runBtn.disabled = true;
    cancelBtn.hidden = false;
    outputBox.hidden = false;
    outputBox.textContent = 'Running Billing Copilot via Nimi Runtime...';

    try {
      const result = await runBillingCopilotStream({
        mode: activeMode,
        prompt: promptInput.value,
        snapshot: latestSnapshot,
        signal: controller.signal,
        onDelta: (text) => {
          if (runEpoch !== accountEpoch || controller.signal.aborted) return;
          outputBox.textContent = text;
        },
      });

      if (runEpoch !== accountEpoch) {
        return;
      }

      if (result.status === 'completed') {
        outputBox.textContent = result.text;
      } else if (result.status === 'connection-required') {
        outputBox.hidden = true;
        setNotice(
          'Configure the AI Billing Copilot model in Nimi Center to draft line items, overdue emails, or aging summaries. Your local InvoiceShelf SQLite workspace stays untouched.',
        );
      } else if (result.status === 'canceled') {
        setNotice('Generation canceled.');
      } else {
        setNotice(result.message, true);
      }
    } catch (error) {
      if (runEpoch !== accountEpoch) {
        return;
      }
      setNotice(error instanceof Error ? error.message : 'AI Billing Copilot failed.', true);
    } finally {
      if (activeAbort === controller) {
        activeAbort = null;
      }
      if (runEpoch === accountEpoch) {
        runBtn.disabled = false;
        cancelBtn.hidden = true;
      }
    }
  });

  discoverBtn.addEventListener('click', async () => {
    if (activeDiscoverAbort) return;
    const runEpoch = accountEpoch;
    const controller = new AbortController();
    activeDiscoverAbort = controller;
    discoverBtn.disabled = true;
    ledgerStatus.textContent = 'Checking connected ezBookkeeping ledgers...';
    try {
      const resp = await listEzBookkeepingTargets({ signal: controller.signal });
      if (runEpoch !== accountEpoch || controller.signal.aborted) {
        return;
      }
      if (!resp.ok) {
        ledgerStatus.textContent = resp.message;
        return;
      }
      populateTargets(resp.targets);
      ledgerStatus.textContent = resp.targets.length > 0
        ? `Found ${resp.targets.length} ezBookkeeping ledger target(s).`
        : 'No ezBookkeeping ledger is currently open in Nimi.';
    } catch (error) {
      if (runEpoch !== accountEpoch || controller.signal.aborted) {
        return;
      }
      ledgerStatus.textContent = error instanceof Error ? error.message : 'Could not query ezBookkeeping targets.';
    } finally {
      if (activeDiscoverAbort === controller) {
        activeDiscoverAbort = null;
      }
      if (runEpoch === accountEpoch) {
        discoverBtn.disabled = false;
      }
    }
  });

  recordBtn.addEventListener('click', async () => {
    if (activeRecordAbort) return;
    const selected = latestSnapshot?.invoices.find((i) => String(i.id) === invoiceSelect.value);
    if (!selected) {
      ledgerStatus.textContent = 'Select an invoice first.';
      return;
    }
    const runEpoch = accountEpoch;
    const controller = new AbortController();
    activeRecordAbort = controller;
    recordBtn.disabled = true;
    ledgerStatus.textContent = `Recording ${selected.invoiceNumber} income in ezBookkeeping...`;
    try {
      const outcome = await recordInvoiceIncomeInEzBookkeeping({
        invoice: selected,
        date: dateInput.value || selected.invoiceDate,
        signal: controller.signal,
        ...(boundLedgerTargetRef !== undefined ? { preferredTargetRef: boundLedgerTargetRef } : {}),
      });
      if (runEpoch !== accountEpoch || controller.signal.aborted) {
        return;
      }
      if (outcome.status === 'completed') {
        boundLedgerTargetRef = outcome.targetRef;
        ledgerStatus.textContent = `Recorded ${outcome.entry.amount.toFixed(2)} ${outcome.entry.currency} income in ${outcome.entry.accountName || 'ezBookkeeping'}.`;
      } else if (outcome.status === 'connection-required') {
        ledgerStatus.textContent = 'Connect to Nimi Home to record invoice income in ezBookkeeping.';
      } else {
        ledgerStatus.textContent = outcome.message;
      }
    } catch (error) {
      if (runEpoch !== accountEpoch || controller.signal.aborted) {
        return;
      }
      ledgerStatus.textContent = error instanceof Error ? error.message : 'Could not record in ezBookkeeping.';
    } finally {
      if (activeRecordAbort === controller) {
        activeRecordAbort = null;
      }
      if (runEpoch === accountEpoch) {
        recordBtn.disabled = false;
      }
    }
  });
}

function boot(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || window.self !== window.top) {
    return;
  }
  const shell = initNimiShellForInvoiceShelf();
  if (!isEmbeddedOrAuthPage()) {
    mountBillingCopilotDrawer(shell);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
