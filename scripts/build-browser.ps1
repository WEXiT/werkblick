<#
  Baut die Browser-Version (ohne Server) nach dist\Browser. Der Ordner enthält
  nur statische Dateien. Vorher einmal scripts\setup-browser-cad.ps1 ausführen.
#>
param([string]$BuildDir = "$HOME\.werkblick-build")
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
function Assert-Success([string]$What) { if ($LASTEXITCODE) { throw "$What ist fehlgeschlagen." } }
$env:CARGO_TARGET_DIR = "$BuildDir\target"
# The published files must not contain the folders of this computer.
$cargo = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { "$HOME\.cargo" }
$remap = "--remap-path-prefix=$cargo=cargo", "--remap-path-prefix=$BuildDir=build", "--remap-path-prefix=$root=werkblick"
function Set-RustFlags([string[]]$Flags) { $env:CARGO_ENCODED_RUSTFLAGS = ($Flags + $remap) -join [char]0x1f }
Set-RustFlags '-Clink-arg=-zstack-size=16777216'
Push-Location $root
try {
    cargo build -p werkblick-wasm --profile wasm --target wasm32-unknown-unknown --locked; Assert-Success 'Der Bau des Rechenkerns'

    # Second module with the CAD kernel, for STEP
    Set-RustFlags '-Cpanic=abort'
    $sdk = "$BuildDir\emsdk"
    $env:EM_CONFIG = "$sdk\.emscripten"
    $path = $env:PATH; $env:PATH = "$sdk\upstream\emscripten;$path"
    $env:OCCT_ROOT = "$BuildDir\occt-wasm"
    $env:CC_SHELL_ESCAPED_FLAGS = '1'
    $maps = foreach ($m in "$cargo=cargo", "$BuildDir=build") { "'-ffile-prefix-map=$m' '-ffile-prefix-map=$($m -replace '\\', '/')'" }
    $env:CXXFLAGS_wasm32_unknown_emscripten = "-fwasm-exceptions -O2 $maps"
    cargo rustc -p werkblick-wasm --lib --crate-type staticlib --features cad --profile wasm --target wasm32-unknown-emscripten --locked; Assert-Success 'Der Bau des CAD-Kerns'
    $cad = "$BuildDir\cad"
    New-Item -ItemType Directory -Force $cad | Out-Null
    $libraries = Get-ChildItem "$BuildDir\occt-wasm" -Recurse -Filter 'libTK*.a' | ForEach-Object { $_.FullName }
    em++ -O2 -fwasm-exceptions "$BuildDir\target\wasm32-unknown-emscripten\wasm\libwerkblick_wasm.a" '-Wl,--start-group' @libraries '-Wl,--end-group' -o "$cad\werkblick-cad.mjs" --no-entry --js-library "$root\web\src\backend\cad.js" `
        -sMODULARIZE -sEXPORT_ES6 '-sENVIRONMENT=worker' -sALLOW_MEMORY_GROWTH '-sMAXIMUM_MEMORY=4GB' '-sINITIAL_MEMORY=96MB' '-sSTACK_SIZE=48MB' `
        '-sEXPORTED_FUNCTIONS=_input,_run,_output,_output_len,_clear' '-sEXPORTED_RUNTIME_METHODS=HEAPU8' '-sINCOMING_MODULE_JS_API=instantiateWasm'
    Assert-Success 'Das Binden des CAD-Kerns'
} finally { Pop-Location; $env:CARGO_ENCODED_RUSTFLAGS = $null; if ($path) { $env:PATH = $path } }

$web = "$BuildDir\web"
New-Item -ItemType Directory -Force "$web\wasm" | Out-Null
foreach ($d in 'src', 'public', 'dist-browser') { if (Test-Path "$web\$d") { Remove-Item -Recurse -Force "$web\$d" } }
Copy-Item -Recurse -Force "$root\web\src", "$root\web\public", "$root\web\index.html", "$root\web\package.json", "$root\web\package-lock.json", "$root\web\tsconfig.json", "$root\web\vite.config.ts" $web
Copy-Item -Force "$BuildDir\target\wasm32-unknown-unknown\wasm\werkblick_wasm.wasm" "$web\wasm\werkblick.wasm"
Copy-Item -Force "$BuildDir\cad\werkblick-cad.mjs", "$BuildDir\cad\werkblick-cad.wasm" "$web\wasm"
Push-Location $web
try {
    npm ci --no-audit --no-fund; Assert-Success 'npm ci'
    npm run build:browser; Assert-Success 'Der Bau der Oberfläche'
} finally { Pop-Location }
$out = "$root\dist\Browser"
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force "$root\dist" | Out-Null
Copy-Item -Recurse "$web\dist-browser" $out
node "$PSScriptRoot\licenses.mjs" $root $web "$out\lizenzen.txt" werkblick-wasm "$BuildDir\occt-wasm\licenses"; Assert-Success 'Das Sammeln der Lizenzen'
Write-Host "Fertig: $out"
