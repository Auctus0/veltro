$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$TargetReleaseDir = Join-Path $RepoRoot "target\release"
$NsisBundleDir = Join-Path $TargetReleaseDir "bundle\nsis"
$DistPortableDir = Join-Path $RepoRoot "dist\portable"
$DistInstallersDir = Join-Path $RepoRoot "dist\installers"
$MaxSizeBytes = 25 * 1024 * 1024

Write-Host "=== Building @veltro/ui ===" -ForegroundColor Cyan
Push-Location $RepoRoot
try {
    npm --workspace=@veltro/ui run build
    if ($LASTEXITCODE -ne 0) {
        throw "@veltro/ui build failed with exit code $LASTEXITCODE"
    }
}
finally {
    Pop-Location
}

$Apps = @(
    @{
        Key           = "write"
        AppDir        = "apps\write"
        ExeName       = "veltro-write.exe"
        NsisPattern   = "Veltro Write*setup*.exe"
        InstallerName = "Veltro-Write-Setup.exe"
    },
    @{
        Key           = "grid"
        AppDir        = "apps\grid"
        ExeName       = "veltro-grid.exe"
        NsisPattern   = "Veltro Grid*setup*.exe"
        InstallerName = "Veltro-Grid-Setup.exe"
    },
    @{
        Key           = "deck"
        AppDir        = "apps\deck"
        ExeName       = "veltro-deck.exe"
        NsisPattern   = "Veltro Deck*setup*.exe"
        InstallerName = "Veltro-Deck-Setup.exe"
    }
)

foreach ($app in $Apps) {
    $appPath = Join-Path $RepoRoot $app.AppDir
    Write-Host "=== Running npx tauri build in $($app.AppDir) ===" -ForegroundColor Cyan
    Push-Location $appPath
    try {
        npx tauri build
        if ($LASTEXITCODE -ne 0) {
            throw "npx tauri build failed in $($app.AppDir) with exit code $LASTEXITCODE"
        }
    }
    finally {
        Pop-Location
    }
}

New-Item -ItemType Directory -Force -Path $DistPortableDir | Out-Null
New-Item -ItemType Directory -Force -Path $DistInstallersDir | Out-Null

$Artifacts = New-Object System.Collections.Generic.List[object]

foreach ($app in $Apps) {
    $srcExe = Join-Path $TargetReleaseDir $app.ExeName
    if (-not (Test-Path -LiteralPath $srcExe)) {
        throw "Missing compiled release binary: $srcExe"
    }
    $dstExe = Join-Path $DistPortableDir $app.ExeName
    Copy-Item -LiteralPath $srcExe -Destination $dstExe -Force

    if (-not (Test-Path -LiteralPath $NsisBundleDir)) {
        throw "Missing NSIS bundle directory: $NsisBundleDir"
    }
    $nsisMatch = Get-ChildItem -LiteralPath $NsisBundleDir -Filter $app.NsisPattern -File |
        Sort-Object LastWriteTimeUtc -Descending |
        Select-Object -First 1
    if (-not $nsisMatch) {
        throw "Missing NSIS installer matching '$($app.NsisPattern)' in $NsisBundleDir"
    }
    $dstInstaller = Join-Path $DistInstallersDir $app.InstallerName
    Copy-Item -LiteralPath $nsisMatch.FullName -Destination $dstInstaller -Force

    foreach ($entry in @(
        @{ Kind = "Portable"; Path = $dstExe; Name = $app.ExeName },
        @{ Kind = "Installer"; Path = $dstInstaller; Name = $app.InstallerName }
    )) {
        if (-not (Test-Path -LiteralPath $entry.Path)) {
            throw "Missing packaged artifact: $($entry.Path)"
        }
        $info = Get-Item -LiteralPath $entry.Path
        if ($info.Length -le 0) {
            throw "Packaged artifact is empty: $($entry.Path)"
        }
        if ($info.Length -gt $MaxSizeBytes) {
            $mb = [math]::Round($info.Length / 1MB, 2)
            throw "Packaged artifact exceeds 25 MB limit ($mb MB): $($entry.Path)"
        }
        $Artifacts.Add([PSCustomObject]@{
            Kind      = $entry.Kind
            Artifact  = $entry.Name
            SizeMB    = ("{0:N2} MB" -f ($info.Length / 1MB))
            SizeBytes = $info.Length
            Path      = $entry.Path
        })
    }
}

Write-Host ""
Write-Host "=== Veltro Office Windows Release Artifacts ===" -ForegroundColor Green
$Artifacts | Format-Table -AutoSize
if ($Artifacts.Count -ne 6) {
    throw "Expected 6 release artifacts, found $($Artifacts.Count)"
}
