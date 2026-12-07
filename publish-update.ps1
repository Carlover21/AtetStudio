# Publishes dist\AtetStudio-Setup-<VERSION>.exe as a GitHub Release (tag atet-v<VERSION>). Every installed Atet Studio,
# on any PC, then sees « Mise à jour <VERSION> disponible » and installs it from Réglages › Mises à jour.
#
#   1. raise the number in VERSION (e.g. 0.1.0 -> 0.1.1)
#   2. powershell -ExecutionPolicy Bypass -File build.ps1
#   3. $env:GITHUB_TOKEN = '<a token with write access to the repo's contents>'
#      powershell -ExecutionPolicy Bypass -File publish-update.ps1 -Notes "What changed"
#
# The token is read from GITHUB_TOKEN only; it is never stored. -Repo defaults to the app's update source.
param(
    [string]$Notes = '',
    [string]$Repo = 'mathew-endreson/CreativeStudio'
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$version = (Get-Content (Join-Path $here 'VERSION') -Raw).Trim()
$setup = Join-Path $here "dist\AtetStudio-Setup-$version.exe"
if (-not (Test-Path $setup)) { throw "Introuvable : $setup. Lancez d'abord build.ps1." }
if (-not $env:GITHUB_TOKEN) { throw 'Mettez votre jeton GitHub dans $env:GITHUB_TOKEN (il n''est pas enregistré).' }

$h = @{ Authorization = "Bearer $env:GITHUB_TOKEN"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'AtetStudio-publish' }
$tag = "atet-v$version"   # own prefix: the repo also carries CreativeStudio's v0.1.x releases
try {
    Invoke-RestMethod -Headers $h "https://api.github.com/repos/$Repo/releases/tags/$tag" | Out-Null
    throw "La version $tag est déjà publiée sur $Repo : augmentez le numéro dans VERSION puis relancez build.ps1."
} catch [System.Net.WebException] {
    if ($_.Exception.Response.StatusCode.value__ -ne 404) { throw }
}

# never "latest": CreativeStudio's own updater reads the repo's latest release
$body = @{ tag_name = $tag; name = "Atet Studio $version"; body = $Notes; draft = $false; prerelease = $false; make_latest = 'false' } | ConvertTo-Json
$rel = Invoke-RestMethod -Method Post -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) "https://api.github.com/repos/$Repo/releases"
Write-Output "Release créée : $($rel.html_url)"

$name = [IO.Path]::GetFileName($setup)
$size = '{0:N0} Mo' -f ((Get-Item $setup).Length / 1MB)
Write-Output "Envoi de $name ($size)…"
$up = $rel.upload_url -replace '\{.*\}$', ''
Invoke-RestMethod -Method Post -Headers $h -ContentType 'application/octet-stream' -InFile $setup -TimeoutSec 3600 "$($up)?name=$name" | Out-Null
Write-Output "Publié : Atet Studio $version. Les postes installés le verront dans l'heure (ou tout de suite avec « Rechercher les mises à jour »)."
