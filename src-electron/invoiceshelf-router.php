<?php

declare(strict_types=1);

error_reporting(E_ALL & ~E_DEPRECATED);
ini_set('display_errors', '0');

// Host-key gate: only the supervising Nimi Electron host (and its internal API calls)
// may talk to this loopback PHP server.
$expectedHostKey = getenv('INVOICESHELF_NIMI_HOST_KEY');
$actualHostKey = $_SERVER['HTTP_X_NIMI_HOST_KEY'] ?? '';
if (
    !is_string($expectedHostKey)
    || $expectedHostKey === ''
    || !is_string($actualHostKey)
    || !hash_equals($expectedHostKey, $actualHostKey)
) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Forbidden';
    exit;
}

// Restore the Electron renderer origin so Laravel & Sanctum emit matching URLs and cookies.
$forwardedHost = $_SERVER['HTTP_X_NIMI_FORWARDED_HOST'] ?? '';
if (is_string($forwardedHost) && preg_match('/^[a-z0-9.\-:\[\]]+$/i', $forwardedHost) === 1) {
    $_SERVER['HTTP_HOST'] = $forwardedHost;
    $_SERVER['HTTP_X_FORWARDED_HOST'] = $forwardedHost;
    $hostParts = explode(':', $forwardedHost, 2);
    $_SERVER['SERVER_NAME'] = $hostParts[0];
    if (isset($hostParts[1]) && ctype_digit($hostParts[1])) {
        $_SERVER['SERVER_PORT'] = $hostParts[1];
    }
}
$forwardedProto = strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? ''));
if ($forwardedProto === 'https') {
    $_SERVER['HTTPS'] = 'on';
    if (!isset($_SERVER['SERVER_PORT']) || $_SERVER['SERVER_PORT'] === '80') {
        $_SERVER['SERVER_PORT'] = '443';
    }
}

$appRoot = getenv('INVOICESHELF_APP_ROOT');
if (!is_string($appRoot) || $appRoot === '') {
    $appRoot = dirname(__DIR__);
}
$appRootReal = realpath($appRoot);
if ($appRootReal === false) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Unable to locate InvoiceShelf application root.';
    exit;
}

$dataDir = getenv('INVOICESHELF_DATA_DIR');
$dataDirReal = is_string($dataDir) && $dataDir !== '' ? realpath($dataDir) : false;
$publicDir = realpath($appRootReal . DIRECTORY_SEPARATOR . 'public');
if ($publicDir === false) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Unable to locate InvoiceShelf public root.';
    exit;
}

if ($dataDirReal !== false) {
    $publicPrefix = $publicDir . DIRECTORY_SEPARATOR;
    $dataInsidePublic = PHP_OS_FAMILY === 'Windows'
        ? (strcasecmp($dataDirReal, $publicDir) === 0 || stripos($dataDirReal, $publicPrefix) === 0)
        : ($dataDirReal === $publicDir || str_starts_with($dataDirReal, $publicPrefix));
    if ($dataInsidePublic) {
        http_response_code(500);
        header('Content-Type: text/plain; charset=utf-8');
        echo 'Unable to run InvoiceShelf: INVOICESHELF_DATA_DIR must not reside inside public/.';
        exit;
    }
}

$rawUri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
$rawPath = $rawUri;
$queryPos = strpos($rawPath, '?');
if ($queryPos !== false) {
    $rawPath = substr($rawPath, 0, $queryPos);
}
$hashPos = strpos($rawPath, '#');
if ($hashPos !== false) {
    $rawPath = substr($rawPath, 0, $hashPos);
}
$requestPath = $rawPath !== '' ? $rawPath : '/';
$decodedPath = rawurldecode($requestPath);
$rawLower = strtolower($requestPath);

if (
    strpos($decodedPath, "\0") !== false
    || strpos($decodedPath, '\\') !== false
    || strpos($rawLower, '%5c') !== false
    || strpos($rawLower, '%00') !== false
    || strpos($decodedPath, ':') !== false
    || preg_match('#(^|/)\.\.(/|$)#', $decodedPath) === 1
) {
    http_response_code(400);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Bad Request';
    exit;
}

$normalizedPath = '/' . ltrim($decodedPath, '/');
$lowerPath = strtolower($normalizedPath);

/**
 * Resolve the SQLite database path inside isolated userData.
 */
