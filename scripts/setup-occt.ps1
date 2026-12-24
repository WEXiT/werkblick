<#
  Lädt Open CASCADE Technology 8.0.2 (Quelltext), prüft die Prüfsumme und baut
  nur die benötigten Bibliotheken. Einmalig nötig, dauert je nach PC 10-40 Minuten.
#>
param([string]$BuildDir = "$HOME\.werkblick-build")
$ErrorActionPreference = 'Stop'
$version = 'V8_0_2'
$sha = '4b3ecaa559cd4f772a8a763668ca692bf79a36b05c41e8871139eb8d4625de9c'
New-Item -ItemType Directory -Force $BuildDir | Out-Null
$archive = Join-Path $BuildDir "occt-$version.tar.gz"
if (-not (Test-Path $archive)) {
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -UseBasicParsing "https://github.com/Open-Cascade-SAS/OCCT/archive/refs/tags/$version.tar.gz" -OutFile $archive
}
if ((Get-FileHash $archive -Algorithm SHA256).Hash -ne $sha) { throw "Prüfsumme von $archive stimmt nicht. Bitte die Datei löschen und erneut versuchen." }

$source = Join-Path $BuildDir 'occt-src'
if (-not (Test-Path "$source\CMakeLists.txt")) {
    New-Item -ItemType Directory -Force $source | Out-Null
    & "$env:SystemRoot\System32\tar.exe" -xzf $archive -C $source --strip-components=1
    if ($LASTEXITCODE) { throw 'Das Archiv konnte nicht entpackt werden.' }
}

$where = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $where)) { throw 'Visual Studio Build Tools mit "Desktopentwicklung mit C++" fehlen.' }
$vs = & $where -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vs) { throw 'Die Komponente "MSVC C++ x64/x86-Buildtools" fehlt in den Visual Studio Build Tools.' }
cmd /c "`"$vs\VC\Auxiliary\Build\vcvars64.bat`" >nul && set" | ForEach-Object {
    if ($_ -match '^([^=]+)=(.*)$') { Set-Item "env:$($matches[1])" $matches[2] }
}
$env:PATH = "$vs\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;$vs\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin;$env:PATH"

$options = @("-DCMAKE_BUILD_TYPE=Release", "-DBUILD_LIBRARY_TYPE=Shared", "-DINSTALL_DIR=$BuildDir\occt",
    "-DBUILD_ADDITIONAL_TOOLKITS=TKDESTEP;TKDEIGES;TKDEVRML;TKXCAF;TKMesh;TKBool;TKFillet;TKOffset;TKPrim;TKShHealing",
    '-DBUILD_DOC_Overview=OFF', '-DBUILD_GTEST=OFF', '-DINSTALL_SAMPLES=OFF')
$options += 'FoundationClasses', 'ModelingData', 'ModelingAlgorithms', 'Visualization', 'ApplicationFramework', 'DataExchange', 'DETools', 'Draw' | ForEach-Object { "-DBUILD_MODULE_$_=OFF" }
$options += 'FREETYPE', 'FREEIMAGE', 'FFMPEG', 'OPENVR', 'TBB', 'TK', 'OPENGL', 'D3D', 'VTK', 'DRACO', 'RAPIDJSON' | ForEach-Object { "-DUSE_$_=OFF" }
cmake -G Ninja -S $source -B "$BuildDir\occt-obj" @options
if ($LASTEXITCODE) { throw 'CMake ist fehlgeschlagen.' }
cmake --build "$BuildDir\occt-obj" --target install
if ($LASTEXITCODE) { throw 'Der Bau von Open CASCADE ist fehlgeschlagen.' }
Write-Host "Fertig: $BuildDir\occt"
