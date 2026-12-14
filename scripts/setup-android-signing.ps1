<#
Run this yourself, once. It gives every Android build the same signing key, so a newer .apk installs
over an older one and nobody has to uninstall (which loses their chats and saved keys).

It makes the key in your user folder and stores it in the repository's GitHub secrets.
BACK UP THAT FOLDER: if the key is lost, installed copies can no longer be updated.
Running it again reuses the same key.
#>
param(
    [string]$Folder = (Join-Path $env:USERPROFILE 'nexus-signing'),
    [string]$Repo = 'santigarciax-bit/nexus-2',
    [switch]$NoUpload
)
$ErrorActionPreference = 'Stop'

$keystore = Join-Path $Folder 'nexus-android.keystore'
$passwordFile = Join-Path $Folder 'password.txt'

if (Test-Path $keystore) {
    if (-not (Test-Path $passwordFile)) { throw "Found $keystore but not $passwordFile. Restore it from your backup; do not make a new key." }
    $password = (Get-Content $passwordFile -Raw).Trim()
    Write-Host "Using the key you already have in $Folder."
} else {
    $keytool = (Get-Command keytool -ErrorAction SilentlyContinue).Source
    if (-not $keytool) { $keytool = Get-ChildItem "$env:ProgramFiles\*\*\bin\keytool.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName }
    if (-not $keytool) { throw 'keytool was not found. Install Java (winget install EclipseAdoptium.Temurin.17.JDK), then run this again.' }
    New-Item -ItemType Directory -Force $Folder | Out-Null
    $bytes = New-Object byte[] 24
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $password = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    Set-Content -Path $passwordFile -Value $password -Encoding ascii
    & $keytool -genkeypair -storetype PKCS12 -keystore $keystore -storepass $password -keypass $password -alias nexus -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=NEXUS'
    if ($LASTEXITCODE -ne 0) { throw 'keytool could not make the key.' }
    Write-Host "Made a new key in $Folder."
}

if ($NoUpload) { Write-Host 'Not uploading (-NoUpload).'; return }

$encoded = [Convert]::ToBase64String([IO.File]::ReadAllBytes($keystore))
$secrets = @{ ANDROID_KEYSTORE_BASE64 = $encoded; ANDROID_KEYSTORE_PASSWORD = $password; ANDROID_KEY_ALIAS = 'nexus' }
foreach ($name in $secrets.Keys) {
    gh secret set $name --repo $Repo --body $secrets[$name]
    if ($LASTEXITCODE -ne 0) { throw "Could not save $name. Sign in with 'gh auth login' and run this again." }
}
Write-Host "Done. The next phone build is signed with your key. Back up $Folder now."