function nimi_resolve_sqlite_path(?string $dataDirReal): ?string
{
    if (!is_string($dataDirReal) || $dataDirReal === '') {
        return null;
    }
    $candidate = $dataDirReal . DIRECTORY_SEPARATOR . 'database.sqlite';
    return is_file($candidate) ? $candidate : null;
}

/**
 * Open InvoiceShelf's SQLite database read-only with busy_timeout.
 */
function nimi_open_readonly_pdo(string $dbPath): PDO
{
    $pdo = new PDO('sqlite:' . $dbPath, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA busy_timeout = 5000');
    $pdo->exec('PRAGMA query_only = ON');
    return $pdo;
}

/**
 * Convert minor integer units to major decimal currency units cleanly.
 */
function nimi_minor_to_major(int|float|string|null $minor, int $precision): float
{
    $scale = pow(10, max(0, min(6, $precision)));
    return round(((float) ($minor ?? 0)) / $scale, max(0, min(6, $precision)));
}

/**
 * Compute whole UTC days between two YYYY-MM-DD dates (positive when toDate > fromDate).
 */
function nimi_days_between(string $fromIso, string $toIso): ?int
{
    $fromDate = substr(trim($fromIso), 0, 10);
    $toDate = substr(trim($toIso), 0, 10);
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $fromDate) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $toDate)) {
        return null;
    }
    $fromTs = strtotime($fromDate . ' 00:00:00 UTC');
    $toTs = strtotime($toDate . ' 00:00:00 UTC');
    if ($fromTs === false || $toTs === false) {
        return null;
    }
    return (int) round(($toTs - $fromTs) / 86400);
}

// 1. Internal Nimi health endpoint
if ($normalizedPath === '/_nimi/api/health') {
    header('Content-Type: application/json; charset=utf-8');
    $versionFile = $appRootReal . DIRECTORY_SEPARATOR . 'version.md';
    $version = is_file($versionFile) ? trim((string) file_get_contents($versionFile)) : '3.0.0';
    $dbPath = nimi_resolve_sqlite_path($dataDirReal !== false ? $dataDirReal : null);
    $sqliteVersion = SQLite3::version()['versionString'] ?? 'unknown';
    $userCount = 0;
    $customerCount = 0;
    $invoiceCount = 0;
    $paymentCount = 0;

    if ($dbPath !== null) {
        try {
            $pdo = nimi_open_readonly_pdo($dbPath);
            $sqliteVersion = (string) ($pdo->query('SELECT sqlite_version()')->fetchColumn() ?: $sqliteVersion);
            $userCount = (int) $pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
            $customerCount = (int) $pdo->query('SELECT COUNT(*) FROM customers')->fetchColumn();
            $invoiceCount = (int) $pdo->query('SELECT COUNT(*) FROM invoices')->fetchColumn();
            $paymentCount = (int) $pdo->query('SELECT COUNT(*) FROM customer_payments')->fetchColumn();
        } catch (\Throwable $e) {
            http_response_code(503);
            echo json_encode(['ok' => false, 'error' => $e->getMessage()], JSON_UNESCAPED_SLASHES);
            exit;
        }
    }

    echo json_encode([
        'ok' => true,
        'invoiceshelf_version' => $version,
        'php_version' => PHP_VERSION,
        'sqlite_version' => $sqliteVersion,
        'user_count' => $userCount,
        'customer_count' => $customerCount,
        'invoice_count' => $invoiceCount,
        'payment_count' => $paymentCount,
    ], JSON_UNESCAPED_SLASHES);
    exit;
}

