[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion -lt [Version]'5.1') { throw 'Windows PowerShell 5.1 or PowerShell 7+ is required.' }

$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$temporaryRoot = [IO.Path]::GetTempPath().TrimEnd('\')
$testRoot = Join-Path $temporaryRoot "medreach-db-script-test-$([Guid]::NewGuid().ToString('N'))"
$toolsDirectory = Join-Path $testRoot 'tools'
$backupDirectory = Join-Path $testRoot 'backups'
$callLog = Join-Path $testRoot 'calls.log'
$migrationMarker = Join-Path $testRoot 'migration-complete.marker'
New-Item -ItemType Directory -Path $toolsDirectory,$backupDirectory | Out-Null
$privateCaDirectory = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'medreach_backups'
$sourceCaBundle = Join-Path $privateCaDirectory 'mozilla-cacert-427c064216761a1e.pem'
$sourceCaVerification = "$sourceCaBundle.verification.json"
if (-not (Test-Path -LiteralPath $sourceCaBundle -PathType Leaf) -or -not (Test-Path -LiteralPath $sourceCaVerification -PathType Leaf)) {
  throw 'The reviewed pinned CA bundle and validation record are required for this harness.'
}
$fixtureCaBundle = Join-Path $backupDirectory ([IO.Path]::GetFileName($sourceCaBundle))
Copy-Item -LiteralPath $sourceCaBundle -Destination $fixtureCaBundle
$fixtureCaVerification = Get-Content -Raw -LiteralPath $sourceCaVerification | ConvertFrom-Json
$fixtureCaVerification.path = $fixtureCaBundle
[IO.File]::WriteAllText("$fixtureCaBundle.verification.json", ($fixtureCaVerification | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding($false)))

$firstTen = @(Get-ChildItem -LiteralPath (Join-Path $repositoryRoot 'server\migrations') -File | Sort-Object Name | Select-Object -First 10 | ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_.Name) })
$allMigrations = @(Get-ChildItem -LiteralPath (Join-Path $repositoryRoot 'server\migrations') -File | Sort-Object Name | ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_.Name) })
$firstTenLiteral = ($firstTen | ForEach-Object { '"' + $_.Replace('"','\"') + '"' }) -join ','
$allLiteral = ($allMigrations | ForEach-Object { '"' + $_.Replace('"','\"') + '"' }) -join ','

$fakeToolSource = @"
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;

public static class FakeDatabaseTool {
  static readonly string[] FirstTen = new string[] { $firstTenLiteral };
  static readonly string[] AllMigrations = new string[] { $allLiteral };

  static string After(string[] args, string name) {
    for (int i = 0; i + 1 < args.Length; i++) if (args[i] == name) return args[i + 1];
    return "";
  }

