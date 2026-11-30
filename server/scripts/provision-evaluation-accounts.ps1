param([switch]$AuthorizeDemoProvisioning)
$ErrorActionPreference = 'Stop'
# Never write the plaintext payload to a file, command line, console or history.
$evaluationPasswords = @{}
try {
    foreach ($role in @('patient', 'doctor', 'admin')) {
        $securePassword = Read-Host "Private $role evaluation password (12-128 characters)" -AsSecureString
        $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
        try { $evaluationPasswords[$role] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer) }
        finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer); $securePassword.Dispose() }
    }
    Push-Location (Join-Path $PSScriptRoot '..')
    try {
        if ($AuthorizeDemoProvisioning) { $evaluationPasswords | ConvertTo-Json -Compress | node --env-file-if-exists=.env scripts/provision-evaluation-accounts.js --authorize-demo-provisioning }
        else { $evaluationPasswords | ConvertTo-Json -Compress | node --env-file-if-exists=.env scripts/provision-evaluation-accounts.js }
        if ($LASTEXITCODE -ne 0) { throw 'Provisioning did not complete.' }
    } finally { Pop-Location }
} finally { $evaluationPasswords.Clear() }
