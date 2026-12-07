# Builds dist\AtetStudio-Setup-<version>.exe: one installer holding the whole app.
#
#   1. the UI (npm run build in desktop\)
#   2. a staging folder with the engine, UI, connector, SketchUp plugin and the runtimes:
#        runtime\python   this PC's Python 3.12 (core files only) + the engine's packages in its Lib\site-packages
#        runtime\node     this PC's node.exe
#   3. AtetStudio.exe (launcher) and AtetStudio-Uninstall.exe, compiled with the C# compiler included in Windows
#   4. payload.zip of the staging folder, embedded in AtetStudio-Setup-<version>.exe
#
# Needs: Python 3.12 (py launcher), Node.js + npm. Nothing is downloaded except the npm and pip packages.
#   powershell -ExecutionPolicy Bypass -File build.ps1 [-SkipUi]
param([switch]$SkipUi)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$version = (Get-Content (Join-Path $here 'VERSION') -Raw).Trim()   # the one version number (engine, launcher, installer)
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "VERSION must look like 1.2.3 (found '$version')" }
$dist = Join-Path $here 'dist'
$stage = Join-Path $env:TEMP 'atet-build\AtetStudio'          # short path: the runtime has deep folders
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
New-Item -ItemType Directory -Force $dist | Out-Null
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force $stage | Out-Null
# long form of the path: TEMP can be an 8.3 short path (C:\Users\RUNNER~1\...) while Get-ChildItem returns long
# paths, and the payload's entry names are cut from those at $stage.Length
$stage = (Get-Item $stage).FullName
$buildInfo = Join-Path $env:TEMP 'atet-build\BuildInfo.cs'
Set-Content -Encoding UTF8 $buildInfo @"
[assembly: System.Reflection.AssemblyVersion("$version.0")]
[assembly: System.Reflection.AssemblyFileVersion("$version.0")]
namespace AtetBuild { static class BuildInfo { public const string Version = "$version"; } }
"@
Write-Output "Version $version"

function Copy-Tree([string]$from, [string]$to, [string[]]$skipDirs = @()) {
    $args = @($from, $to, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/XD', '__pycache__') + $skipDirs
    & robocopy @args | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "copy failed: $from ($LASTEXITCODE)" }
}

# 1. UI
if (-not $SkipUi) {
    Push-Location (Join-Path $here 'desktop')
    try { npm run build; if ($LASTEXITCODE -ne 0) { throw 'UI build failed' } } finally { Pop-Location }
}
Write-Output 'OK  UI'

# 2. app files
Copy-Tree (Join-Path $here 'engine\atet_engine') "$stage\engine\atet_engine"
Copy-Item (Join-Path $here 'engine\run.py'), (Join-Path $here 'engine\requirements.txt') "$stage\engine"
Copy-Tree (Join-Path $here 'desktop\dist') "$stage\ui"
Copy-Tree (Join-Path $here 'connector\server') "$stage\connector\server"
Copy-Item (Join-Path $here 'connector\config.default.json') "$stage\connector"
Copy-Tree (Join-Path $here 'sketchup-plugin') "$stage\sketchup-plugin"
Copy-Item (Join-Path $here 'README.md'), (Join-Path $here 'VERSION') $stage