// 2. Internal Nimi live SQLite billing snapshot endpoint (used by Billing Copilot & BillingCompanion)
if ($normalizedPath === '/_nimi/api/billing-snapshot') {
    header('Content-Type: application/json; charset=utf-8');
    $dbPath = nimi_resolve_sqlite_path($dataDirReal !== false ? $dataDirReal : null);
    if ($dbPath === null) {
        http_response_code(503);
        echo json_encode(['ok' => false, 'error' => 'InvoiceShelf SQLite database is not initialized yet.']);
        exit;
    }

    $isCompanion = ($_SERVER['HTTP_X_NIMI_COMPANION'] ?? '') === '1';
    $autoLoginEnabled = getenv('INVOICESHELF_AUTO_LOGIN') !== '0';
    $hasSessionCookie = false;
    foreach ($_COOKIE as $cookieName => $cookieVal) {
        if (str_ends_with((string) $cookieName, '_session') && is_string($cookieVal) && $cookieVal !== '') {
            $hasSessionCookie = true;
            break;
        }
    }
    $manuallyLoggedOut = ($_COOKIE['invoiceshelf_manual_logout'] ?? '') === '1';
    if (!$isCompanion && !$hasSessionCookie && (!$autoLoginEnabled || $manuallyLoggedOut)) {
        http_response_code(401);
        echo json_encode(['ok' => false, 'error' => 'Sign in to InvoiceShelf first to read live billing data.']);
        exit;
    }

    try {
        $pdo = nimi_open_readonly_pdo($dbPath);
        $todayIso = gmdate('Y-m-d');

        // Resolve primary company
        $companyRow = $pdo->query('SELECT id, name, slug FROM companies ORDER BY id ASC LIMIT 1')->fetch();
        $companyId = is_array($companyRow) ? (int) $companyRow['id'] : 0;
        $companyName = is_array($companyRow) ? (string) ($companyRow['name'] ?? 'My Studio') : 'My Studio';
        $companySlug = is_array($companyRow) ? (string) ($companyRow['slug'] ?? 'my-studio') : 'my-studio';

        // Load currency map
        $currencies = [];
        $curRows = $pdo->query('SELECT id, name, code, symbol, precision FROM currencies')->fetchAll();
        foreach ($curRows as $cur) {
            $currencies[(int) $cur['id']] = [
                'id' => (int) $cur['id'],
                'name' => (string) ($cur['name'] ?? ''),
                'code' => strtoupper((string) ($cur['code'] ?? 'USD')) ?: 'USD',
                'symbol' => (string) ($cur['symbol'] ?? '$'),
                'precision' => max(0, min(6, (int) ($cur['precision'] ?? 2))),
            ];
        }

        $defaultCurrencyId = 1;
        if ($companyId > 0) {
            $csStmt = $pdo->prepare("SELECT value FROM company_settings WHERE company_id = :cid AND option = 'currency' LIMIT 1");
            $csStmt->execute([':cid' => $companyId]);
            $csVal = $csStmt->fetchColumn();
            if ($csVal !== false && is_numeric($csVal) && isset($currencies[(int) $csVal])) {
                $defaultCurrencyId = (int) $csVal;
            }
        }
        $defaultCurrency = $currencies[$defaultCurrencyId]
            ?? (reset($currencies) ?: ['id' => 1, 'name' => 'US Dollar', 'code' => 'USD', 'symbol' => '$', 'precision' => 2]);

        // Customers
        $customers = [];
        $customerMap = [];
        $custSql = $companyId > 0
            ? 'SELECT id, name, contact_name, company_name, email, phone, currency_id FROM customers WHERE company_id = :cid ORDER BY id DESC LIMIT 200'
            : 'SELECT id, name, contact_name, company_name, email, phone, currency_id FROM customers ORDER BY id DESC LIMIT 200';
        $custStmt = $pdo->prepare($custSql);
        $custStmt->execute($companyId > 0 ? [':cid' => $companyId] : []);
        foreach ($custStmt->fetchAll() as $row) {
            $cid = (int) $row['id'];
            $cCur = $currencies[(int) ($row['currency_id'] ?? $defaultCurrency['id'])] ?? $defaultCurrency;
            $entry = [
                'id' => $cid,
                'name' => (string) ($row['name'] ?? ''),
                'contact_name' => (string) ($row['contact_name'] ?? ''),
                'company_name' => (string) ($row['company_name'] ?? ''),
                'email' => (string) ($row['email'] ?? ''),
                'phone' => (string) ($row['phone'] ?? ''),
                'currency_code' => $cCur['code'],
                'currency_symbol' => $cCur['symbol'],
            ];
            $customers[] = $entry;
            $customerMap[$cid] = $entry;
        }

        // Invoice line items grouped by invoice_id
        $itemsByInvoice = [];
        $itemSql = $companyId > 0
            ? 'SELECT id, invoice_id, name, description, quantity, price, total FROM invoice_items WHERE company_id = :cid ORDER BY id ASC'
            : 'SELECT id, invoice_id, name, description, quantity, price, total FROM invoice_items ORDER BY id ASC';
        $itemStmt = $pdo->prepare($itemSql);
        $itemStmt->execute($companyId > 0 ? [':cid' => $companyId] : []);
        foreach ($itemStmt->fetchAll() as $it) {
            $invId = (int) ($it['invoice_id'] ?? 0);
            if ($invId <= 0) {
                continue;
            }
            $itemsByInvoice[$invId][] = $it;
        }

        // Invoices
        $hasTypeCol = false;
        foreach ($pdo->query('PRAGMA table_info(invoices)')->fetchAll() as $col) {
            if (($col['name'] ?? '') === 'type') {
                $hasTypeCol = true;
                break;
            }
        }
        $typeSelect = $hasTypeCol ? 'COALESCE(type, \'INVOICE\') AS doc_type' : '\'INVOICE\' AS doc_type';
        $invSql = $companyId > 0
            ? "SELECT id, invoice_number, {$typeSelect}, status, paid_status, invoice_date, due_date, customer_id, currency_id, sub_total, tax, total, due_amount, base_total, base_due_amount, notes, reference_number FROM invoices WHERE company_id = :cid ORDER BY invoice_date DESC, id DESC LIMIT 300"
            : "SELECT id, invoice_number, {$typeSelect}, status, paid_status, invoice_date, due_date, customer_id, currency_id, sub_total, tax, total, due_amount, base_total, base_due_amount, notes, reference_number FROM invoices ORDER BY invoice_date DESC, id DESC LIMIT 300";
        $invStmt = $pdo->prepare($invSql);
        $invStmt->execute($companyId > 0 ? [':cid' => $companyId] : []);

        $invoices = [];
        $draftCount = 0;
        $unpaidCount = 0;
        $partialCount = 0;
        $paidCount = 0;
        $overdueCount = 0;
        $totalInvoiced = 0.0;
        $totalCollected = 0.0;
        $totalOutstanding = 0.0;
        $totalOverdue = 0.0;
        $aging = [
            'current' => 0.0,
            'days_1_30' => 0.0,
            'days_31_60' => 0.0,
            'days_61_90' => 0.0,
            'days_90_plus' => 0.0,
        ];

        foreach ($invStmt->fetchAll() as $row) {
            $invId = (int) $row['id'];
            $docType = strtoupper((string) ($row['doc_type'] ?? 'INVOICE'));
            $status = strtoupper((string) ($row['status'] ?? 'DRAFT'));
            $paidStatus = strtoupper((string) ($row['paid_status'] ?? 'UNPAID'));
            $custId = (int) ($row['customer_id'] ?? 0);
            $customer = $customerMap[$custId] ?? null;
            $cur = $currencies[(int) ($row['currency_id'] ?? $defaultCurrency['id'])] ?? $defaultCurrency;
            $prec = $cur['precision'];
            $basePrec = $defaultCurrency['precision'];

            $subTotal = nimi_minor_to_major($row['sub_total'], $prec);
            $tax = nimi_minor_to_major($row['tax'], $prec);
            $total = nimi_minor_to_major($row['total'], $prec);
            $dueAmount = nimi_minor_to_major($row['due_amount'], $prec);
            $paidAmount = round(max(0.0, $total - $dueAmount), $prec);

            $sameCurrency = $cur['id'] === $defaultCurrency['id'];
            $rawBaseTotal = $row['base_total'];
            $rawBaseDue = $row['base_due_amount'];
            $baseTotal = (!$sameCurrency && $rawBaseTotal !== null && ((int) $rawBaseTotal !== 0 || (int) $row['total'] === 0))
                ? nimi_minor_to_major($rawBaseTotal, $basePrec)
                : $total;
            $baseDue = (!$sameCurrency && $rawBaseDue !== null && ((int) $rawBaseDue !== 0 || (int) $row['due_amount'] === 0))
                ? nimi_minor_to_major($rawBaseDue, $basePrec)
                : $dueAmount;
            $basePaid = round(max(0.0, $baseTotal - $baseDue), $basePrec);

            $invoiceDate = substr((string) ($row['invoice_date'] ?? ''), 0, 10);
            $dueDate = substr((string) ($row['due_date'] ?? ''), 0, 10);
            $daysPastDue = $dueDate !== '' ? nimi_days_between($dueDate, $todayIso) : null;
            $isOpen = $docType === 'INVOICE' && $dueAmount > 0 && $paidStatus !== 'PAID';
            $isOverdue = $isOpen && $status !== 'DRAFT' && $daysPastDue !== null && $daysPastDue > 0;
            $daysOverdue = $isOverdue ? (int) $daysPastDue : 0;

            if ($docType === 'INVOICE') {
                if ($status === 'DRAFT') {
                    $draftCount++;
                }
                if ($paidStatus === 'PAID') {
                    $paidCount++;
                } elseif ($paidStatus === 'PARTIALLY_PAID') {
                    $partialCount++;
                } else {
                    $unpaidCount++;
                }

                $totalInvoiced += $baseTotal;
                $totalCollected += $basePaid;
                if ($status !== 'DRAFT' && $baseDue > 0) {
                    $totalOutstanding += $baseDue;
                    if ($isOverdue) {
                        $overdueCount++;
                        $totalOverdue += $baseDue;
                        if ($daysOverdue <= 30) {
                            $aging['days_1_30'] += $baseDue;
                        } elseif ($daysOverdue <= 60) {
                            $aging['days_31_60'] += $baseDue;
                        } elseif ($daysOverdue <= 90) {
                            $aging['days_61_90'] += $baseDue;
                        } else {
                            $aging['days_90_plus'] += $baseDue;
                        }
                    } else {
                        $aging['current'] += $baseDue;
                    }
                }
            }

            $mappedItems = [];
            foreach ($itemsByInvoice[$invId] ?? [] as $it) {
                $mappedItems[] = [
                    'name' => (string) ($it['name'] ?? ''),
                    'description' => (string) ($it['description'] ?? ''),
                    'quantity' => (float) ($it['quantity'] ?? 0),
                    'price' => nimi_minor_to_major($it['price'], $prec),
                    'total' => nimi_minor_to_major($it['total'], $prec),
                ];
            }

            $invoices[] = [
                'id' => $invId,
                'invoice_number' => (string) ($row['invoice_number'] ?? ''),
                'type' => $docType,
                'status' => $status,
                'paid_status' => $paidStatus,
                'invoice_date' => $invoiceDate,
                'due_date' => $dueDate,
                'customer_id' => $custId,
                'customer_name' => $customer ? $customer['name'] : 'Unknown customer',
                'customer_email' => $customer ? $customer['email'] : '',
                'currency_code' => $cur['code'],
                'currency_symbol' => $cur['symbol'],
                'sub_total' => $subTotal,
                'tax' => $tax,
                'total' => $total,
                'due_amount' => $dueAmount,
                'paid_amount' => $paidAmount,
                'base_total' => $baseTotal,
                'base_due_amount' => $baseDue,
                'days_overdue' => $daysOverdue,
                'is_overdue' => $isOverdue,
                'reference_number' => (string) ($row['reference_number'] ?? ''),
                'notes' => (string) ($row['notes'] ?? ''),
                'items' => $mappedItems,
            ];
        }

        // Recent payments from customer_payments
        $payments = [];
        $pmMap = [];
        foreach ($pdo->query('SELECT id, name FROM payment_methods')->fetchAll() as $pm) {
            $pmMap[(int) $pm['id']] = (string) ($pm['name'] ?? '');
        }
        $paySql = $companyId > 0
            ? 'SELECT id, payment_number, payment_date, amount, base_amount, customer_id, currency_id, payment_method_id, notes FROM customer_payments WHERE company_id = :cid ORDER BY payment_date DESC, id DESC LIMIT 100'
            : 'SELECT id, payment_number, payment_date, amount, base_amount, customer_id, currency_id, payment_method_id, notes FROM customer_payments ORDER BY payment_date DESC, id DESC LIMIT 100';
        $payStmt = $pdo->prepare($paySql);
        $payStmt->execute($companyId > 0 ? [':cid' => $companyId] : []);
        foreach ($payStmt->fetchAll() as $p) {
            $pCur = $currencies[(int) ($p['currency_id'] ?? $defaultCurrency['id'])] ?? $defaultCurrency;
            $cust = $customerMap[(int) ($p['customer_id'] ?? 0)] ?? null;
            $payments[] = [
                'id' => (int) $p['id'],
                'payment_number' => (string) ($p['payment_number'] ?? ''),
                'payment_date' => substr((string) ($p['payment_date'] ?? ''), 0, 10),
                'amount' => nimi_minor_to_major($p['amount'], $pCur['precision']),
                'currency_code' => $pCur['code'],
                'currency_symbol' => $pCur['symbol'],
                'customer_id' => (int) ($p['customer_id'] ?? 0),
                'customer_name' => $cust ? $cust['name'] : 'Unknown customer',
                'payment_method' => $pmMap[(int) ($p['payment_method_id'] ?? 0)] ?? '',
                'notes' => (string) ($p['notes'] ?? ''),
            ];
        }

        // Reusable catalog items
        $catalogItems = [];
        $catSql = $companyId > 0
            ? 'SELECT id, name, description, price, currency_id FROM items WHERE company_id = :cid ORDER BY id DESC LIMIT 100'
            : 'SELECT id, name, description, price, currency_id FROM items ORDER BY id DESC LIMIT 100';
        $catStmt = $pdo->prepare($catSql);
        $catStmt->execute($companyId > 0 ? [':cid' => $companyId] : []);
        foreach ($catStmt->fetchAll() as $ci) {
            $ciCur = $currencies[(int) ($ci['currency_id'] ?? $defaultCurrency['id'])] ?? $defaultCurrency;
            $catalogItems[] = [
                'id' => (int) $ci['id'],
                'name' => (string) ($ci['name'] ?? ''),
                'description' => (string) ($ci['description'] ?? ''),
                'price' => nimi_minor_to_major($ci['price'], $ciCur['precision']),
                'currency_code' => $ciCur['code'],
            ];
        }

        echo json_encode([
            'ok' => true,
            'as_of' => $todayIso,
            'company' => [
                'id' => $companyId,
                'name' => $companyName,
                'slug' => $companySlug,
                'currency' => $defaultCurrency,
            ],
            'summary' => [
                'invoice_count' => count($invoices),
                'customer_count' => count($customers),
                'payment_count' => count($payments),
                'draft_count' => $draftCount,
                'unpaid_count' => $unpaidCount,
                'partially_paid_count' => $partialCount,
                'paid_count' => $paidCount,
                'overdue_count' => $overdueCount,
                'total_invoiced' => round($totalInvoiced, $defaultCurrency['precision']),
                'total_collected' => round($totalCollected, $defaultCurrency['precision']),
                'total_outstanding' => round($totalOutstanding, $defaultCurrency['precision']),
                'total_overdue' => round($totalOverdue, $defaultCurrency['precision']),
            ],
            'aging' => [
                'current' => round($aging['current'], $defaultCurrency['precision']),
                'days_1_30' => round($aging['days_1_30'], $defaultCurrency['precision']),
                'days_31_60' => round($aging['days_31_60'], $defaultCurrency['precision']),
                'days_61_90' => round($aging['days_61_90'], $defaultCurrency['precision']),
                'days_90_plus' => round($aging['days_90_plus'], $defaultCurrency['precision']),
            ],
            'customers' => $customers,
            'invoices' => $invoices,
            'payments' => $payments,
            'catalog_items' => $catalogItems,
        ], JSON_UNESCAPED_SLASHES);
    } catch (\Throwable $e) {
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => $e->getMessage()], JSON_UNESCAPED_SLASHES);
    }
    exit;
}

