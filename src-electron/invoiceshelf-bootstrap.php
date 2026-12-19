<?php

declare(strict_types=1);

error_reporting(E_ALL & ~E_DEPRECATED);
ini_set('display_errors', '0');

$appRoot = getenv('INVOICESHELF_APP_ROOT');
if (!is_string($appRoot) || $appRoot === '') {
    $appRoot = dirname(__DIR__);
}
$appRootReal = realpath($appRoot);
if ($appRootReal === false) {
    fwrite(STDERR, "Unable to locate InvoiceShelf application root.\n");
    exit(1);
}

$autoloadPath = $appRootReal . DIRECTORY_SEPARATOR . 'vendor' . DIRECTORY_SEPARATOR . 'autoload.php';
if (!is_file($autoloadPath)) {
    fwrite(STDERR, "Composer autoloader not found at {$autoloadPath}.\n");
    exit(1);
}

require $autoloadPath;

/** @var \Illuminate\Foundation\Application $app */
$app = require $appRootReal . DIRECTORY_SEPARATOR . 'bootstrap' . DIRECTORY_SEPARATOR . 'app.php';
$kernel = $app->make(\Illuminate\Contracts\Console\Kernel::class);
$kernel->bootstrap();

$autoSetup = getenv('INVOICESHELF_AUTO_SETUP') !== '0';

// Capture any incidental stdout from seeders so our final JSON output stays pure.
ob_start();
try {
    if (\Illuminate\Support\Facades\Schema::hasTable('currencies')
        && \Illuminate\Support\Facades\DB::table('currencies')->count() === 0
    ) {
        \Illuminate\Support\Facades\Artisan::call('db:seed', [
            '--class' => \Database\Seeders\CurrenciesTableSeeder::class,
            '--force' => true,
        ]);
    }

    if (\Illuminate\Support\Facades\Schema::hasTable('countries')
        && \Illuminate\Support\Facades\DB::table('countries')->count() === 0
    ) {
        \Illuminate\Support\Facades\Artisan::call('db:seed', [
            '--class' => \Database\Seeders\CountriesTableSeeder::class,
            '--force' => true,
        ]);
    }

    if ($autoSetup && \Illuminate\Support\Facades\Schema::hasTable('users')) {
        $userCount = \App\Domains\Accounts\Models\User::query()->count();
        if ($userCount === 0) {
            $user = \App\Domains\Accounts\Models\User::create([
                'email' => 'admin@invoiceshelf.com',
                'name' => 'Local Owner',
                'role' => 'super admin',
                'password' => 'invoiceshelf@123',
            ]);

            $company = \App\Domains\Accounts\Models\Company::create([
                'name' => 'My Studio',
                'owner_id' => $user->id,
                'slug' => 'my-studio',
            ]);

            $company->unique_hash = \App\Facades\Hashids::connection(
                \App\Support\Hashids\HashidConnection::Company->value
            )->encode($company->id);
            $company->save();

            $usdId = (int) (\Illuminate\Support\Facades\DB::table('currencies')
                ->where('code', 'USD')
                ->value('id') ?: 1);
            app(\App\Domains\Accounts\Application\CompanyService::class)->setupDefaults($company, $usdId);
            $user->companies()->attach($company->id);
            \Silber\Bouncer\BouncerFacade::scope()->to($company->id);
            $user->assign('owner');

            \App\Platform\Operations\Installation\Application\InstallationState::setCurrentVersion();
            \App\Platform\Operations\Installation\Application\InstallationState::complete();
        } elseif (!\App\Platform\Operations\Installation\Application\InstallationState::isComplete()) {
            \App\Platform\Operations\Installation\Application\InstallationState::setCurrentVersion();
            \App\Platform\Operations\Installation\Application\InstallationState::complete();
        }
    }

    $versionFile = $appRootReal . DIRECTORY_SEPARATOR . 'version.md';
    $version = is_file($versionFile) ? trim((string) file_get_contents($versionFile)) : '3.0.0';
    $sqliteVersionRow = \Illuminate\Support\Facades\DB::selectOne('SELECT sqlite_version() AS version');
    $sqliteVersion = is_object($sqliteVersionRow) && isset($sqliteVersionRow->version)
        ? (string) $sqliteVersionRow->version
        : (SQLite3::version()['versionString'] ?? 'unknown');

    $userCount = \App\Domains\Accounts\Models\User::query()->count();
    $company = \App\Domains\Accounts\Models\Company::query()->orderBy('id')->first();

    ob_end_clean();

    echo json_encode([
        'ok' => true,
        'invoiceshelf_version' => $version,
        'php_version' => PHP_VERSION,
        'sqlite_version' => $sqliteVersion,
        'user_count' => $userCount,
        'company_id' => $company ? (int) $company->id : 0,
        'company_name' => $company ? (string) $company->name : '',
    ], JSON_UNESCAPED_SLASHES) . "\n";
} catch (\Throwable $e) {
    ob_end_clean();
    fwrite(STDERR, 'InvoiceShelf bootstrap error: ' . $e->getMessage() . "\n" . $e->getTraceAsString() . "\n");
    exit(1);
}
