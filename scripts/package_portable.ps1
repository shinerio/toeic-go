<#
.SYNOPSIS
    Assemble the zero-install portable Windows folder:
      -Edition full    -> release\toeic-go\          (Listening + Reading full edition)
      -Edition reading -> release\toeic-go-reading\  (Reading-only slim edition)
    NEVER touches existing data\user.db!
#>
param(
    [ValidateSet("full", "reading")]
    [string]$Edition = "full",
    [string]$OutDir = ""
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$ExeSrc = Join-Path $Root "src-tauri\target\release\toeic-go.exe"

if ($Edition -eq "reading") {
    $ResSrc = Join-Path $Root "release\.pack_reading\resources"
    if (-not $OutDir) { $OutDir = Join-Path $Root "release\toeic-go-reading" }
} else {
    $PackFull = Join-Path $Root "release\.pack_full\resources"
    $ResSrc = if (Test-Path (Join-Path $PackFull "bank.db")) { $PackFull } else { Join-Path $Root "resources" }
    if (-not $OutDir) { $OutDir = Join-Path $Root "release\toeic-go" }
}

$OutRes = Join-Path $OutDir "resources"
$OutData = Join-Path $OutDir "data"

if (-not (Test-Path $ExeSrc)) {
    throw "未找到编译产物：$ExeSrc，请先运行 cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml"
}
if (-not (Test-Path (Join-Path $ResSrc "bank.db"))) {
    throw "未找到 $Edition 版本静态题库：$ResSrc\bank.db，请先运行 build_packs.py。"
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
New-Item -ItemType Directory -Force -Path $OutData | Out-Null

# Replace exe & read-only resources cleanly, NEVER touching data/user.db
Copy-Item -Force $ExeSrc (Join-Path $OutDir "toeic-go.exe")
if (Test-Path $OutRes) {
    Remove-Item -Recurse -Force $OutRes
}
Copy-Item -Recurse -Force $ResSrc $OutRes

$exeMB = [math]::Round((Get-Item (Join-Path $OutDir "toeic-go.exe")).Length / 1MB, 2)
$resMB = [math]::Round(((Get-ChildItem -Recurse -File $OutRes | Measure-Object Length -Sum).Sum) / 1MB, 2)
Write-Host "Portable package ($Edition) ready at: $OutDir"
Write-Host "  - toeic-go.exe ($exeMB MB)"
Write-Host "  - resources/   ($resMB MB)"
Write-Host "  - data/        (user.db preserved untouched)"
