<#
  Baut Oberfläche und Programm und legt das fertige Paket in dist\Werkblick ab.
  Zwischenergebnisse liegen in einem kurzen Pfad, weil MSVC und TypeScript an
  sehr langen Pfaden scheitern.
#>
param([string]$BuildDir = "$HOME\.werkblick-build", [string]$OcctRoot = $env:OCCT_ROOT, [switch]$Test)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
if (-not $OcctRoot) { $OcctRoot = "$BuildDir\occt" }
if (-not (Test-Path "$OcctRoot\inc\Standard_Version.hxx")) { throw "Open CASCADE fehlt unter $OcctRoot. Bitte zuerst scripts\setup-occt.ps1 ausführen." }
function Assert-Success([string]$What) { if ($LASTEXITCODE) { throw "$What ist fehlgeschlagen." } }

# Oberfläche
$web = "$BuildDir\web"
New-Item -ItemType Directory -Force $web | Out-Null
foreach ($d in 'src', 'public', 'dist') { if (Test-Path "$web\$d") { Remove-Item -Recurse -Force "$web\$d" } }
Copy-Item -Recurse -Force "$root\web\src", "$root\web\public", "$root\web\index.html", "$root\web\package.json", "$root\web\package-lock.json", "$root\web\tsconfig.json", "$root\web\vite.config.ts" $web
Push-Location $web
try {
    npm ci --no-audit --no-fund; Assert-Success 'npm ci'
    npm run build; Assert-Success 'Der Bau der Oberfläche'
} finally { Pop-Location }
if (Test-Path "$root\web\dist") { Remove-Item -Recurse -Force "$root\web\dist" }
Copy-Item -Recurse "$web\dist" "$root\web\dist"

# Programm
$env:OCCT_ROOT = $OcctRoot
$env:CARGO_TARGET_DIR = "$BuildDir\target"
Push-Location $root
try {
    if ($Test) {
        $path = $env:PATH
        $env:PATH = "$OcctRoot\win64\vc14\bin;$path"
        cargo test --workspace --locked; Assert-Success 'Mindestens ein Test'
        $env:PATH = $path
    }
    cargo build --release --locked -p werkblick; Assert-Success 'Der Bau des Programms'
} finally { Pop-Location }

# Paket: Programm, benötigte Bibliotheken, Laufzeit, Lizenzen, Anleitung
$out = "$root\dist\Werkblick"
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force "$out\Lizenzen" | Out-Null
Copy-Item "$BuildDir\target\release\werkblick.exe" $out
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -property installationPath
$dumpbin = Get-ChildItem "$vs\VC\Tools\MSVC\*\bin\Hostx64\x64\dumpbin.exe" | Select-Object -Last 1
$crt = Get-ChildItem "$vs\VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT" -Directory | Select-Object -Last 1
if (-not $dumpbin -or -not $crt) { throw 'dumpbin oder die Visual-C++-Laufzeit wurde nicht gefunden.' }
$todo = [System.Collections.Generic.Queue[string]]::new()
$todo.Enqueue("$out\werkblick.exe")
while ($todo.Count) {
    foreach ($m in [regex]::Matches((& $dumpbin.FullName /nologo /dependents $todo.Dequeue() | Out-String), '(?m)^\s+(\S+\.dll)\s*$')) {
        $name = $m.Groups[1].Value
        if (Test-Path "$out\$name") { continue }
        $found = "$OcctRoot\win64\vc14\bin\$name", "$($crt.FullName)\$name" | Where-Object { Test-Path $_ } | Select-Object -First 1
        if ($found) { Copy-Item $found $out; $todo.Enqueue("$out\$name") }
    }
}
Copy-Item "$OcctRoot\LICENSE_LGPL_21.txt", "$OcctRoot\OCCT_LGPL_EXCEPTION.txt" "$out\Lizenzen"
Copy-Item "$root\LICENSE" "$out\Lizenzen\Werkblick.txt"
node "$PSScriptRoot\licenses.mjs" $root $web "$out\Lizenzen\Bibliotheken.txt"; Assert-Success 'Das Sammeln der Lizenzen'
Copy-Item "$PSScriptRoot\install.ps1", "$PSScriptRoot\Installieren.cmd", "$PSScriptRoot\Deinstallieren.cmd", "$root\docs\ANLEITUNG.md" $out
$zip = "$root\dist\Werkblick-Windows-x64.zip"
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive $out $zip
Write-Host "Fertig: $out`n        $zip"