# runtimes: Python core (no tests, IDLE, Tk, pip bootstrap, user packages) + a clean install of the engine's packages
# ATET_PYTHON (a python.exe 3.12) overrides the py launcher; the GitHub release workflow sets it
if ($env:ATET_PYTHON) { $pyExe = $env:ATET_PYTHON; $pyArgs = @() } else { $pyExe = 'py'; $pyArgs = @('-3.12') }
function Invoke-Py { & $pyExe @pyArgs @args }
$py = (Invoke-Py -c "import sys; print(sys.base_prefix)").Trim()
$rp = "$stage\runtime\python"
New-Item -ItemType Directory -Force $rp | Out-Null
Get-ChildItem $py -File | Where-Object { $_.Extension -in '.exe', '.dll' } | Copy-Item -Destination $rp
Copy-Tree "$py\DLLs" "$rp\DLLs"
Copy-Tree "$py\Lib" "$rp\Lib" @("$py\Lib\site-packages", "$py\Lib\test", "$py\Lib\idlelib", "$py\Lib\tkinter", "$py\Lib\turtledemo", "$py\Lib\ensurepip", "$py\Lib\lib2to3")
Invoke-Py -m pip install --quiet --disable-pip-version-check --no-compile --target "$rp\Lib\site-packages" -r (Join-Path $here 'engine\requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'pip install failed' }
New-Item -ItemType Directory -Force "$stage\runtime\node" | Out-Null
Copy-Item (Get-Command node).Source "$stage\runtime\node\node.exe"
Write-Output 'OK  runtimes'

# check the staged runtime imports everything the engine needs, with nothing from this PC's own Python
$env:PYTHONNOUSERSITE = '1'
& "$rp\python.exe" -I -c "import fastapi, uvicorn, claude_agent_sdk, sqlite3, ctypes; print('runtime ok')"
if ($LASTEXITCODE -ne 0) { throw 'the staged Python runtime is incomplete' }

# 3. launcher + uninstaller
$icon = Join-Path $here 'installer\app.ico'
$refs = '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll'
& $csc /nologo /target:winexe /codepage:65001 /optimize+ "/win32icon:$icon" "/out:$stage\AtetStudio.exe" @refs (Join-Path $here 'installer\Launcher.cs') $buildInfo
if ($LASTEXITCODE -ne 0) { throw 'launcher compile failed' }
$setupRefs = $refs + '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll', '/reference:Microsoft.CSharp.dll', '/reference:System.Core.dll'
& $csc /nologo /target:winexe /codepage:65001 /optimize+ "/win32icon:$icon" "/out:$stage\AtetStudio-Uninstall.exe" @setupRefs (Join-Path $here 'installer\Setup.cs') $buildInfo
if ($LASTEXITCODE -ne 0) { throw 'uninstaller compile failed' }
Write-Output 'OK  launcher'

# Claude Desktop extension: the connector as atet-connect.mcpb (a zip with manifest.json), in dist\ and in the app
$mcpb = Join-Path $dist 'atet-connect.mcpb'
if (Test-Path $mcpb) { Remove-Item $mcpb -Force }
$conn = Join-Path $here 'connector'
$m = [System.IO.Compression.ZipFile]::Open($mcpb, 'Create')
try {
    $items = @(Get-Item "$conn\manifest.json", "$conn\config.default.json") + @(Get-ChildItem "$conn\server" -Recurse -File)
    foreach ($f in $items) {
        $name = $f.FullName.Substring($conn.Length + 1) -replace '\\', '/'
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($m, $f.FullName, $name, 'Optimal') | Out-Null
    }
} finally { $m.Dispose() }
Copy-Item $mcpb $stage
Write-Output 'OK  atet-connect.mcpb'

# 4. payload + installer
$zip = Join-Path $env:TEMP 'atet-build\payload.zip'
if (Test-Path $zip) { Remove-Item $zip -Force }
$z = [System.IO.Compression.ZipFile]::Open($zip, 'Create')
try {
    $root = $stage.Length + 1
    Get-ChildItem $stage -Recurse -File | ForEach-Object {
        $name = $_.FullName.Substring($root) -replace '\\', '/'
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($z, $_.FullName, $name, 'Optimal') | Out-Null
    }
} finally { $z.Dispose() }
# the installer refuses a payload without these, but check here so a bad one is never published
$z = [System.IO.Compression.ZipFile]::OpenRead($zip)
try {
    $names = @{}; foreach ($e in $z.Entries) { $names[$e.FullName] = $true }
    foreach ($need in 'AtetStudio.exe', 'VERSION', 'engine/run.py', 'ui/index.html', 'connector/server/index.js', 'sketchup-plugin/atet_connect.rb', 'sketchup-plugin/atet_connect/main.rb', 'runtime/python/python.exe', 'runtime/node/node.exe') {
        if (-not $names.ContainsKey($need)) { throw "payload is missing $need" }
    }
} finally { $z.Dispose() }
Write-Output ("OK  payload {0:N0} MB" -f ((Get-Item $zip).Length / 1MB))

$setup = Join-Path $dist "AtetStudio-Setup-$version.exe"
& $csc /nologo /target:winexe /codepage:65001 /optimize+ "/win32icon:$icon" "/out:$setup" @setupRefs "/resource:$zip,payload.zip" (Join-Path $here 'installer\Setup.cs') $buildInfo
if ($LASTEXITCODE -ne 0) { throw 'installer compile failed' }
Write-Output ("OK  {0} ({1:N0} MB)" -f $setup, ((Get-Item $setup).Length / 1MB))