  static int Main(string[] args) {
    string executable = Path.GetFileNameWithoutExtension(Process.GetCurrentProcess().MainModule.FileName).ToLowerInvariant();
    string log = Environment.GetEnvironmentVariable("MEDREACH_SELF_TEST_CALL_LOG");
    if (!String.IsNullOrEmpty(log)) File.AppendAllText(log, executable + " " + String.Join(" ", args.Select(a => a.StartsWith("--command") ? "[sql]" : a)) + Environment.NewLine);

    if (executable == "psql") {
      if (args.Contains("--version")) { Console.WriteLine("psql (PostgreSQL) " + (Environment.GetEnvironmentVariable("MEDREACH_SELF_TEST_OLD_TOOLS") == "1" ? "17.11" : "17.12")); return 0; }
      string sql = After(args, "--command");
      string database = After(args, "--dbname");
      string role = After(args, "--username");
      string host = After(args, "--host");
      string port = After(args, "--port");
      if (!String.IsNullOrEmpty(Environment.GetEnvironmentVariable("PGHOSTADDR"))) return 46;
      if (database == "neondb") {
        string root = Environment.GetEnvironmentVariable("PGSSLROOTCERT") ?? "";
        if (Environment.GetEnvironmentVariable("PGSSLMODE") != "verify-full" || Environment.GetEnvironmentVariable("PGCHANNELBINDING") != "require" || !root.EndsWith(".pem") || root == "system") return 40;
        if (!String.IsNullOrEmpty(Environment.GetEnvironmentVariable("PGSERVICE")) || !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("PGSERVICEFILE")) || !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("PGOPTIONS")) || !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("PGSSLCERT")) || !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("PGSSLKEY")) || !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("SSL_CERT_FILE")) || !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("SSL_CERT_DIR"))) return 41;
        if (Environment.GetEnvironmentVariable("MEDREACH_SELF_TEST_TLS_FAILURE") == "1") { Console.Error.WriteLine("SSL error: certificate verify failed for synthetic endpoint detail that must be withheld"); return 45; }
      } else {
        if (host != "127.0.0.1" || port != "55459" || database == "postgres" || (database != "template1" && !database.StartsWith("medreach_restore_"))) return 42;
      }
      if (database == "neondb" && sql.Contains("current_setting('server_version_num')")) { Console.WriteLine("neondb|backup_user|170012"); return 0; }
      if (sql.Contains("host(inet_server_addr())")) {
        if (sql.Contains("session_user")) Console.WriteLine(database + "|" + role + "|" + role + "|127.0.0.1|55459|true");
        else Console.WriteLine(database + "|" + role + "|127.0.0.1|55459|true|true|170012");
        return 0;
      }
      if (sql.Contains("rolcanlogin AND NOT")) { Console.WriteLine("true"); return 0; }
      if (sql.Contains("SELECT name FROM public.pgmigrations")) {
        if (Environment.GetEnvironmentVariable("MEDREACH_SELF_TEST_BAD_MIGRATIONS") == "1") return 0;
        bool migrated = database.StartsWith("medreach_restore_") && File.Exists(Environment.GetEnvironmentVariable("MEDREACH_SELF_TEST_MIGRATION_MARKER"));
        int expectedCount;
        if (!Int32.TryParse(Environment.GetEnvironmentVariable("MEDREACH_SELF_TEST_SOURCE_COUNT"), out expectedCount)) expectedCount = FirstTen.Length;
        foreach (string name in migrated ? AllMigrations : AllMigrations.Take(expectedCount)) Console.WriteLine(name);
        return 0;
      }
      if (sql.Contains("json_build_object('users'")) { Console.WriteLine("{\"users\":5,\"patients\":2,\"doctors\":3,\"appointments\":0,\"slots\":0}"); return 0; }
      if (sql.Contains("count(*) FROM public.booking_processed_refunds")) { Console.WriteLine(Environment.GetEnvironmentVariable("MEDREACH_SELF_TEST_SOURCE_COUNT") == "24" ? "2" : "0"); return 0; }
      if (sql.Contains("coalesce(json_agg(json_build_object")) {
        string owner = database == "neondb" ? "neondb_owner" : role;
        Console.WriteLine("[{\"schema\":\"public\",\"name\":\"users\",\"kind\":\"r\",\"owner\":\"" + owner + "\",\"extension\":null}]");
        if (sql.Contains("nspowner::regrole")) Console.WriteLine("neondb_owner");
        return 0;
      }
      return 0;
    }

    if (executable == "pg_dump") {
      string root = Environment.GetEnvironmentVariable("PGSSLROOTCERT") ?? "";
      if (Environment.GetEnvironmentVariable("PGSSLMODE") != "verify-full" || Environment.GetEnvironmentVariable("PGCHANNELBINDING") != "require" || !root.EndsWith(".pem") || root == "system") return 43;
      string output = After(args, "--file");
      if (String.IsNullOrEmpty(output)) return 20;
      File.WriteAllText(output, "synthetic custom archive fixture");
      return 0;
    }

    if (executable == "pg_restore") {
      if (args.Contains("--version")) { Console.WriteLine("pg_restore (PostgreSQL) " + (Environment.GetEnvironmentVariable("MEDREACH_SELF_TEST_OLD_TOOLS") == "1" ? "17.11" : "17.12")); return 0; }
      if (args.Contains("--list")) {
        Console.WriteLine("1; 0 0 TABLE public users neondb_owner");
        if (Environment.GetEnvironmentVariable("MEDREACH_SELF_TEST_SOURCE_COUNT") == "24") {
          Console.WriteLine("2; 0 0 TABLE public booking_processed_refunds medreach_migrator");
          if (Environment.GetEnvironmentVariable("MEDREACH_SELF_TEST_OMIT_LEDGER_DATA") != "1") {
            Console.WriteLine("3; 0 0 TABLE DATA public booking_processed_refunds medreach_migrator");
          }
        }
      }
      else if (After(args, "--host") != "127.0.0.1" || After(args, "--port") != "55459" || !After(args, "--dbname").StartsWith("medreach_restore_")) return 44;
      return 0;
    }

    if (executable == "node") {
      string url = Environment.GetEnvironmentVariable("DATABASE_URL") ?? "";
      if (!url.Contains("@127.0.0.1:55459/medreach_restore_")) return 30;
      if (!String.IsNullOrEmpty(Environment.GetEnvironmentVariable("NODE_OPTIONS"))) return 31;
      if (!String.IsNullOrEmpty(Environment.GetEnvironmentVariable("TEST_DATABASE_URL"))) return 32;
      if (!String.IsNullOrEmpty(Environment.GetEnvironmentVariable("PGHOST")) || !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("PGDATABASE")) || !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("PGSERVICE"))) return 33;
      File.WriteAllText(Environment.GetEnvironmentVariable("MEDREACH_SELF_TEST_MIGRATION_MARKER"), "complete");
      return 0;
    }
    return 99;
  }
}
"@