// 3. Security deny-list protecting sensitive Laravel, PHP, & SQLite files
$blockedPrefixes = [
    '/app/',
    '/bootstrap/',
    '/config/',
    '/database/',
    '/resources/',
    '/routes/',
    '/storage/logs/',
    '/storage/framework/',
    '/vendor/',
    '/tests/',
    '/src-electron/',
    '/src-nimi/',
];
$blockedStaticExtensions = [
    'php', 'phtml', 'phar', 'php5', 'php7', 'php8', 'inc',
    'htaccess', 'htpasswd', 'ini', 'db', 'db-wal', 'db-shm', 'db-journal',
    'sqlite', 'sqlite3', 'sql', 'log', 'env', 'sh', 'bat', 'cmd', 'exe', 'dll',
];
$trimmedLowerPath = rtrim($lowerPath, ". \t");
foreach ($blockedPrefixes as $prefix) {
    if (str_starts_with($lowerPath, $prefix) || $trimmedLowerPath === rtrim($prefix, '/')) {
        http_response_code(403);
        header('Content-Type: text/plain; charset=utf-8');
        echo 'Forbidden';
        exit;
    }
}
if (
    str_contains($lowerPath, '/.')
    || in_array(
        $trimmedLowerPath,
        ['/.env', '/.env.example', '/artisan', '/composer.json', '/composer.lock', '/php.ini', '/php-errors.log', '/.htaccess', '/.htpasswd', '/web.config'],
        true,
    )
    || preg_match('/\.(php|phtml|phar|php5|php7|php8|inc|htaccess|htpasswd|ini|db|db-wal|db-shm|db-journal|sqlite|sqlite3|sql|log|env|sh|bat|cmd|exe|dll)$/i', $trimmedLowerPath) === 1
) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Forbidden';
    exit;
}

