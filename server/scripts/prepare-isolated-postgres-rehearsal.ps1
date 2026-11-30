[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string]$PostgresBin,
  [Parameter(Mandatory)] [string]$DataDirectory,
  [Parameter(Mandatory)] [string]$CredentialDirectory,
  [int]$Port = 55460,
  [string]$AdminRole = 'medreach_rehearsal_admin',
  [string]$RestrictedRole = 'medreach_rehearsal_runner',
  [switch]$InitializeAndStart
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion -lt [Version]'5.1') { throw 'Windows PowerShell 5.1 or PowerShell 7+ is required.' }
if (-not $InitializeAndStart) { throw 'Initialization is locked. Re-run with -InitializeAndStart after reviewing the exact paths and port.' }
if ($Port -in @(5432, 55459) -or $Port -lt 1 -or $Port -gt 65535) { throw 'The isolated port must not be a known existing PostgreSQL port.' }
foreach ($role in @($AdminRole, $RestrictedRole)) {
  if ($role -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { throw 'Invalid PostgreSQL role name.' }
}

function Get-RandomPassword {
  $bytes = New-Object byte[] 36
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return ([Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','A').Replace('/','z') + '!7a')
}

function ConvertTo-ReadOnlySecureString([string]$Value) {
  $secure = New-Object Security.SecureString
  foreach ($character in $Value.ToCharArray()) { $secure.AppendChar($character) }
  $secure.MakeReadOnly()
  return $secure
}

function Protect-Directory([string]$Path) {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl = New-Object Security.AccessControl.DirectorySecurity
  $acl.SetAccessRuleProtection($true, $false)
  $inheritance = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
  $propagation = [Security.AccessControl.PropagationFlags]::None
  $allow = [Security.AccessControl.AccessControlType]::Allow
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($identity, 'FullControl', $inheritance, $propagation, $allow)))
  $system = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($system, 'FullControl', $inheritance, $propagation, $allow)))
  [IO.Directory]::SetAccessControl($Path, $acl)
}

$resolvedBin = (Resolve-Path -LiteralPath $PostgresBin).Path
$postgres = Join-Path $resolvedBin 'postgres.exe'
$initdb = Join-Path $resolvedBin 'initdb.exe'
$pgCtl = Join-Path $resolvedBin 'pg_ctl.exe'
$psql = Join-Path $resolvedBin 'psql.exe'
foreach ($tool in @($postgres, $initdb, $pgCtl, $psql)) {
  if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { throw 'Required PostgreSQL executable is missing.' }
}
$version = (& $postgres --version 2>&1).ToString()
if ($LASTEXITCODE -ne 0 -or $version -notmatch 'PostgreSQL\) 17\.(?<minor>\d+)' -or [int]$Matches.minor -lt 12) {
  throw 'PostgreSQL 17.12 or newer same-major binaries are required.'
}

if (Test-Path -LiteralPath $DataDirectory) { throw 'Data directory already exists; refusing to initialize or overwrite it.' }
if (Test-Path -LiteralPath $CredentialDirectory) { throw 'Credential directory already exists; refusing to overwrite credentials.' }
$listeners = @(netstat -ano -p tcp | Select-String (':{0}\s' -f $Port))
if ($listeners.Count -ne 0) { throw 'The isolated port is already in use.' }

$dataParent = Split-Path -Parent $DataDirectory
$credentialParent = Split-Path -Parent $CredentialDirectory
foreach ($parent in @($dataParent, $credentialParent) | Select-Object -Unique) {
  if (-not (Test-Path -LiteralPath $parent -PathType Container)) { New-Item -ItemType Directory -Path $parent | Out-Null }
}
New-Item -ItemType Directory -Path $CredentialDirectory | Out-Null
Protect-Directory $CredentialDirectory

$adminPlain = Get-RandomPassword
$restrictedPlain = Get-RandomPassword
$adminSecure = ConvertTo-ReadOnlySecureString $adminPlain
$restrictedSecure = ConvertTo-ReadOnlySecureString $restrictedPlain
$adminCredential = New-Object Management.Automation.PSCredential($AdminRole, $adminSecure)
$restrictedCredential = New-Object Management.Automation.PSCredential($RestrictedRole, $restrictedSecure)
$adminCredentialPath = Join-Path $CredentialDirectory 'admin.credential.xml'
$restrictedCredentialPath = Join-Path $CredentialDirectory 'restricted.credential.xml'
$passwordFile = Join-Path $CredentialDirectory 'initdb-password.tmp'
$logDirectory = Join-Path (Split-Path -Parent $DataDirectory) 'logs'
if (-not (Test-Path -LiteralPath $logDirectory)) { New-Item -ItemType Directory -Path $logDirectory | Out-Null }
$logPath = Join-Path $logDirectory ("postgresql-17.12-$Port.log")
$adminCredential | Export-Clixml -LiteralPath $adminCredentialPath
$restrictedCredential | Export-Clixml -LiteralPath $restrictedCredentialPath
Protect-Directory $CredentialDirectory

