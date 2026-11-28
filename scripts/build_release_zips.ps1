<#
.SYNOPSIS
    Build clean GitHub Release zip artifacts (NEVER includes private data/user.db):
      1. toeic-go-v<Version>-win64-full.zip   (toeic-go.exe + resources/)
      2. toeic-go-v<Version>-win64.zip        (toeic-go.exe only)
      3. resources.zip                        (resources/ only, supports in-app import/overwrite)
#>
param(
    [string]$Version = "0.2.0"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Root = Split-Path -Parent $PSScriptRoot
$ExeSrc = Join-Path $Root "src-tauri\target\release\toeic-go.exe"
$ResSrc = Join-Path $Root "resources"
$DistDir = Join-Path $Root "release\dist"
$StageRoot = Join-Path $Root "release\.zip_stage"

if (-not (Test-Path $ExeSrc)) {
    throw "未找到编译产物：$ExeSrc，请先运行 cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml"
}
if (-not (Test-Path (Join-Path $ResSrc "bank.db"))) {
    throw "未找到静态题库：$ResSrc\bank.db"
}

if (Test-Path $StageRoot) { Remove-Item -Recurse -Force $StageRoot }
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null
New-Item -ItemType Directory -Force -Path $StageRoot | Out-Null

function New-CleanZip {
    param([string]$SourceDir, [string]$OutZip)
    if (Test-Path $OutZip) { Remove-Item -Force $OutZip }
    [System.IO.Compression.ZipFile]::CreateFromDirectory(
        $SourceDir,
        $OutZip,
        [System.IO.Compression.CompressionLevel]::Optimal,
        $false
    )
    # Privacy assertion: ensure NO user.db or data/ directory ever enters a release archive
    $archive = [System.IO.Compression.ZipFile]::OpenRead($OutZip)
    try {
        foreach ($entry in $archive.Entries) {
            if ($entry.FullName -match "(^|/|\\)data(/|\\)" -or $entry.FullName -match "user\.db") {
                throw "安全校验失败：$OutZip 包含隐私文件 $($entry.FullName)！"
            }
        }
    } finally {
        $archive.Dispose()
    }
}

# 1. Full portable package: toeic-go-v<Version>-win64-full.zip
$FullStage = Join-Path $StageRoot "full"
$FullAppDir = Join-Path $FullStage "toeic-go"
New-Item -ItemType Directory -Force -Path $FullAppDir | Out-Null
Copy-Item -Force $ExeSrc (Join-Path $FullAppDir "toeic-go.exe")
Copy-Item -Recurse -Force $ResSrc (Join-Path $FullAppDir "resources")
$FullZip = Join-Path $DistDir "toeic-go-v$Version-win64-full.zip"
New-CleanZip -SourceDir $FullStage -OutZip $FullZip

# 2. App-only package: toeic-go-v<Version>-win64.zip
$AppStage = Join-Path $StageRoot "app"
New-Item -ItemType Directory -Force -Path $AppStage | Out-Null
Copy-Item -Force $ExeSrc (Join-Path $AppStage "toeic-go.exe")
$AppZip = Join-Path $DistDir "toeic-go-v$Version-win64.zip"
New-CleanZip -SourceDir $AppStage -OutZip $AppZip

# 3. Pure resources pack: resources.zip (contains top-level resources/ folder)
$ResStage = Join-Path $StageRoot "res"
New-Item -ItemType Directory -Force -Path $ResStage | Out-Null
Copy-Item -Recurse -Force $ResSrc (Join-Path $ResStage "resources")
$ResZip = Join-Path $DistDir "resources.zip"
New-CleanZip -SourceDir $ResStage -OutZip $ResZip

Remove-Item -Recurse -Force $StageRoot

Write-Host "Release archives ready in: $DistDir"
foreach ($z in @($FullZip, $AppZip, $ResZip)) {
    $mb = [math]::Round((Get-Item $z).Length / 1MB, 2)
    Write-Host ("  - {0} ({1} MB)" -f (Split-Path -Leaf $z), $mb)
}