$previousSelfTestGate = $env:MEDREACH_DATABASE_SCRIPT_SELF_TEST
$previousCallLog = $env:MEDREACH_SELF_TEST_CALL_LOG
$previousMarker = $env:MEDREACH_SELF_TEST_MIGRATION_MARKER
$previousBadMigrations = $env:MEDREACH_SELF_TEST_BAD_MIGRATIONS
$previousSourceCount = $env:MEDREACH_SELF_TEST_SOURCE_COUNT
$previousOmitLedgerData = $env:MEDREACH_SELF_TEST_OMIT_LEDGER_DATA
$previousDatabaseUrl = $env:DATABASE_URL
$previousTestDatabaseUrl = $env:TEST_DATABASE_URL
$previousNodeOptions = $env:NODE_OPTIONS
$previousTlsFailure = $env:MEDREACH_SELF_TEST_TLS_FAILURE
$previousOldTools = $env:MEDREACH_SELF_TEST_OLD_TOOLS
$previousPgHost = $env:PGHOST
$previousPgHostAddress = $env:PGHOSTADDR
$previousPgDatabase = $env:PGDATABASE
$previousPgService = $env:PGSERVICE
$previousOpenSslCertFile = $env:SSL_CERT_FILE
$previousOpenSslCertDirectory = $env:SSL_CERT_DIR

function Invoke-WindowsPowerShellScript([string]$ScriptPath, [string[]]$Arguments, [string[]]$InputLines) {
  $quotedArguments = @($Arguments | ForEach-Object { '"' + $_.Replace('"','\"') + '"' })
  $startInfo = New-Object Diagnostics.ProcessStartInfo
  $startInfo.FileName = 'powershell.exe'
  $startInfo.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $ScriptPath + '" ' + ($quotedArguments -join ' ')
  $startInfo.UseShellExecute = $false
  $startInfo.RedirectStandardInput = $true
  $startInfo.RedirectStandardOutput = $true
  $startInfo.RedirectStandardError = $true
  $process = New-Object Diagnostics.Process
  $process.StartInfo = $startInfo
  if (-not $process.Start()) { throw 'Unable to start Windows PowerShell 5.1 fixture process.' }
  foreach ($line in $InputLines) { $process.StandardInput.WriteLine($line) }
  $process.StandardInput.Close()
  $stdout = $process.StandardOutput.ReadToEnd()
  $stderr = $process.StandardError.ReadToEnd()
  $process.WaitForExit()
  return [pscustomobject]@{ ExitCode = $process.ExitCode; Stdout = $stdout; Stderr = $stderr }
}