try {
  [IO.File]::WriteAllText($passwordFile, $adminPlain + [Environment]::NewLine, (New-Object Text.UTF8Encoding($false)))
  Protect-Directory $CredentialDirectory
  & $initdb --pgdata $DataDirectory --username $AdminRole --pwfile $passwordFile --auth-host scram-sha-256 --auth-local scram-sha-256 --encoding UTF8 --locale C
  if ($LASTEXITCODE -ne 0) { throw 'Initializing the isolated PostgreSQL data directory failed.' }
} finally {
  if (Test-Path -LiteralPath $passwordFile) { Remove-Item -LiteralPath $passwordFile -Force }
}
Protect-Directory $DataDirectory

& $pgCtl start --pgdata $DataDirectory --log $logPath --options "-h 127.0.0.1 -p $Port"
if ($LASTEXITCODE -ne 0) { throw 'Starting the isolated PostgreSQL instance failed.' }

$previousPassword = [Environment]::GetEnvironmentVariable('PGPASSWORD', 'Process')
try {
  [Environment]::SetEnvironmentVariable('PGPASSWORD', $adminPlain, 'Process')
  $escapedPassword = $restrictedPlain.Replace("'", "''")
  "CREATE ROLE $RestrictedRole LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '$escapedPassword';" |
    & $psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --host 127.0.0.1 --port $Port --username $AdminRole --dbname template1
  if ($LASTEXITCODE -ne 0) { throw 'Creating the restricted rehearsal role failed.' }
  $identity = @(& $psql --no-psqlrc --tuples-only --no-align --quiet --set ON_ERROR_STOP=1 --host 127.0.0.1 --port $Port --username $AdminRole --dbname template1 --command "SELECT current_database() || '|' || current_user || '|' || host(inet_server_addr()) || '|' || inet_server_port() || '|' || current_setting('server_version_num');")
  $identityParts = if ($identity.Count -eq 1) { @($identity[0].Trim().Split('|')) } else { @() }
  $serverVersionNumber = if ($identityParts.Count -eq 5 -and $identityParts[4] -match '^17\d{4}$') { [int]$identityParts[4] } else { 0 }
  if ($LASTEXITCODE -ne 0 -or $identityParts.Count -ne 5 -or $identityParts[0] -cne 'template1' -or $identityParts[1] -cne $AdminRole -or $identityParts[2] -cne '127.0.0.1' -or $identityParts[3] -cne "$Port" -or $serverVersionNumber -lt 170012) { throw 'Isolated administrative endpoint verification failed.' }
  $flags = @(& $psql --no-psqlrc --tuples-only --no-align --quiet --set ON_ERROR_STOP=1 --host 127.0.0.1 --port $Port --username $AdminRole --dbname template1 --command "SELECT rolsuper || '|' || rolcreatedb || '|' || rolcreaterole || '|' || rolinherit || '|' || rolreplication || '|' || rolbypassrls FROM pg_roles WHERE rolname='$RestrictedRole';")
  if ($LASTEXITCODE -ne 0 -or $flags.Count -ne 1 -or $flags[0].Trim() -ne 'false|false|false|false|false|false') { throw 'Restricted rehearsal role verification failed.' }
  [Environment]::SetEnvironmentVariable('PGPASSWORD', $restrictedPlain, 'Process')
  $restrictedIdentity = @(& $psql --no-psqlrc --tuples-only --no-align --quiet --set ON_ERROR_STOP=1 --host 127.0.0.1 --port $Port --username $RestrictedRole --dbname template1 --command "SELECT current_user || '|' || inet_server_port();")
  if ($LASTEXITCODE -ne 0 -or $restrictedIdentity.Count -ne 1 -or $restrictedIdentity[0].Trim() -ne "$RestrictedRole|$Port") { throw 'Restricted rehearsal login verification failed.' }
} finally {
  [Environment]::SetEnvironmentVariable('PGPASSWORD', $previousPassword, 'Process')
  $adminPlain = $null
  $restrictedPlain = $null
}

Write-Host 'Isolated PostgreSQL 17.12 rehearsal instance is ready on 127.0.0.1:55460.'
Write-Host "DPAPI credential files: $CredentialDirectory"