/**
 * Resolve a static file with strict canonical realpath containment and segment validation.
 */
function nimi_resolve_safe_static_file(string $baseDir, string $relPath, array $blockedExtensions): ?string
{
    $baseReal = realpath($baseDir);
    if ($baseReal === false) {
        return null;
    }
    $trimmedRel = ltrim($relPath, '/');
    if ($trimmedRel === '') {
        return null;
    }
    $segments = explode('/', $trimmedRel);
    if (count($segments) === 0) {
        return null;
    }
    foreach ($segments as $segment) {
        if (
            $segment === ''
            || $segment === '.'
            || $segment === '..'
            || str_starts_with($segment, '.')
            || str_contains($segment, ':')
            || str_ends_with($segment, '.')
            || str_ends_with($segment, ' ')
        ) {
            return null;
        }
    }
    $expectedPath = $baseReal . DIRECTORY_SEPARATOR . implode(DIRECTORY_SEPARATOR, $segments);
    $candidate = realpath($expectedPath);
    if ($candidate === false || !is_file($candidate)) {
        return null;
    }
    $prefix = $baseReal . DIRECTORY_SEPARATOR;
    $within = PHP_OS_FAMILY === 'Windows'
        ? stripos($candidate, $prefix) === 0
        : str_starts_with($candidate, $prefix);
    $canonicalMatches = PHP_OS_FAMILY === 'Windows'
        ? strcasecmp($candidate, $expectedPath) === 0
        : $candidate === $expectedPath;
    $candidateBase = basename($candidate);
    $candidateExt = strtolower(pathinfo($candidate, PATHINFO_EXTENSION));
    if (
        !$within
        || !$canonicalMatches
        || str_starts_with($candidateBase, '.')
        || in_array($candidateExt, $blockedExtensions, true)
    ) {
        return null;
    }
    return $candidate;
}

