<#
.SYNOPSIS
  Veroeffentlicht einen GitHub-Release fuer Vengeance Desktop (Installer + Blockmap + latest.yml).

.DESCRIPTION
  Liest Version und Dateinamen aus dist\latest.yml, prueft, dass alle Assets existieren,
  legt den Release an (falls nicht vorhanden) und laedt die Assets hoch.
  Der Token wird nur aus der Umgebung gelesen und nie ausgegeben.

  Token anlegen: https://github.com/settings/tokens?type=beta
    - Repository access: nur VengeanceUtilities/VengeanceDesktop
    - Permissions: Contents = Read and write
  Dann in der Shell setzen:
    $env:GH_TOKEN = 'github_pat_...'
    .\scripts\publish-release.ps1 -DryRun
    .\scripts\publish-release.ps1

.EXAMPLE
  .\scripts\publish-release.ps1 -NotesFile docs\release-1.0.2.md
#>
[CmdletBinding()]
param(
  [string]$Repo = 'VengeanceUtilities/VengeanceDesktop',
  [string]$DistDir = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist'),
  [string]$NotesFile,
  [string]$TargetCommitish = 'main',
  [switch]$DryRun,
  [switch]$AllowUpdate,
  [switch]$Yes
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Fail($msg) { Write-Host "FEHLER: $msg" -ForegroundColor Red; exit 1 }
function Step($msg) { Write-Host "`n== $msg" -ForegroundColor Cyan }

if (-not (Test-Path $DistDir)) { Fail "dist-Ordner nicht gefunden: $DistDir" }
$DistDir = (Resolve-Path $DistDir).Path

$latestPath = Join-Path $DistDir 'latest.yml'
if (-not (Test-Path $latestPath)) { Fail 'latest.yml fehlt in dist - erst npm run dist ausfuehren.' }
$latestRaw = Get-Content $latestPath -Raw

$version = ([regex]::Match($latestRaw, '(?m)^version:\s*(.+)$')).Groups[1].Value.Trim()
if (-not $version) { Fail 'Version in latest.yml nicht gefunden.' }

$installer = ([regex]::Match($latestRaw, '(?m)^path:\s*(.+)$')).Groups[1].Value.Trim()
if (-not $installer) { Fail 'Installer-Name (path) in latest.yml nicht gefunden.' }

$assets = @($installer, "$installer.blockmap", 'latest.yml')
foreach ($a in $assets) {
  $full = Join-Path $DistDir $a
  if (-not (Test-Path $full)) { Fail "Asset fehlt: $a" }
}

Step "Release v$version"
Write-Host "Repo      : $Repo"
Write-Host "Installer : $installer"
$installerPath = Join-Path $DistDir $installer
$sha256 = (Get-FileHash $installerPath -Algorithm SHA256).Hash
$sizeMB = [math]::Round((Get-Item $installerPath).Length / 1MB, 2)
Write-Host "Groesse   : $sizeMB MB"
Write-Host "SHA-256   : $sha256"

$declaredSha = ([regex]::Match($latestRaw, '(?m)^\s*sha512:\s*(.+)$')).Groups[1].Value.Trim()
if (-not $declaredSha) { Fail 'sha512 in latest.yml nicht gefunden.' }
$actualSha = [Convert]::ToBase64String([Security.Cryptography.SHA512]::Create().ComputeHash([IO.File]::ReadAllBytes($installerPath)))
if ($declaredSha -ne $actualSha) {
  Fail 'SHA-512 in latest.yml passt nicht zum Installer. Build wiederholen (npm run dist), nicht manuell reparieren.'
}
Write-Host 'Integritaet: latest.yml passt zum Installer (SHA-512 ok)' -ForegroundColor Green

if (-not $NotesFile) {
  $candidate = Join-Path (Split-Path -Parent $PSScriptRoot) "docs\release-$version.md"
  if (Test-Path $candidate) { $NotesFile = $candidate }
}
$notes = ''
if ($NotesFile -and (Test-Path $NotesFile)) {
  $notes = Get-Content $NotesFile -Raw
  Write-Host "Release-Notes: $NotesFile"
} else {
  Write-Host 'Release-Notes: keine (Text in der GitHub-UI ergaenzen)' -ForegroundColor Yellow
}

if ($DryRun) {
  Write-Host "`nDRY RUN - es wird nichts hochgeladen." -ForegroundColor Yellow
  Write-Host 'Assets:'
  foreach ($a in $assets) {
    $f = Get-Item (Join-Path $DistDir $a)
    Write-Host ('  {0}  ({1:N0} Bytes)' -f $f.Name, $f.Length)
  }
  exit 0
}

$token = $env:GH_TOKEN
if (-not $token) { $token = $env:GITHUB_TOKEN }
if (-not $token) {
  $secure = Read-Host -AsSecureString 'GitHub Token (wird nicht angezeigt)'
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}
if (-not $token) { Fail 'Kein Token gesetzt (GH_TOKEN).' }

$headers = @{
  'Authorization'        = "Bearer $token"
  'Accept'               = 'application/vnd.github+json'
  'X-GitHub-Api-Version' = '2022-11-28'
  'User-Agent'           = 'vengeance-release-script'
}

if (-not $Yes) {
  $answer = Read-Host "Release v$version an $Repo hochladen? (ja/nein)"
  if ($answer -notin @('ja', 'j', 'yes', 'y')) { Write-Host 'Abgebrochen.'; exit 0 }
}

Step 'Token pruefen'
try {
  $me = Invoke-RestMethod -Uri 'https://api.github.com/user' -Headers $headers -Method Get
  Write-Host "Angemeldet als: $($me.login)"
} catch { Fail "Token ungueltig oder keine Verbindung: $($_.Exception.Message)" }

Step 'Release suchen'
$tag = "v$version"
$release = $null
try {
  $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/tags/$tag" -Headers $headers -Method Get
  Write-Host "Release $tag existiert bereits (ID $($release.id))." -ForegroundColor Yellow
  if (-not $AllowUpdate) {
    Fail "Release $tag existiert. Mit -AllowUpdate fehlende Assets ergaenzen (vorhandene werden nicht ersetzt)."
  }
} catch {
  if ($_.Exception.Response.StatusCode.value__ -ne 404) { Fail "GitHub-Abfrage fehlgeschlagen: $($_.Exception.Message)" }
}

if (-not $release) {
  Step "Release $tag anlegen"
  $body = @{
    tag_name         = $tag
    target_commitish = $TargetCommitish
    name             = "Vengeance Desktop $version"
    body             = $notes
    draft            = $false
    prerelease       = $false
  } | ConvertTo-Json -Depth 5
  # Wichtig: als UTF-8-Bytes senden. Ein PowerShell-String mit Umlauten geht sonst
  # in der falschen Kodierung raus und GitHub antwortet mit 422.
  $bodyBytes = [Text.Encoding]::UTF8.GetBytes($body)
  try {
    $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases" -Headers $headers -Method Post -Body $bodyBytes -ContentType 'application/json; charset=utf-8'
    Write-Host "Angelegt: $($release.html_url)" -ForegroundColor Green
  } catch {
    $resp = $_.Exception.Response
    $detail = ''
    if ($resp) { try { $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $detail = $sr.ReadToEnd() } catch {} }
    Fail "Release konnte nicht angelegt werden: $($_.Exception.Message) $detail"
  }
}

$existing = @($release.assets | ForEach-Object { $_.name })
foreach ($a in $assets) {
  if ($existing -contains $a) { Write-Host "uebersprungen (existiert): $a" -ForegroundColor Yellow; continue }
  $path = Join-Path $DistDir $a
  $uploadUrl = "https://uploads.github.com/repos/$Repo/releases/$($release.id)/assets?name=$([uri]::EscapeDataString($a))"
  $contentType = if ($a -eq 'latest.yml') { 'text/yaml; charset=utf-8' } else { 'application/octet-stream' }
  Step "Upload $a"
  try {
    $asset = Invoke-RestMethod -Uri $uploadUrl -Headers $headers -Method Post -InFile $path -ContentType $contentType -TimeoutSec 900
    Write-Host "  ok ($([math]::Round($asset.size/1MB,2)) MB)" -ForegroundColor Green
  } catch { Fail "Upload fehlgeschlagen fuer ${a}: $($_.Exception.Message)" }
}

Step 'Ergebnis pruefen'
$final = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/tags/$tag" -Headers $headers -Method Get
$ok = $true
foreach ($a in $assets) {
  $remote = $final.assets | Where-Object { $_.name -eq $a }
  if (-not $remote) { Write-Host "  FEHLT: $a" -ForegroundColor Red; $ok = $false; continue }
  $local = (Get-Item (Join-Path $DistDir $a)).Length
  if ($remote.size -ne $local) { Write-Host "  GROESSE ABWEICHEND: $a ($($remote.size) != $local)" -ForegroundColor Red; $ok = $false }
  else { Write-Host "  ok: $a ($local Bytes)" -ForegroundColor Green }
}

Write-Host "`nRelease: $($final.html_url)"
Write-Host "SHA-256: $sha256"
if ($ok) {
  Write-Host 'Fertig. Der Auto-Updater findet v'"$version"' ab jetzt.' -ForegroundColor Green
} else {
  Write-Host 'Unvollstaendig - Assets oben pruefen.' -ForegroundColor Red; exit 1
}