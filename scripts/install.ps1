<#
  Installs Werkblick for the current user (no administrator rights) or removes
  it again: install.ps1 -Remove
#>
param([string]$Target = "$env:LOCALAPPDATA\Programs\Werkblick", [switch]$Remove)
$ErrorActionPreference = 'Stop'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Werkblick.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Werkblick.lnk'
$app = 'HKCU:\Software\Classes\Applications\werkblick.exe'
$types = '.step', '.stp', '.stl', '.3mf', '.iges', '.igs', '.brep', '.obj'

# Stop the installed copy only, nothing else.
Get-Process werkblick -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Target\*" } | Stop-Process -Force
Start-Sleep -Milliseconds 300

if ($Remove) {
    $menu, $desktop | Where-Object { Test-Path $_ } | Remove-Item
    if (Test-Path $app) { Remove-Item -Recurse $app }
    if (Test-Path "$Target\werkblick.exe") { Remove-Item -Recurse -Force $Target }
    Write-Host "Werkblick has been removed. Cached models are still in $env:LOCALAPPDATA\Werkblick and can be deleted."
    return
}
if ($PSScriptRoot.TrimEnd('\') -eq $Target.TrimEnd('\')) { throw 'Werkblick is already installed here.' }
if (-not (Test-Path "$PSScriptRoot\werkblick.exe")) { throw 'werkblick.exe is missing next to this script. Please unpack the whole ZIP archive.' }
if ((Test-Path $Target) -and (Get-ChildItem $Target) -and -not (Test-Path "$Target\werkblick.exe")) { throw "$Target contains other files. Please name an empty folder with -Target." }
if (Test-Path $Target) { Remove-Item -Recurse -Force $Target }
New-Item -ItemType Directory -Force $Target | Out-Null
Copy-Item -Recurse "$PSScriptRoot\*" $Target
Get-ChildItem -Recurse $Target | Unblock-File
$shell = New-Object -ComObject WScript.Shell
foreach ($path in $menu, $desktop) {
    $link = $shell.CreateShortcut($path)
    $link.TargetPath = "$Target\werkblick.exe"
    $link.WorkingDirectory = $Target
    $link.Description = 'View and measure CAD files'
    $link.Save()
}
# Entry under "Open with"; existing default programs stay as they are.
New-Item -Force "$app\shell\open\command" -Value "`"$Target\werkblick.exe`" `"%1`"" | Out-Null
New-ItemProperty -Path $app -Name FriendlyAppName -Value 'Werkblick' -Force | Out-Null
New-Item -Force "$app\SupportedTypes" | Out-Null
$types | ForEach-Object { New-ItemProperty -Path "$app\SupportedTypes" -Name $_ -Value '' -Force | Out-Null }
Write-Host "Werkblick has been installed to $Target. Start it from the start menu or the desktop icon."