/**
 * Helper to stream a static file safely from an isolated storage directory.
 */
function nimi_serve_static_file(string $baseDir, string $relPath, array $blockedExtensions): bool
{
    $candidate = nimi_resolve_safe_static_file($baseDir, $relPath, $blockedExtensions);
    if ($candidate === null) {
        return false;
    }
    $ext = strtolower(pathinfo($candidate, PATHINFO_EXTENSION));
    $mimeMap = [
        'css' => 'text/css; charset=utf-8',
        'js' => 'text/javascript; charset=utf-8',
        'mjs' => 'text/javascript; charset=utf-8',
        'json' => 'application/json; charset=utf-8',
        'svg' => 'image/svg+xml',
        'png' => 'image/png',
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'gif' => 'image/gif',
        'webp' => 'image/webp',
        'ico' => 'image/x-icon',
        'pdf' => 'application/pdf',
        'woff' => 'font/woff',
        'woff2' => 'font/woff2',
        'ttf' => 'font/ttf',
    ];
    header('Content-Type: ' . ($mimeMap[$ext] ?? 'application/octet-stream'));
    header('X-Content-Type-Options: nosniff');
    header('Content-Length: ' . (string) filesize($candidate));
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') {
        readfile($candidate);
    }
    return true;
}

// 4. Serve isolated userData /storage/* and /media/* static uploads directly (read-only appRoot safe)
if ($dataDirReal !== false && (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' || ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD')) {
    if (str_starts_with($normalizedPath, '/storage/')) {
        $rel = substr($normalizedPath, strlen('/storage/'));
        if (nimi_serve_static_file($dataDirReal . DIRECTORY_SEPARATOR . 'storage' . DIRECTORY_SEPARATOR . 'app' . DIRECTORY_SEPARATOR . 'public', $rel, $blockedStaticExtensions)) {
            exit;
        }
    }
    if (str_starts_with($normalizedPath, '/media/')) {
        $rel = substr($normalizedPath, strlen('/media/'));
        if (nimi_serve_static_file($dataDirReal . DIRECTORY_SEPARATOR . 'storage' . DIRECTORY_SEPARATOR . 'app' . DIRECTORY_SEPARATOR . 'media', $rel, $blockedStaticExtensions)) {
            exit;
        }
    }
}

