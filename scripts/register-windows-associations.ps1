<#
.SYNOPSIS
    Registers or unregisters Veltro Office file associations and shortcuts for the current user (HKCU).
.DESCRIPTION
    Auto-discovers Veltro Write, Veltro Grid, and Veltro Deck executables from LocalAppData
    or dist\portable, writes documented HKCU\Software\Classes, Capabilities, and
    RegisteredApplications entries, creates Desktop and Start Menu shortcuts, and notifies
    Windows Explorer via SHChangeNotify.
.PARAMETER Unregister
    Removes Veltro Office HKCU file associations and shortcuts instead of registering them.
#>
[CmdletBinding()]
param(
    [switch]$Unregister
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$StartMenuDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Veltro Office"

$Apps = @(
    @{
        Key = "Write"
        Name = "Veltro Write"
        Description = "Veltro Write — Kurumsal Kelime İşlemci"
        ExeName = "veltro-write.exe"
        Candidates = @(
            (Join-Path $env:LOCALAPPDATA "Veltro Write\veltro-write.exe"),
            (Join-Path $RepoRoot "dist\portable\veltro-write.exe"),
            (Join-Path $RepoRoot "target\release\veltro-write.exe")
        )
        Associations = @(
            @{ Ext = ".docx"; ProgId = "Veltro.Write.docx"; FriendlyName = "Veltro Write Belgesi" }
        )
    },
    @{
        Key = "Grid"
        Name = "Veltro Grid"
        Description = "Veltro Grid — Kurumsal Elektronik Tablo"
        ExeName = "veltro-grid.exe"
        Candidates = @(
            (Join-Path $env:LOCALAPPDATA "Veltro Grid\veltro-grid.exe"),
            (Join-Path $RepoRoot "dist\portable\veltro-grid.exe"),
            (Join-Path $RepoRoot "target\release\veltro-grid.exe")
        )
        Associations = @(
            @{ Ext = ".xlsx"; ProgId = "Veltro.Grid.xlsx"; FriendlyName = "Veltro Grid Çalışma Kitabı" },
            @{ Ext = ".csv";  ProgId = "Veltro.Grid.csv";  FriendlyName = "Veltro Grid CSV Dosyası" }
        )
    },
    @{
        Key = "Deck"
        Name = "Veltro Deck"
        Description = "Veltro Deck — Kurumsal Sunum Düzenleyici"
        ExeName = "veltro-deck.exe"
        Candidates = @(
            (Join-Path $env:LOCALAPPDATA "Veltro Deck\veltro-deck.exe"),
            (Join-Path $RepoRoot "dist\portable\veltro-deck.exe"),
            (Join-Path $RepoRoot "target\release\veltro-deck.exe")
        )
        Associations = @(
            @{ Ext = ".pptx"; ProgId = "Veltro.Deck.pptx"; FriendlyName = "Veltro Deck Sunumu" }
        )
    }
)

function Invoke-ShellAssocChanged {
    if (-not ("Veltro.ShellNative" -as [type])) {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
namespace Veltro {
    public static class ShellNative {
        [DllImport("shell32.dll")]
        public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
    }
}
"@
    }
    [Veltro.ShellNative]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
}

function Set-HkcuRegValue {
    param(
        [Parameter(Mandatory = $true)][string]$SubKey,
        [AllowNull()][string]$Name,
        [Parameter(Mandatory = $true)][string]$Value
    )
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($SubKey)
    if ($null -eq $key) {
        throw "HKCU\$SubKey anahtarı oluşturulamadı."
    }
    try {
        $key.SetValue($Name, $Value, [Microsoft.Win32.RegistryValueKind]::String)
    } finally {
        $key.Close()
    }
}

function Remove-HkcuValueIfExists {
    param(
        [Parameter(Mandatory = $true)][string]$SubKey,
        [AllowNull()][string]$Name
    )
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($SubKey, $true)
    if ($null -eq $key) { return }
    try {
        $key.DeleteValue($Name, $false)
    } finally {
        $key.Close()
    }
}

function Resolve-AppExecutable {
    param([Parameter(Mandatory = $true)][hashtable]$App)
    foreach ($candidate in $App.Candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }
    return $null
}

function New-ShortcutFile {
    param(
        [Parameter(Mandatory = $true)][string]$ShortcutPath,
        [Parameter(Mandatory = $true)][string]$TargetPath,
        [Parameter(Mandatory = $true)][string]$Description
    )
    $parent = Split-Path -Parent $ShortcutPath
    if (-not (Test-Path -LiteralPath $parent)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($ShortcutPath)
    $lnk.TargetPath = $TargetPath
    $lnk.WorkingDirectory = Split-Path -Parent $TargetPath
    $lnk.IconLocation = "$TargetPath,0"
    $lnk.Description = $Description
    $lnk.Save()
}

if ($Unregister) {
    foreach ($app in $Apps) {
        Remove-HkcuValueIfExists -SubKey "Software\RegisteredApplications" -Name $app.Name
        [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree("Software\Veltro\$($app.Key)", $false)

        foreach ($assoc in $app.Associations) {
            [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree("Software\Classes\$($assoc.ProgId)", $false)
            Remove-HkcuValueIfExists -SubKey "Software\Classes\$($assoc.Ext)\OpenWithProgids" -Name $assoc.ProgId

            $extKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Software\Classes\$($assoc.Ext)", $true)
            if ($null -ne $extKey) {
                try {
                    $currentDefault = $extKey.GetValue("")
                    if ($currentDefault -eq $assoc.ProgId) {
                        $extKey.DeleteValue("", $false)
                    }
                } finally {
                    $extKey.Close()
                }
            }
        }

        $desktopLnk = Join-Path $DesktopDir "$($app.Name).lnk"
        if (Test-Path -LiteralPath $desktopLnk) {
            Remove-Item -LiteralPath $desktopLnk -Force
        }
        $startLnk = Join-Path $StartMenuDir "$($app.Name).lnk"
        if (Test-Path -LiteralPath $startLnk) {
            Remove-Item -LiteralPath $startLnk -Force
        }
        Write-Host "[Kaldırıldı] $($app.Name)"
    }

    if (Test-Path -LiteralPath $StartMenuDir) {
        $remaining = Get-ChildItem -LiteralPath $StartMenuDir -Force
        if (-not $remaining) {
            Remove-Item -LiteralPath $StartMenuDir -Force
        }
    }

    $veltroRoot = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Software\Veltro", $true)
    if ($null -ne $veltroRoot) {
        $isEmpty = ($veltroRoot.SubKeyCount -eq 0 -and $veltroRoot.ValueCount -eq 0)
        $veltroRoot.Close()
        if ($isEmpty) {
            [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey("Software\Veltro", $false)
        }
    }

    Invoke-ShellAssocChanged
    Write-Host "Veltro Office dosya ilişkilendirmeleri ve kısayolları kaldırıldı."
    exit 0
}

$registeredCount = 0
foreach ($app in $Apps) {
    $exePath = Resolve-AppExecutable -App $app
    if ($null -eq $exePath) {
        Write-Warning "$($app.Name) yürütülebilir dosyası bulunamadı ($($app.ExeName)). Kurulum veya dist\portable derlemesi sonrası tekrar çalıştırın."
        continue
    }

    $capKey = "Software\Veltro\$($app.Key)\Capabilities"
    $assocKey = "$capKey\FileAssociations"
    Set-HkcuRegValue -SubKey $capKey -Name "ApplicationName" -Value $app.Name
    Set-HkcuRegValue -SubKey $capKey -Name "ApplicationDescription" -Value $app.Description
    Set-HkcuRegValue -SubKey "Software\RegisteredApplications" -Name $app.Name -Value $capKey

    $exts = @()
    foreach ($assoc in $app.Associations) {
        $progKey = "Software\Classes\$($assoc.ProgId)"
        Set-HkcuRegValue -SubKey $progKey -Name $null -Value $assoc.FriendlyName
        Set-HkcuRegValue -SubKey $progKey -Name "FriendlyTypeName" -Value $assoc.FriendlyName
        Set-HkcuRegValue -SubKey "$progKey\DefaultIcon" -Name $null -Value "`"$exePath`",0"
        Set-HkcuRegValue -SubKey "$progKey\shell\open\command" -Name $null -Value "`"$exePath`" `"%1`""

        Set-HkcuRegValue -SubKey "Software\Classes\$($assoc.Ext)" -Name $null -Value $assoc.ProgId
        Set-HkcuRegValue -SubKey "Software\Classes\$($assoc.Ext)\OpenWithProgids" -Name $assoc.ProgId -Value ""
        Set-HkcuRegValue -SubKey $assocKey -Name $assoc.Ext -Value $assoc.ProgId
        $exts += $assoc.Ext
    }

    New-ShortcutFile -ShortcutPath (Join-Path $DesktopDir "$($app.Name).lnk") -TargetPath $exePath -Description $app.Description
    New-ShortcutFile -ShortcutPath (Join-Path $StartMenuDir "$($app.Name).lnk") -TargetPath $exePath -Description $app.Description

    $registeredCount++
    Write-Host "[Kaydedildi] $($app.Name) -> $exePath ($($exts -join ', '))"
}

if ($registeredCount -gt 0) {
    Invoke-ShellAssocChanged
    Write-Host "Explorer simge önbelleği güncellendi ($registeredCount uygulama kaydedildi)."
} else {
    Write-Warning "Hiçbir Veltro uygulaması bulunamadığı için kayıt yapılmadı."
}
