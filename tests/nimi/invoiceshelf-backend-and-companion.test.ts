import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  InvoiceShelfBackend,
  buildPhpIniContent,
  renderBackendErrorPageHtml,
  resolvePhpBinaryPath,
  resolveStaticFileInside,
} from '../../src-electron/backend.js';
import {
  BILLING_OPERATIONS,
  BillingCompanion,
  INVOICESHELF_BILLING_INTEGRATION_ID,
  type BillingIntegrationClient,
} from '../../src-electron/billing-companion.js';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testDir, '..', '..');

function isoDaysAgo(days: number): string {
  const target = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return target.toISOString().slice(0, 10);
}

function isoDaysFromNow(days: number): string {
  const target = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return target.toISOString().slice(0, 10);
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

class CookieJar {
  private readonly cookies = new Map<string, string>();

  ingest(resp: Response): void {
    const raw = typeof resp.headers.getSetCookie === 'function' ? resp.headers.getSetCookie() : [];
    for (const line of raw) {
      const pair = line.split(';', 1)[0]?.trim() || '';
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (name) {
        this.cookies.set(name, value);
      }
    }
  }

  header(): string {
    return Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
  }

  xsrfToken(): string {
    const raw = this.cookies.get('XSRF-TOKEN') || '';
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  has(name: string): boolean {
    return this.cookies.has(name);
  }
}

describe('Real Upstream InvoiceShelf PHP 8.5 + Laravel + SQLite Engine & BillingCompanion', () => {
  let tempUserDataDir: string;
  let backend: InvoiceShelfBackend | undefined;
  let readyPort: number;
  let firstPid: number;
  let restartedPid: number;
  let dbPath: string;
  let companyId: number;

  beforeAll(async () => {
    tempUserDataDir = await mkdtemp(path.join(os.tmpdir(), 'invoiceshelf-nimi-test-'));
    backend = new InvoiceShelfBackend({
      appRoot,
      userDataDir: tempUserDataDir,
      packaged: false,
      rendererOrigin: 'https://invoiceshelf.invalid',
      injectNimiOverlay: true,
      autoSetupLocalUser: true,
      autoLoginLocalUser: true,
    });
    const state = await backend.waitForReady();
    readyPort = state.port;
    firstPid = state.pid;
    dbPath = state.dbPath;
    companyId = state.companyId;
  });

  afterAll(async () => {
    if (backend) {
      await backend.stopAndWait();
      backend = undefined;
    }
    // Verify zero orphan php.exe processes from either launch
    if (firstPid > 0) {
      expect(isProcessAlive(firstPid)).toBe(false);
    }
    if (restartedPid > 0) {
      expect(isProcessAlive(restartedPid)).toBe(false);
    }
    if (tempUserDataDir) {
      await rm(tempUserDataDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('starts real upstream InvoiceShelf PHP 8.5 + Laravel + SQLite, enforces host-key & sensitive-path gates, serves real HTML UI & Vite bundle', async () => {
    expect(existsSync(dbPath)).toBe(true);
    expect(firstPid).toBeGreaterThan(0);
    expect(companyId).toBeGreaterThan(0);

    // 1. Unauthenticated loopback caller (missing x-nimi-host-key) is rejected with 403
    const unauthorized = await fetch(`http://127.0.0.1:${readyPort}/_nimi/api/health`);
    expect(unauthorized.status).toBe(403);

    // 2. Health endpoint proves real PHP 8.5 + SQLite + InvoiceShelf 3.x
    const healthResp = await backend!.apiRequest('/_nimi/api/health');
    expect(healthResp.status).toBe(200);
    const health = (await healthResp.json()) as {
      ok: boolean;
      invoiceshelf_version: string;
      php_version: string;
      sqlite_version: string;
      user_count: number;
    };
    expect(health.ok).toBe(true);
    expect(health.invoiceshelf_version).toMatch(/^3\./u);
    expect(health.php_version).toMatch(/^8\.\d+\./u);
    expect(health.sqlite_version).toMatch(/^3\./u);
    expect(health.user_count).toBeGreaterThanOrEqual(1);

    // 3. Sensitive files must NEVER be exposed over HTTP even with a valid host key
    for (const blockedPath of ['/.env', '/database.sqlite', '/php.ini', '/vendor/autoload.php', '/bootstrap/app.php']) {
      const blockedResp = await backend!.apiRequest(blockedPath);
      expect(blockedResp.status).toBe(403);
    }

    // 4. Desktop auto-login on GET / sets real Laravel session + XSRF-TOKEN cookies and redirects to /admin/dashboard
    const jar = new CookieJar();
    const rootResp = await backend!.apiRequest('/', '', {
      headers: {
        'x-nimi-forwarded-host': 'invoiceshelf.invalid',
        'x-forwarded-host': 'invoiceshelf.invalid',
        'x-forwarded-proto': 'https',
      },
    });
    expect(rootResp.status).toBe(302);
    expect(rootResp.headers.get('location')).toContain('/admin/dashboard');
    jar.ingest(rootResp);
    expect(jar.has('XSRF-TOKEN')).toBe(true);
    expect(jar.header()).toContain('_session=');

    // 5. Real Laravel Blade + Vue SPA HTML renders 200 OK with real Vite build assets and Nimi overlay injection
    const dashboardResp = await backend!.apiRequest('/admin/dashboard', '', {
      headers: {
        cookie: jar.header(),
        'x-nimi-forwarded-host': 'invoiceshelf.invalid',
        'x-forwarded-host': 'invoiceshelf.invalid',
        'x-forwarded-proto': 'https',
      },
    });
    expect(dashboardResp.status).toBe(200);
    const html = await dashboardResp.text();
    expect(html).toContain('csrf-token');
    expect(html).toContain('/build/assets/');
    expect(html).toContain('/_nimi/nimi-overlay.css');
    expect(html).toContain('/_nimi/nimi-overlay.js');

    // 6. Verify real Vite JS asset referenced in HTML loads 200 OK
    const assetMatch = /\/build\/assets\/[^"']+\.js/u.exec(html);
    expect(assetMatch?.[0]).toBeTruthy();
    const assetResp = await backend!.apiRequest(assetMatch![0]);
    expect(assetResp.status).toBe(200);
    const assetBody = await assetResp.text();
    expect(assetBody.length).toBeGreaterThan(1000);
  });

  it('creates real customer, overdue invoice & paid invoice via Laravel API, persists across full PHP stop/restart (confirming PID exit), and serves BillingCompanion', async () => {
    const originHeaders = {
      'x-nimi-forwarded-host': 'invoiceshelf.invalid',
      'x-forwarded-host': 'invoiceshelf.invalid',
      'x-forwarded-proto': 'https',
      origin: 'https://invoiceshelf.invalid',
      referer: 'https://invoiceshelf.invalid/admin/dashboard',
      accept: 'application/json',
      'x-requested-with': 'XMLHttpRequest',
    };

    const establishSession = async (activeBackend: InvoiceShelfBackend): Promise<CookieJar> => {
      const jar = new CookieJar();
      const loginBootstrap = await activeBackend.apiRequest('/', '', { headers: originHeaders });
      expect(loginBootstrap.status).toBe(302);
      jar.ingest(loginBootstrap);
      const csrfResp = await activeBackend.apiRequest('/sanctum/csrf-cookie', '', {
        headers: { ...originHeaders, cookie: jar.header() },
      });
      expect(csrfResp.status).toBe(204);
      jar.ingest(csrfResp);
      expect(jar.xsrfToken().length).toBeGreaterThan(10);
      return jar;
    };

    const jar1 = await establishSession(backend!);
    const authedHeaders = (jar: CookieJar) => ({
      ...originHeaders,
      cookie: jar.header(),
      'x-xsrf-token': jar.xsrfToken(),
      company: String(companyId),
    });

    // 1. Query the live company currency from /_nimi/api/billing-snapshot and create a real customer via Laravel POST /api/v1/customers
    const initialSnapResp = await backend!.apiRequest('/_nimi/api/billing-snapshot', '', {
      headers: { 'x-nimi-companion': '1' },
    });
    expect(initialSnapResp.status).toBe(200);
    const initialSnap = (await initialSnapResp.json()) as { company: { currency: { id: number; code: string } } };
    const companyCurrencyId = initialSnap.company.currency.id;
    expect(companyCurrencyId).toBeGreaterThan(0);

    const createCustResp = await backend!.apiRequest('/api/v1/customers', '', {
      method: 'POST',
      headers: authedHeaders(jar1),
      body: JSON.stringify({
        name: 'Northwind Design Studio',
        company_name: 'Northwind Design LLC',
        email: 'billing@northwind.example',
        currency_id: companyCurrencyId,
        enable_portal: false,
      }),
    });
    expect([200, 201]).toContain(createCustResp.status);
    const createdCust = (await createCustResp.json()) as { data: { id: number; name: string } };
    const customerId = createdCust.data.id;
    expect(customerId).toBeGreaterThan(0);
    expect(createdCust.data.name).toBe('Northwind Design Studio');

    // 2. Create an overdue SENT invoice (INV-000001, $1,250.00 due 15 days ago)
    const overdueIssue = isoDaysAgo(45);
    const overdueDue = isoDaysAgo(15);
    const createInv1Resp = await backend!.apiRequest('/api/v1/invoices', '', {
      method: 'POST',
      headers: authedHeaders(jar1),
      body: JSON.stringify({
        invoice_date: overdueIssue,
        due_date: overdueDue,
        customer_id: customerId,
        invoice_number: 'INV-000001',
        discount: 0,
        discount_val: 0,
        discount_type: 'fixed',
        sub_total: 125000,
        total: 125000,
        tax: 0,
        template_name: 'invoice1',
        items: [
          {
            name: 'Platform Architecture Audit',
            description: 'End-to-end systems review',
            quantity: 10,
            price: 12500,
            discount: 0,
            discount_val: 0,
            discount_type: 'fixed',
            tax: 0,
            total: 125000,
          },
        ],
      }),
    });
    expect([200, 201]).toContain(createInv1Resp.status);
    const inv1 = (await createInv1Resp.json()) as { data: { id: number; invoice_number: string; total: number } };
    expect(inv1.data.invoice_number).toBe('INV-000001');

    // Mark INV-000001 as SENT so it enters receivables aging as overdue
    const markSentResp = await backend!.apiRequest(`/api/v1/invoices/${inv1.data.id}/status`, '', {
      method: 'POST',
      headers: authedHeaders(jar1),
      body: JSON.stringify({ status: 'SENT' }),
    });
    expect(markSentResp.status).toBe(200);

    // 3. Create a second invoice (INV-000002, $2,400.00) and record full payment via POST /api/v1/payments
    const createInv2Resp = await backend!.apiRequest('/api/v1/invoices', '', {
      method: 'POST',
      headers: authedHeaders(jar1),
      body: JSON.stringify({
        invoice_date: isoDaysAgo(5),
        due_date: isoDaysFromNow(15),
        customer_id: customerId,
        invoice_number: 'INV-000002',
        discount: 0,
        discount_val: 0,
        discount_type: 'fixed',
        sub_total: 240000,
        total: 240000,
        tax: 0,
        template_name: 'invoice1',
        items: [
          {
            name: 'Frontend Delivery Sprint',
            description: 'Vue 3 milestone',
            quantity: 16,
            price: 15000,
            discount: 0,
            discount_val: 0,
            discount_type: 'fixed',
            tax: 0,
            total: 240000,
          },
        ],
      }),
    });
    expect([200, 201]).toContain(createInv2Resp.status);
    const inv2 = (await createInv2Resp.json()) as { data: { id: number; invoice_number: string } };

    // Mark INV-000002 as SENT before allocating payment (InvoiceShelf refuses payment allocation on drafts)
    const markInv2SentResp = await backend!.apiRequest(`/api/v1/invoices/${inv2.data.id}/status`, '', {
      method: 'POST',
      headers: authedHeaders(jar1),
      body: JSON.stringify({ status: 'SENT' }),
    });
    expect(markInv2SentResp.status).toBe(200);

    const payResp = await backend!.apiRequest('/api/v1/payments', '', {
      method: 'POST',
      headers: authedHeaders(jar1),
      body: JSON.stringify({
        payment_date: isoDaysAgo(2),
        customer_id: customerId,
        amount: 240000,
        payment_number: 'PAY-000001',
        allocations: [{ invoice_id: inv2.data.id, amount: 240000 }],
      }),
    });
    expect([200, 201]).toContain(payResp.status);

    // 4. STOP the PHP server completely and CONFIRM the original PHP PID has EXITED!
    expect(isProcessAlive(firstPid)).toBe(true);
    await backend!.stopAndWait();
    expect(isProcessAlive(firstPid)).toBe(false);

    // 5. RESTART a brand-new PHP server against the EXACT SAME userDataDir / database.sqlite
    backend = new InvoiceShelfBackend({
      appRoot,
      userDataDir: tempUserDataDir,
      packaged: false,
      rendererOrigin: 'https://invoiceshelf.invalid',
      injectNimiOverlay: true,
      autoSetupLocalUser: true,
      autoLoginLocalUser: true,
    });
    const restarted = await backend.waitForReady();
    restartedPid = restarted.pid;
    expect(restartedPid).toBeGreaterThan(0);
    expect(restartedPid).not.toBe(firstPid);
    expect(restarted.dbPath).toBe(dbPath);
    expect(restarted.systemInfo.customer_count).toBe(1);
    expect(restarted.systemInfo.invoice_count).toBe(2);
    expect(restarted.systemInfo.payment_count).toBe(1);

    // 6. Verify customer & invoices persisted on disk through real Laravel API after restart!
    const jar2 = await establishSession(backend);
    const listCustResp = await backend.apiRequest('/api/v1/customers', '', {
      headers: authedHeaders(jar2),
    });
    expect(listCustResp.status).toBe(200);
    const custList = (await listCustResp.json()) as { data: Array<{ name: string; email: string }> };
    expect(custList.data.some((c) => c.name === 'Northwind Design Studio' && c.email === 'billing@northwind.example')).toBe(true);

    const listInvResp = await backend.apiRequest('/api/v1/invoices', '', {
      headers: authedHeaders(jar2),
    });
    expect(listInvResp.status).toBe(200);
    const invList = (await listInvResp.json()) as {
      data: Array<{ invoice_number: string; total: number; paid_status: string }>;
    };
    expect(invList.data.some((i) => i.invoice_number === 'INV-000001' && i.paid_status === 'UNPAID')).toBe(true);
    expect(invList.data.some((i) => i.invoice_number === 'INV-000002' && i.paid_status === 'PAID')).toBe(true);

    // 7. Exercise BillingCompanion (integration.provide) against the live restarted SQLite backend
    const mockIntegration: BillingIntegrationClient = {
      registerProvider: vi.fn(),
      pollProvider: vi.fn(),
      completeProvider: vi.fn(),
      unregisterProvider: vi.fn(),
    };
    const companion = new BillingCompanion(mockIntegration, backend);
    const signal = new AbortController().signal;

    const allListed = (await companion.executeOperation(
      'billing.list_invoices',
      JSON.stringify({ limit: 50 }),
      signal,
    )) as {
      count: number;
      invoices: Array<{ invoice_number: string; customer_name: string; total: number; due_amount: number; paid_status: string; is_overdue: boolean }>;
    };
    expect(allListed.count).toBe(2);
    expect(allListed.invoices.some((i) => i.invoice_number === 'INV-000001' && i.total === 1250 && i.due_amount === 1250 && i.is_overdue)).toBe(true);
    expect(allListed.invoices.some((i) => i.invoice_number === 'INV-000002' && i.total === 2400 && i.due_amount === 0 && i.paid_status === 'PAID')).toBe(true);

    const overdueOnly = (await companion.executeOperation(
      'billing.list_invoices',
      JSON.stringify({ overdue_only: true, customer_name: 'northwind' }),
      signal,
    )) as { count: number; invoices: Array<{ invoice_number: string; days_overdue: number }> };
    expect(overdueOnly.count).toBe(1);
    expect(overdueOnly.invoices[0]?.invoice_number).toBe('INV-000001');
    expect(overdueOnly.invoices[0]?.days_overdue).toBeGreaterThanOrEqual(14);

    const aging = (await companion.executeOperation(
      'billing.aging_summary',
      JSON.stringify({}),
      signal,
    )) as {
      counts: { total: number; paid: number; overdue: number };
      totals: { invoiced: number; collected: number; outstanding: number; overdue: number };
      buckets: { current: number; days_1_30: number; days_31_60: number; days_61_90: number; days_90_plus: number };
      top_overdue: Array<{ invoice_number: string }>;
    };
    expect(aging.counts.total).toBe(2);
    expect(aging.counts.paid).toBe(1);
    expect(aging.counts.overdue).toBe(1);
    expect(aging.totals.invoiced).toBe(3650);
    expect(aging.totals.collected).toBe(2400);
    expect(aging.totals.outstanding).toBe(1250);
    expect(aging.totals.overdue).toBe(1250);
    expect(aging.buckets.days_1_30).toBe(1250);
    expect(aging.top_overdue[0]?.invoice_number).toBe('INV-000001');

    // 8. Fail-closed input validation guards on BillingCompanion
    await expect(
      companion.executeOperation('billing.list_invoices', JSON.stringify({ status: 'BOGUS' }), signal),
    ).rejects.toThrow('INVOICESHELF_INVALID_INPUT');
    await expect(
      companion.executeOperation('billing.list_invoices', JSON.stringify({ limit: 0 }), signal),
    ).rejects.toThrow('INVOICESHELF_INVALID_INPUT');
    await expect(
      companion.executeOperation('billing.list_invoices', JSON.stringify({ unknown: 1 }), signal),
    ).rejects.toThrow('INVOICESHELF_INVALID_INPUT');
    await expect(
      companion.executeOperation('billing.aging_summary', JSON.stringify({ as_of: 'bad-date' }), signal),
    ).rejects.toThrow('INVOICESHELF_INVALID_INPUT');
    await expect(
      companion.executeOperation('billing.aging_summary', 'not-json', signal),
    ).rejects.toThrow('INVOICESHELF_INVALID_INPUT');
  });

  it('registers io.github.nimiplatform.invoiceshelf.billing.v1 with retryPolicy none, dispatches live poll calls, and unregisters cleanly', async () => {
    const registerProvider = vi.fn().mockResolvedValue({ targetRef: 'target:invoiceshelf-billing-1' });
    const unregisterProvider = vi.fn().mockResolvedValue({});
    let resolveCompleted!: () => void;
    const completedPromise = new Promise<void>((resolve) => {
      resolveCompleted = resolve;
    });
    const completeProvider = vi.fn().mockImplementation(async () => {
      resolveCompleted();
      return {};
    });
    let pollCount = 0;

    const integration: BillingIntegrationClient = {
      registerProvider,
      unregisterProvider,
      completeProvider,
      pollProvider: vi.fn().mockImplementation(async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return {
            calls: [
              {
                callId: 'call-aging-1',
                targetRef: 'target:invoiceshelf-billing-1',
                consumerRef: 'consumer:ezbookkeeping',
                operation: 'billing.aging_summary',
                inputJson: JSON.stringify({}),
              },
            ],
            canceledCallIds: [],
          };
        }
        await completedPromise;
        companion.stop();
        return { calls: [], canceledCallIds: [] };
      }),
    };

    const companion = new BillingCompanion(integration, backend!);
    await companion.serve();

    expect(registerProvider).toHaveBeenCalledTimes(1);
    const registerArg = registerProvider.mock.calls[0]?.[0];
    expect(registerArg.integrationId).toBe(INVOICESHELF_BILLING_INTEGRATION_ID);
    expect(BILLING_OPERATIONS.every((op) => op.retryPolicy === 'none' && op.supportsCancel === false)).toBe(true);
    expect(completeProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'call-aging-1',
        errorCode: '',
      }),
    );
    const completedPayload = JSON.parse(completeProvider.mock.calls[0]?.[0]?.resultJson ?? '{}') as {
      totals?: { overdue?: number };
    };
    expect(completedPayload.totals?.overdue).toBe(1250);
    expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target:invoiceshelf-billing-1' });
  });

  it('creates a draft invoice with tax calculation for a synthetic customer, renders a real local PDF preview, and keeps email delivery local-only', async () => {
    const envText = await readFile(path.join(tempUserDataDir, 'invoiceshelf-data', '.env'), 'utf8');
    expect(envText).toContain('MAIL_MAILER=log');
    expect(envText).toContain('DOMPDF_ENABLE_REMOTE=false');
    expect(envText).toContain('INVOICESHELF_ANNOUNCEMENTS_FEED=false');

    const originHeaders = {
      'x-nimi-forwarded-host': 'invoiceshelf.invalid',
      'x-forwarded-host': 'invoiceshelf.invalid',
      'x-forwarded-proto': 'https',
      origin: 'https://invoiceshelf.invalid',
      referer: 'https://invoiceshelf.invalid/admin/dashboard',
      accept: 'application/json',
      'x-requested-with': 'XMLHttpRequest',
    };

    const jar = new CookieJar();
    const loginBootstrap = await backend!.apiRequest('/', '', { headers: originHeaders });
    expect(loginBootstrap.status).toBe(302);
    jar.ingest(loginBootstrap);
    const csrfResp = await backend!.apiRequest('/sanctum/csrf-cookie', '', {
      headers: { ...originHeaders, cookie: jar.header() },
    });
    expect(csrfResp.status).toBe(204);
    jar.ingest(csrfResp);

    const authedHeaders = {
      ...originHeaders,
      cookie: jar.header(),
      'x-xsrf-token': jar.xsrfToken(),
      company: String(companyId),
    };

    // 1. Create a 10% sales tax type
    const taxTypeResp = await backend!.apiRequest('/api/v1/tax-types', '', {
      method: 'POST',
      headers: authedHeaders,
      body: JSON.stringify({
        name: 'Synthetic VAT 10%',
        calculation_type: 'percentage',
        percent: 10,
        compound_tax: false,
      }),
    });
    expect([200, 201]).toContain(taxTypeResp.status);
    const taxTypePayload = (await taxTypeResp.json()) as { data: { id: number; name: string; percent: number } };
    const taxTypeId = taxTypePayload.data.id;
    expect(taxTypeId).toBeGreaterThan(0);

    // 2. Reuse our synthetic @example customer from SQLite
    const custResp = await backend!.apiRequest('/api/v1/customers', '', { headers: authedHeaders });
    expect(custResp.status).toBe(200);
    const custList = (await custResp.json()) as { data: Array<{ id: number; email: string }> };
    const syntheticCustomer = custList.data.find((c) => c.email === 'billing@northwind.example');
    expect(syntheticCustomer).toBeDefined();

    // 3. Create a DRAFT invoice with 10% tax (never sent externally) and verify server tax arithmetic
    const draftResp = await backend!.apiRequest('/api/v1/invoices', '', {
      method: 'POST',
      headers: authedHeaders,
      body: JSON.stringify({
        invoice_date: isoDaysAgo(1),
        due_date: isoDaysFromNow(14),
        customer_id: syntheticCustomer!.id,
        invoice_number: 'INV-DRAFT-001',
        discount: 0,
        discount_val: 0,
        discount_type: 'fixed',
        tax_per_item: 'NO',
        sub_total: 100000,
        tax: 10000,
        total: 110000,
        template_name: 'invoice1',
        taxes: [
          {
            tax_type_id: taxTypeId,
            name: 'Synthetic VAT 10%',
            percent: 10,
            compound_tax: false,
            amount: 10000,
          },
        ],
        items: [
          {
            name: 'Synthetic Taxed Consulting',
            description: 'Local-only draft calculation check',
            quantity: 4,
            price: 25000,
            discount: 0,
            discount_val: 0,
            discount_type: 'fixed',
            tax: 0,
            total: 100000,
          },
        ],
      }),
    });
    expect([200, 201]).toContain(draftResp.status);
    const draft = (await draftResp.json()) as {
      data: {
        id: number;
        invoice_number: string;
        status: string;
        sub_total: number;
        tax: number;
        total: number;
        unique_hash: string;
      };
    };
    expect(draft.data.invoice_number).toBe('INV-DRAFT-001');
    expect(draft.data.status).toBe('DRAFT');
    expect(draft.data.sub_total).toBe(100000);
    expect(draft.data.tax).toBe(10000);
    expect(draft.data.total).toBe(110000);
    expect(draft.data.unique_hash).toBeTruthy();

    // 4. Render real local DomPDF preview of the draft invoice
    const pdfResp = await backend!.apiRequest(`/invoices/pdf/${draft.data.unique_hash}`, '', {
      headers: {
        'x-nimi-forwarded-host': 'invoiceshelf.invalid',
        'x-forwarded-host': 'invoiceshelf.invalid',
        'x-forwarded-proto': 'https',
        cookie: jar.header(),
      },
    });
    expect(pdfResp.status).toBe(200);
    expect(pdfResp.headers.get('content-type') || '').toContain('application/pdf');
    const pdfBytes = Buffer.from(await pdfResp.arrayBuffer());
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBytes.length).toBeGreaterThan(1000);
  });

  it('blocks path traversal, backslash escape, Windows ADS, and direct PHP/private-data leaks in invoiceshelf-router.php', async () => {
    for (const badPath of [
      '/..%5ccomposer.json',
      '/%5c..%5ccomposer.json',
      '/build%2f..%2f..%2fcomposer.json',
      '/build/app.css::$DATA',
    ]) {
      const resp = await backend!.apiRequest(badPath);
      expect(resp.status).toBe(400);
      const body = await resp.text();
      expect(body).not.toContain('invoiceshelf/invoiceshelf');
      expect(body).not.toContain('<?php');
    }

    for (const collapsedPath of ['/../composer.json', '/%2e%2e/composer.json']) {
      const resp = await backend!.apiRequest(collapsedPath);
      expect([400, 403, 404]).toContain(resp.status);
      expect(await resp.text()).not.toContain('invoiceshelf/invoiceshelf');
    }

    for (const blockedPhpPath of ['/index.php', '/index.php.', '/index.php%20', '/.env.', '/.htaccess']) {
      const resp = await backend!.apiRequest(blockedPhpPath);
      expect(resp.status).toBe(403);
      const body = await resp.text();
      expect(body).not.toContain('<?php');
      expect(body).not.toContain('APP_KEY=');
    }
  });
});

describe('Packaging, Path Containment, Startup Error UX, and Session Invalidation Guards', () => {
  it('fails closed when packaged PHP binary or required Windows extension DLLs are missing', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'invoiceshelf-pkg-guard-'));
    try {
      expect(() => resolvePhpBinaryPath(appRoot, true, undefined, tempDir)).toThrow(
        /Bundled InvoiceShelf PHP runtime was not found/u,
      );
      expect(() => resolvePhpBinaryPath(appRoot, false, path.join(tempDir, 'missing-php.exe'))).toThrow(
        /Configured InvoiceShelf PHP binary was not found/u,
      );

      const fakePhpDir = path.join(tempDir, 'php');
      const fakeExtDir = path.join(fakePhpDir, 'ext');
      await mkdir(fakeExtDir, { recursive: true });
      const fakePhpExe = path.join(fakePhpDir, 'php.exe');
      await writeFile(fakePhpExe, 'stub', 'utf8');
      await writeFile(path.join(fakeExtDir, 'php_pdo_sqlite.dll'), 'stub', 'utf8');

      expect(() => buildPhpIniContent(fakePhpExe, tempDir, { packaged: true })).toThrow(
        /missing required extension DLL\(s\).*php_fileinfo\.dll/u,
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects missing Composer packages and missing PHP binaries with actionable startup errors and renders an escaped zero-JS error page', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'invoiceshelf-err-ux-'));
    try {
      const missingComposerBackend = new InvoiceShelfBackend({
        appRoot: tempDir,
        userDataDir: tempDir,
        packaged: false,
      });
      await expect(missingComposerBackend.waitForReady()).rejects.toThrow(
        /vendor[\\/]autoload\.php.*build:invoiceshelf-runtime/u,
      );
      missingComposerBackend.stop();

      const missingPhpBackend = new InvoiceShelfBackend({
        appRoot,
        userDataDir: tempDir,
        packaged: false,
        phpBin: path.join(tempDir, 'nope-php.exe'),
      });
      await expect(missingPhpBackend.waitForReady()).rejects.toThrow(
        /Configured InvoiceShelf PHP binary was not found/u,
      );
      missingPhpBackend.stop();

      const html = renderBackendErrorPageHtml({
        message: '<script>alert("xss")</script> Missing php_sodium.dll',
        logPath: 'C:\\Users\\demo\\invoiceshelf-data\\php-errors.log',
      });
      expect(html).toContain('role="alert"');
      expect(html).toContain('action="/_nimi/retry-backend"');
      expect(html).toContain('Retry Startup');
      expect(html).toContain('database.sqlite');
      expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; Missing php_sodium.dll');
      expect(html).not.toContain('<script>');
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('enforces canonical static file containment and blocks traversal, PHP files, dotfiles, Windows ADS, and symlink escapes', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'invoiceshelf-static-guard-'));
    try {
      const publicDir = path.join(tempDir, 'public');
      const secretDir = path.join(tempDir, 'invoiceshelf-data');
      await mkdir(path.join(publicDir, 'build', 'assets'), { recursive: true });
      await mkdir(secretDir, { recursive: true });
      const cssFile = path.join(publicDir, 'build', 'assets', 'app.css');
      const phpFile = path.join(publicDir, 'index.php');
      const dotFile = path.join(publicDir, '.htaccess');
      const secretDb = path.join(secretDir, 'database.sqlite');
      await writeFile(cssFile, 'body {}', 'utf8');
      await writeFile(phpFile, '<?php echo 1;', 'utf8');
      await writeFile(dotFile, 'Deny from all', 'utf8');
      await writeFile(secretDb, 'sqlite-secret', 'utf8');

      expect(resolveStaticFileInside(publicDir, '/build/assets/app.css')).toBeTruthy();
      expect(resolveStaticFileInside(publicDir, '/../invoiceshelf-data/database.sqlite')).toBeNull();
      expect(resolveStaticFileInside(publicDir, '/%2e%2e/invoiceshelf-data/database.sqlite')).toBeNull();
      expect(resolveStaticFileInside(publicDir, '/..\\invoiceshelf-data\\database.sqlite')).toBeNull();
      expect(resolveStaticFileInside(publicDir, '/index.php')).toBeNull();
      expect(resolveStaticFileInside(publicDir, '/index.php.')).toBeNull();
      expect(resolveStaticFileInside(publicDir, '/index.php%20')).toBeNull();
      expect(resolveStaticFileInside(publicDir, '/.htaccess')).toBeNull();
      expect(resolveStaticFileInside(publicDir, '/build/assets/app.css%00.png')).toBeNull();
      expect(resolveStaticFileInside(publicDir, '/build/assets/app.css::$DATA')).toBeNull();

      const linkPath = path.join(publicDir, 'build', 'assets', 'escape.css');
      let symlinkCreated = false;
      try {
        await symlink(secretDb, linkPath);
        symlinkCreated = true;
      } catch {
        // Windows without Developer Mode may disallow unprivileged file symlinks.
      }
      if (symlinkCreated) {
        expect(resolveStaticFileInside(publicDir, '/build/assets/escape.css')).toBeNull();
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('resets renderer unconditionally on session invalidation without relying on cause.retryable', async () => {
    const mainSource = await readFile(path.join(appRoot, 'src-electron', 'main.ts'), 'utf8');
    expect(mainSource).toContain('onSessionInvalidated: () => {');
    expect(mainSource).toContain('void resetAccountScopedRenderer();');
    expect(mainSource).not.toContain('retryable');
  });
});
