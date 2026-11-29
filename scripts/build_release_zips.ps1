<#
.SYNOPSIS
    Build clean GitHub Release zip artifacts (NEVER includes private data/user.db):
      1. toeic-go-v<Version>-win64-full.zip     (toeic-go.exe + Listening & Reading resources/)
      2. toeic-go-v<Version>-win64-reading.zip  (toeic-go.exe + Reading-only slim resources/)
      3. toeic-go-v<Version>-win64.zip          (toeic-go.exe only)
      4. resources-full.zip                     (Listening + Reading resources/ pack for in-app import)
      5. resources-reading.zip                  (Reading-only slim resources/ pack for in-app import)
#>
param(
    [string]$Version = "0.3.0"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Root = Split-Path -Parent $PSScriptRoot
$ExeSrc = Join-Path $Root "src-tauri\target\release\toeic-go.exe"
$ResFullSrc = Join-Path $Root "release\.pack_full\resources"
$ResReadSrc = Join-Path $Root "release\.pack_reading\resources"
$DistDir = Join-Path $Root "release\dist"
$StageRoot = Join-Path $Root "release\.zip_stage"

if (-not (Test-Path $ExeSrc)) {
    throw "未找到编译产物：$ExeSrc，请先运行 cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml"
}
if (-not (Test-Path (Join-Path $ResFullSrc "bank.db"))) {
    throw "未找到完整版静态素材：$ResFullSrc\bank.db，请先运行 build_packs.py"
}
if (-not (Test-Path (Join-Path $ResReadSrc "bank.db"))) {
    throw "未找到仅阅读版静态素材：$ResReadSrc\bank.db，请先运行 build_packs.py"
}

if (Test-Path $StageRoot) { Remove-Item -Recurse -Force $StageRoot }
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null
New-Item -ItemType Directory -Force -Path $StageRoot | Out-Null

function New-CleanZip {
    param(
        [string]$SourceDir,
        [string]$OutZip,
        [switch]$ReadingOnlyCheck
    )
    if (Test-Path $OutZip) { Remove-Item -Force $OutZip }
    [System.IO.Compression.ZipFile]::CreateFromDirectory(
        $SourceDir,
        $OutZip,
        [System.IO.Compression.CompressionLevel]::Optimal,
        $false
    )
    $archive = [System.IO.Compression.ZipFile]::OpenRead($OutZip)
    try {
        foreach ($entry in $archive.Entries) {
            if ($entry.FullName -match "(^|/|\\)data(/|\\)" -or $entry.FullName -match "user\.db") {
                throw "安全校验失败：$OutZip 包含隐私文件 $($entry.FullName)！"
            }
            if ($ReadingOnlyCheck) {
                if ($entry.FullName -match "(^|/|\\)audio(/|\\)" -or $entry.FullName -match "listen_page_" -or $entry.FullName -match "g05_听力") {
                    throw "仅阅读包纯净校验失败：$OutZip 包含听力无关文件 $($entry.FullName)！"
                }
            }
        }
    } finally {
        $archive.Dispose()
    }
}

# 1. Full portable client (Listening + Reading): toeic-go-v<Version>-win64-full.zip
$FullStage = Join-Path $StageRoot "full"
$FullAppDir = Join-Path $FullStage "toeic-go"
New-Item -ItemType Directory -Force -Path $FullAppDir | Out-Null
Copy-Item -Force $ExeSrc (Join-Path $FullAppDir "toeic-go.exe")
Copy-Item -Recurse -Force $ResFullSrc (Join-Path $FullAppDir "resources")
$FullZip = Join-Path $DistDir "toeic-go-v$Version-win64-full.zip"
New-CleanZip -SourceDir $FullStage -OutZip $FullZip

# 2. Reading-only slim portable client: toeic-go-v<Version>-win64-reading.zip
$ReadStage = Join-Path $StageRoot "reading"
$ReadAppDir = Join-Path $ReadStage "toeic-go"
New-Item -ItemType Directory -Force -Path $ReadAppDir | Out-Null
Copy-Item -Force $ExeSrc (Join-Path $ReadAppDir "toeic-go.exe")
Copy-Item -Recurse -Force $ResReadSrc (Join-Path $ReadAppDir "resources")
$ReadZip = Join-Path $DistDir "toeic-go-v$Version-win64-reading.zip"
New-CleanZip -SourceDir $ReadStage -OutZip $ReadZip -ReadingOnlyCheck

# 3. App-only upgrade package: toeic-go-v<Version>-win64.zip
$AppStage = Join-Path $StageRoot "app"
New-Item -ItemType Directory -Force -Path $AppStage | Out-Null
Copy-Item -Force $ExeSrc (Join-Path $AppStage "toeic-go.exe")
$AppZip = Join-Path $DistDir "toeic-go-v$Version-win64.zip"
New-CleanZip -SourceDir $AppStage -OutZip $AppZip

# 4. Full resources pack (Listening + Reading): resources-full.zip
$ResFullStage = Join-Path $StageRoot "res_full"
New-Item -ItemType Directory -Force -Path $ResFullStage | Out-Null
Copy-Item -Recurse -Force $ResFullSrc (Join-Path $ResFullStage "resources")
$ResFullZip = Join-Path $DistDir "resources-full.zip"
New-CleanZip -SourceDir $ResFullStage -OutZip $ResFullZip

# 5. Reading-only resources pack: resources-reading.zip
$ResReadStage = Join-Path $StageRoot "res_read"
New-Item -ItemType Directory -Force -Path $ResReadStage | Out-Null
Copy-Item -Recurse -Force $ResReadSrc (Join-Path $ResReadStage "resources")
$ResReadZip = Join-Path $DistDir "resources-reading.zip"
New-CleanZip -SourceDir $ResReadStage -OutZip $ResReadZip -ReadingOnlyCheck

Remove-Item -Recurse -Force $StageRoot

Write-Host "Release archives ready in: $DistDir"
foreach ($z in @($FullZip, $ReadZip, $AppZip, $ResFullZip, $ResReadZip)) {
    $mb = [math]::Round((Get-Item $z).Length / 1MB, 2)
    Write-Host ("  - {0} ({1} MB)" -f (Split-Path -Leaf $z), $mb)
}
