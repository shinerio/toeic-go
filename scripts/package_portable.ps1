<#
.SYNOPSIS
    Assemble the zero-install portable Windows folder `release\toeic-go\`.
#>
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$ExeSrc = Join-Path $Root "src-tauri\target\release\toeic-go.exe"
$ResSrc = Join-Path $Root "resources"
$OutDir = Join-Path $Root "release\toeic-go"
$OutRes = Join-Path $OutDir "resources"
$OutData = Join-Path $OutDir "data"

if (-not (Test-Path $ExeSrc)) {
    throw "未找到编译产物：$ExeSrc，请先运行 cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml"
}
if (-not (Test-Path (Join-Path $ResSrc "bank.db"))) {
    throw "未找到静态题库：$ResSrc\bank.db，请先运行 T1 数据管线。"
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
Write-Host "Portable package ready at: $OutDir"
Write-Host "  - toeic-go.exe ($exeMB MB)"
Write-Host "  - resources/   (bank.db + 433 page images + 3 guides)"
Write-Host "  - data/        (user.db created automatically on first run)"