// 5. Serve static non-PHP files directly from public/ (including Vite public/build/* assets)
if ($normalizedPath !== '/') {
    $safePublicCandidate = nimi_resolve_safe_static_file($publicDir, $normalizedPath, $blockedStaticExtensions);
    if ($safePublicCandidate !== null) {
        return false;
    }
}

// 6. Boot real upstream Laravel 13 InvoiceShelf application
define('LARAVEL_START', microtime(true));

$_SERVER['SCRIPT_FILENAME'] = $publicDir . DIRECTORY_SEPARATOR . 'index.php';
$_SERVER['SCRIPT_NAME'] = '/index.php';
$_SERVER['PHP_SELF'] = '/index.php';
chdir($publicDir);

require $appRootReal . DIRECTORY_SEPARATOR . 'vendor' . DIRECTORY_SEPARATOR . 'autoload.php';

/** @var \Illuminate\Foundation\Application $app */
$app = require_once $appRootReal . DIRECTORY_SEPARATOR . 'bootstrap' . DIRECTORY_SEPARATOR . 'app.php';

// Desktop single-user auto-login: on initial GET / (when not explicitly logged out),
// establish a real Laravel web session + XSRF-TOKEN cookie and redirect into /admin/dashboard.
$autoLogin = getenv('INVOICESHELF_AUTO_LOGIN') === '1';
$hasLaravelSessionCookie = false;
foreach ($_COOKIE as $cookieName => $cookieVal) {
    if ((str_ends_with((string) $cookieName, '_session') || str_ends_with((string) $cookieName, '-session')) && is_string($cookieVal) && $cookieVal !== '') {
        $hasLaravelSessionCookie = true;
        break;
    }
}
$manualLogout = ($_COOKIE['invoiceshelf_manual_logout'] ?? '') === '1';