try {
  $compiledTool = Join-Path $toolsDirectory 'fixture-tool.exe'
  Add-Type -TypeDefinition $fakeToolSource -Language CSharp -OutputAssembly $compiledTool -OutputType ConsoleApplication
  foreach ($toolName in @('psql.exe','pg_dump.exe','pg_restore.exe','node.exe')) {
    Copy-Item -LiteralPath $compiledTool -Destination (Join-Path $toolsDirectory $toolName)
  }

  $env:MEDREACH_DATABASE_SCRIPT_SELF_TEST = 'synthetic-local-fixture-v1'
  $env:MEDREACH_SELF_TEST_CALL_LOG = $callLog
  $env:MEDREACH_SELF_TEST_MIGRATION_MARKER = $migrationMarker
  $env:SSL_CERT_FILE = 'synthetic-untrusted-root-must-not-survive.pem'
  $env:SSL_CERT_DIR = 'synthetic-untrusted-root-directory-must-not-survive'
  $env:PGHOSTADDR = '192.0.2.73'

  $backupScript = Join-Path $repositoryRoot 'server\scripts\backup-neon-recovery.ps1'
  $checkpointBranch = 'backup-pre-deployment-20261130-1445'
  $backupArguments = @('-ExecuteApprovedRecoveryBackup','-ApprovedRecoveryBranch',$checkpointBranch,'-CaBundlePath',$fixtureCaBundle,'-SelfTestPostgresBin',$toolsDirectory,'-SelfTestBackupDirectory',$backupDirectory,'-SelfTestPassword','synthetic-password-only')
  $validInputs = @(
    $checkpointBranch,
    'ep-medreach-recovery',
    'ep-medreach-recovery.eu-central-1.aws.neon.tech',
    '5432',
    'neondb',
    'backup_user',
    "BACK UP $checkpointBranch ep-medreach-recovery READ ONLY"
  )
  $backupResult = Invoke-WindowsPowerShellScript $backupScript $backupArguments $validInputs
  if ($backupResult.ExitCode -ne 0) { throw "Synthetic backup success path failed: $($backupResult.Stderr)" }
  $verificationFile = @(Get-ChildItem -LiteralPath $backupDirectory -Filter 'neon_recovery_pre_final_*.verification.json')
  $archiveFile = @(Get-ChildItem -LiteralPath $backupDirectory -Filter 'neon_recovery_pre_final_*.dump')
  if ($verificationFile.Count -ne 1 -or $archiveFile.Count -ne 1) { throw 'Synthetic backup did not create exactly one verified archive pair.' }
  $verificationBytes = [IO.File]::ReadAllBytes($verificationFile[0].FullName)
  if ($verificationBytes.Length -ge 3 -and $verificationBytes[0] -eq 0xEF -and $verificationBytes[1] -eq 0xBB -and $verificationBytes[2] -eq 0xBF) { throw 'Verification JSON unexpectedly contains a UTF-8 BOM.' }
  $verification = Get-Content -Raw -LiteralPath $verificationFile[0].FullName | ConvertFrom-Json
  if (@($verification.migrationNames).Count -ne 10 -or @($verification.originalCatalogOwnership).Count -ne 1) { throw 'Synthetic verification metadata is incomplete.' }

  Remove-Item -LiteralPath $callLog -Force
  $badEndpointInputs = @(
    $checkpointBranch,'ep-approved-recovery','ep-different-recovery.eu-central-1.aws.neon.tech','5432','neondb','backup_user'
  )
  $endpointResult = Invoke-WindowsPowerShellScript $backupScript $backupArguments $badEndpointInputs
  if ($endpointResult.ExitCode -eq 0 -or (Test-Path -LiteralPath $callLog)) { throw 'Mismatched endpoint ID was not refused before tool execution.' }

  $env:MEDREACH_SELF_TEST_TLS_FAILURE = '1'
  $tlsFailureResult = Invoke-WindowsPowerShellScript $backupScript $backupArguments $validInputs
  $env:MEDREACH_SELF_TEST_TLS_FAILURE = $null
  if ($tlsFailureResult.ExitCode -eq 0 -or $tlsFailureResult.Stderr -notmatch 'TLS certificate verification failed' -or $tlsFailureResult.Stderr -match 'synthetic endpoint detail') {
    throw "TLS failure was not reported through the sanitized diagnostic. Exit=$($tlsFailureResult.ExitCode) Stderr=$($tlsFailureResult.Stderr)"
  }

  $env:MEDREACH_SELF_TEST_BAD_MIGRATIONS = '1'
  $emptyMigrationResult = Invoke-WindowsPowerShellScript $backupScript $backupArguments $validInputs
  $env:MEDREACH_SELF_TEST_BAD_MIGRATIONS = $null
  if ($emptyMigrationResult.ExitCode -eq 0 -or $emptyMigrationResult.Stderr -match 'property.*Count') { throw 'Empty migration output did not fail safely under StrictMode.' }

  $env:DATABASE_URL = 'postgresql://should-not-survive@127.0.0.1:55459/postgres'
  $env:TEST_DATABASE_URL = 'postgresql://should-not-survive@127.0.0.1:55459/medreach_test'
  $env:NODE_OPTIONS = '--trace-warnings'
  $env:PGHOST = 'production-branch.invalid'
  $env:PGDATABASE = 'neondb'
  $env:PGSERVICE = 'production-service-must-not-survive'
  $rehearsalScript = Join-Path $repositoryRoot 'server\scripts\rehearse-neon-restore.ps1'
  $adminCredentialPath = Join-Path $testRoot 'admin.credential.xml'
  $restrictedCredentialPath = Join-Path $testRoot 'restricted.credential.xml'
  (New-Object Management.Automation.PSCredential('medreach_dev', (ConvertTo-SecureString 'synthetic-admin-password' -AsPlainText -Force))) | Export-Clixml -LiteralPath $adminCredentialPath
  (New-Object Management.Automation.PSCredential('medreach_tester', (ConvertTo-SecureString 'synthetic-restricted-password' -AsPlainText -Force))) | Export-Clixml -LiteralPath $restrictedCredentialPath
  $rehearsalArguments = @(
    '-BackupPath',$archiveFile[0].FullName,
    '-VerificationPath',$verificationFile[0].FullName,
    '-ExecuteDisposableRehearsal',
    '-ApprovedRecoveryBranch',$checkpointBranch,
    '-SelfTestPostgresBin',$toolsDirectory,
    '-SelfTestBackupDirectory',$backupDirectory,
    '-SelfTestNodeCommand',(Join-Path $toolsDirectory 'node.exe'),
    '-SelfTestAdminPassword','synthetic-admin-password',
    '-SelfTestRestrictedPassword','synthetic-restricted-password',
    '-AdminCredentialPath',$adminCredentialPath,
    '-RestrictedCredentialPath',$restrictedCredentialPath
  )
  if (Test-Path -LiteralPath $callLog) { Remove-Item -LiteralPath $callLog -Force }
  $env:MEDREACH_SELF_TEST_OLD_TOOLS = '1'
  $oldToolResult = Invoke-WindowsPowerShellScript $rehearsalScript $rehearsalArguments @()
  $env:MEDREACH_SELF_TEST_OLD_TOOLS = $null
  $oldToolCalls = if (Test-Path -LiteralPath $callLog) { Get-Content -Raw -LiteralPath $callLog } else { '' }
  if ($oldToolResult.ExitCode -eq 0 -or $oldToolResult.Stderr -notmatch '17\.12 or newer' -or $oldToolCalls -match '--dbname') {
    throw 'PostgreSQL 17.11 tools were not refused before any database connection or creation.'
  }
  $rehearsalResult = Invoke-WindowsPowerShellScript $rehearsalScript $rehearsalArguments @()
  if ($rehearsalResult.ExitCode -ne 0) { throw "Synthetic rehearsal success path failed: $($rehearsalResult.Stderr)" }
  $reportFile = @(Get-ChildItem -LiteralPath $backupDirectory -Filter '*.rehearsal.json')
  if ($reportFile.Count -ne 1) { throw 'Synthetic rehearsal did not create exactly one report.' }
  $report = Get-Content -Raw -LiteralPath $reportFile[0].FullName | ConvertFrom-Json
  $reportedRestoredOwnershipJson = $report.restoredCatalogOwnership | ConvertTo-Json -Depth 5 -Compress
  $reportedOriginalOwnershipJson = $report.originalCatalogOwnership | ConvertTo-Json -Depth 5 -Compress
  if ($report.disposableDatabaseDropped -ne $true -or (@($report.finishedWithMigrations) -join '|') -cne ($allMigrations -join '|') -or $reportedRestoredOwnershipJson -notmatch '"owner":"medreach_tester"' -or $reportedOriginalOwnershipJson -notmatch '"owner":"neondb_owner"') {
    throw 'Synthetic rehearsal report did not preserve ownership provenance or cleanup evidence.'
  }

  Remove-Item -LiteralPath $callLog -Force
  $outsideBackupArguments = @(
    '-BackupPath',$backupScript,
    '-VerificationPath',$verificationFile[0].FullName,
    '-ExecuteDisposableRehearsal',
    '-ApprovedRecoveryBranch',$checkpointBranch,
    '-SelfTestPostgresBin',$toolsDirectory,
    '-SelfTestBackupDirectory',$backupDirectory,
    '-SelfTestNodeCommand',(Join-Path $toolsDirectory 'node.exe'),
    '-SelfTestAdminPassword','synthetic-admin-password',
    '-SelfTestRestrictedPassword','synthetic-restricted-password'
  )
  $outsideBackupResult = Invoke-WindowsPowerShellScript $rehearsalScript $outsideBackupArguments @()
  if ($outsideBackupResult.ExitCode -eq 0 -or (Test-Path -LiteralPath $callLog)) { throw 'An archive outside the private rehearsal directory was not refused before tool execution.' }

  foreach ($sourceCount in @(23, 24)) {
    $env:MEDREACH_SELF_TEST_SOURCE_COUNT = [string]$sourceCount
    $releaseBackupArguments = $backupArguments + @('-ExpectedMigrationCount', [string]$sourceCount)
    if ($sourceCount -eq 24) {
      $env:MEDREACH_SELF_TEST_OMIT_LEDGER_DATA = '1'
      $missingLedger = Invoke-WindowsPowerShellScript $backupScript $releaseBackupArguments $validInputs
      $env:MEDREACH_SELF_TEST_OMIT_LEDGER_DATA = $null
      if ($missingLedger.ExitCode -eq 0 -or $missingLedger.Stderr -notmatch 'refund ledger') { throw 'Incomplete migration-24 archive was accepted.' }
    }
    $existingVerifications = @(Get-ChildItem -LiteralPath $backupDirectory -Filter '*.verification.json').FullName
    $releaseBackup = Invoke-WindowsPowerShellScript $backupScript $releaseBackupArguments $validInputs
    if ($releaseBackup.ExitCode -ne 0) { throw "Synthetic migration-$sourceCount backup failed: $($releaseBackup.Stderr)" }
    $releaseVerification = @(Get-ChildItem -LiteralPath $backupDirectory -Filter 'neon_recovery_pre_final_*.verification.json' |
      Where-Object { $_.FullName -notin $existingVerifications })
    if ($releaseVerification.Count -ne 1) { throw 'Release backup did not produce exactly one new verification file.' }
    $releaseMetadata = Get-Content -Raw -LiteralPath $releaseVerification[0].FullName | ConvertFrom-Json
    if (@($releaseMetadata.migrationNames).Count -ne $sourceCount) { throw 'Backup did not record the expected release prefix.' }
    $releaseRestoreArgs = @('-BackupPath', $releaseMetadata.path, '-VerificationPath', $releaseVerification[0].FullName,
      '-ExpectedSourceMigrationCount', [string]$sourceCount) + @($rehearsalArguments | Select-Object -Skip 4)
    Remove-Item -LiteralPath $migrationMarker
    $releaseRestore = Invoke-WindowsPowerShellScript $rehearsalScript $releaseRestoreArgs @()
    if ($releaseRestore.ExitCode -ne 0 -or $releaseRestore.Stdout -notmatch "$sourceCount-to-24 migration rehearsal passed") {
      throw "Synthetic migration-$sourceCount restore failed: $($releaseRestore.Stderr)"
    }
  }

  Write-Host 'Windows PowerShell 5.1 synthetic backup/rehearsal paths passed.'
  Write-Host 'Verified: endpoint/path refusal before tools, verify-full/pinned-CA/channel-binding environment, sanitized TLS diagnostics, 17.11 preflight refusal before database access, DPAPI credential-file execution, UTF-8 without BOM, SHA/archive metadata, original/restored ownership separation, inherited development/production target override, isolated migration target and cleanup.'
} finally {
  $env:MEDREACH_DATABASE_SCRIPT_SELF_TEST = $previousSelfTestGate
  $env:MEDREACH_SELF_TEST_CALL_LOG = $previousCallLog
  $env:MEDREACH_SELF_TEST_MIGRATION_MARKER = $previousMarker
  $env:MEDREACH_SELF_TEST_BAD_MIGRATIONS = $previousBadMigrations
  $env:MEDREACH_SELF_TEST_SOURCE_COUNT = $previousSourceCount
  $env:MEDREACH_SELF_TEST_OMIT_LEDGER_DATA = $previousOmitLedgerData
  $env:DATABASE_URL = $previousDatabaseUrl
  $env:TEST_DATABASE_URL = $previousTestDatabaseUrl
  $env:NODE_OPTIONS = $previousNodeOptions
  $env:MEDREACH_SELF_TEST_TLS_FAILURE = $previousTlsFailure
  $env:MEDREACH_SELF_TEST_OLD_TOOLS = $previousOldTools
  $env:PGHOST = $previousPgHost
  $env:PGHOSTADDR = $previousPgHostAddress
  $env:PGDATABASE = $previousPgDatabase
  $env:PGSERVICE = $previousPgService
  $env:SSL_CERT_FILE = $previousOpenSslCertFile
  $env:SSL_CERT_DIR = $previousOpenSslCertDirectory
  if (Test-Path -LiteralPath $testRoot) {
    $resolvedTestRoot = (Resolve-Path -LiteralPath $testRoot).Path
    $resolvedTemporaryRoot = (Resolve-Path -LiteralPath $temporaryRoot).Path.TrimEnd('\') + '\'
    if (-not $resolvedTestRoot.StartsWith($resolvedTemporaryRoot, [StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($resolvedTestRoot) -notlike 'medreach-db-script-test-*') {
      throw 'Synthetic fixture cleanup target validation failed.'
    }
    Remove-Item -LiteralPath $resolvedTestRoot -Recurse -Force
  }
}
