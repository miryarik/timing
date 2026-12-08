# Copies the Visual C++ runtime DLLs into src-tauri/vcruntime/ so the Windows installer
# can ship them. The bundled PostgreSQL programs (initdb, pg_ctl, postgres) need them,
# and many PCs don't have the Visual C++ Redistributable installed. Microsoft allows
# shipping these files from Visual Studio's Redist folder next to an app.
# Run before `npx tauri build` on Windows (the GitHub workflow does).
$ErrorActionPreference = "Stop"
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vs) { throw "Visual Studio C++ build tools not found" }
$crt = Get-ChildItem "$vs\VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT" -Directory |
    Sort-Object FullName |
    Select-Object -Last 1
if (-not $crt) { throw "Visual C++ runtime not found under $vs\VC\Redist\MSVC" }
$out = Join-Path $PSScriptRoot "..\src-tauri\vcruntime"
New-Item -ItemType Directory -Force $out | Out-Null
foreach ($dll in "vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll") {
    Copy-Item (Join-Path $crt.FullName $dll) $out -Force
}
Write-Host "Copied the Visual C++ runtime from $($crt.FullName) to $out"