if ($autoLogin) {
    $app->booted(static function () use ($app): void {
        /** @var \Illuminate\Routing\Router $router */
        $router = $app->make('router');
        $router->middleware('web')->get('/_nimi/session-bootstrap', static function (\Illuminate\Http\Request $request) {
            if (!\Illuminate\Support\Facades\Auth::guard('web')->check()) {
                $owner = \App\Domains\Accounts\Models\User::query()->orderBy('id')->first();
                if ($owner !== null) {
                    \Illuminate\Support\Facades\Auth::guard('web')->login($owner, true);
                    $request->session()->regenerate();
                } else {
                    return redirect('/login');
                }
            }
            return redirect('/admin/dashboard');
        });
    });

    if (
        $normalizedPath === '/'
        && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET'
        && !$hasLaravelSessionCookie
        && !$manualLogout
    ) {
        $_SERVER['REQUEST_URI'] = '/_nimi/session-bootstrap';
    }
}

// Inject our non-intrusive on-demand Nimi Billing Copilot overlay into HTML SPA responses only.
$injectOverlay = getenv('INVOICESHELF_NIMI_OVERLAY') === '1';
if ($injectOverlay) {
    ob_start(static function (string $buffer): string {
        $contentType = '';
        $hasLocation = false;
        foreach (headers_list() as $headerLine) {
            if (stripos($headerLine, 'Location:') === 0) {
                $hasLocation = true;
            } elseif (stripos($headerLine, 'Content-Type:') === 0) {
                $contentType = trim(substr($headerLine, strlen('Content-Type:')));
            }
        }
        if ($hasLocation) {
            return $buffer;
        }
        if ($contentType !== '' && stripos($contentType, 'text/html') !== 0) {
            return $buffer;
        }
        $bodyPos = strripos($buffer, '</body>');
        if ($bodyPos === false) {
            return $buffer;
        }
        $headPos = strripos($buffer, '</head>');
        if ($headPos !== false) {
            $cssTag = "\n    <link rel=\"stylesheet\" href=\"/_nimi/nimi-overlay.css\">\n";
            $buffer = substr($buffer, 0, $headPos) . $cssTag . substr($buffer, $headPos);
            $bodyPos = strripos($buffer, '</body>');
        }
        if ($bodyPos !== false) {
            $jsTag = "\n    <script type=\"module\" src=\"/_nimi/nimi-overlay.js\"></script>\n";
            $buffer = substr($buffer, 0, $bodyPos) . $jsTag . substr($buffer, $bodyPos);
        }
        return $buffer;
    });
}

$request = \Illuminate\Http\Request::capture();
$response = $app->handleRequest($request);

if ($autoLogin && ($normalizedPath === '/auth/logout') && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    setcookie('invoiceshelf_manual_logout', '1', [
        'expires' => 0,
        'path' => '/',
        'samesite' => 'Lax',
    ]);
} elseif ($autoLogin && ($normalizedPath === '/login') && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    setcookie('invoiceshelf_manual_logout', '', [
        'expires' => time() - 3600,
        'path' => '/',
        'samesite' => 'Lax',
    ]);
}
