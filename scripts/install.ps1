<#
  Installiert Werkblick für den angemeldeten Benutzer (keine Administratorrechte)
  oder entfernt es wieder: install.ps1 -Remove
#>
param([string]$Target = "$env:LOCALAPPDATA\Programs\Werkblick", [switch]$Remove)
$ErrorActionPreference = 'Stop'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Werkblick.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Werkblick.lnk'
$app = 'HKCU:\Software\Classes\Applications\werkblick.exe'
$types = '.step', '.stp', '.stl', '.3mf', '.iges', '.igs', '.brep', '.obj'

# Nur die installierte Kopie beenden, sonst nichts.
Get-Process werkblick -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Target\*" } | Stop-Process -Force
Start-Sleep -Milliseconds 300

if ($Remove) {
    $menu, $desktop | Where-Object { Test-Path $_ } | Remove-Item
    if (Test-Path $app) { Remove-Item -Recurse $app }
    if (Test-Path "$Target\werkblick.exe") { Remove-Item -Recurse -Force $Target }
    Write-Host "Werkblick wurde entfernt. Zwischengespeicherte Modelle liegen noch in $env:LOCALAPPDATA\Werkblick und können gelöscht werden."
    return
}
if ($PSScriptRoot.TrimEnd('\') -eq $Target.TrimEnd('\')) { throw 'Werkblick ist hier bereits installiert.' }
if (-not (Test-Path "$PSScriptRoot\werkblick.exe")) { throw 'werkblick.exe fehlt neben diesem Skript. Bitte das ganze ZIP-Archiv entpacken.' }
if ((Test-Path $Target) -and (Get-ChildItem $Target) -and -not (Test-Path "$Target\werkblick.exe")) { throw "$Target enthält andere Dateien. Bitte mit -Target einen leeren Ordner angeben." }
if (Test-Path $Target) { Remove-Item -Recurse -Force $Target }
New-Item -ItemType Directory -Force $Target | Out-Null
Copy-Item -Recurse "$PSScriptRoot\*" $Target
Get-ChildItem -Recurse $Target | Unblock-File
$shell = New-Object -ComObject WScript.Shell
foreach ($path in $menu, $desktop) {
    $link = $shell.CreateShortcut($path)
    $link.TargetPath = "$Target\werkblick.exe"
    $link.WorkingDirectory = $Target
    $link.Description = 'CAD-Dateien ansehen und messen'
    $link.Save()
}
# Eintrag unter "Öffnen mit"; bestehende Standardprogramme bleiben unverändert.
New-Item -Force "$app\shell\open\command" -Value "`"$Target\werkblick.exe`" `"%1`"" | Out-Null
New-ItemProperty -Path $app -Name FriendlyAppName -Value 'Werkblick' -Force | Out-Null
New-Item -Force "$app\SupportedTypes" | Out-Null
$types | ForEach-Object { New-ItemProperty -Path "$app\SupportedTypes" -Name $_ -Value '' -Force | Out-Null }
Write-Host "Werkblick wurde nach $Target installiert. Start über das Startmenü oder das Desktopsymbol."
