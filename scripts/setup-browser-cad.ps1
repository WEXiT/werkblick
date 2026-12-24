<#
  Prepares STEP for the browser version: downloads the Emscripten compiler and
  builds Open CASCADE as WebAssembly. Needed once, takes 10-40 minutes.
  Run scripts\setup-occt.ps1 first, it downloads the source code.
#>
param([string]$BuildDir = "$HOME\.werkblick-build", [string]$Source = "$BuildDir\occt-src")
$ErrorActionPreference = 'Stop'
$emscripten = '7.0.5'
function Assert-Success([string]$What) { if ($LASTEXITCODE) { throw "$What failed." } }
if (-not (Test-Path "$Source\CMakeLists.txt")) { throw 'The source code of Open CASCADE is missing. Please run scripts\setup-occt.ps1 first.' }
rustup target add wasm32-unknown-unknown wasm32-unknown-emscripten; Assert-Success 'rustup'
$sdk = "$BuildDir\emsdk"
if (-not (Test-Path "$sdk\emsdk.ps1")) { git clone --depth 1 https://github.com/emscripten-core/emsdk.git $sdk; Assert-Success 'Downloading Emscripten' }
if (-not (Test-Path "$sdk\upstream\emscripten\emcc.py")) {
    & "$sdk\emsdk.bat" install $emscripten; Assert-Success 'Downloading Emscripten'
    & "$sdk\emsdk.bat" activate $emscripten; Assert-Success 'Setting up Emscripten'
}
$where = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $where -latest -products * -property installationPath
$tools = "$vs\Common7\IDE\CommonExtensions\Microsoft\CMake"
$env:PATH = "$tools\Ninja;$tools\CMake\bin;$env:PATH"
$env:EM_CONFIG = "$sdk\.emscripten"
# There are no signals in a browser, and the setjmp calls that convert them compile to invalid code
$flags = "-fwasm-exceptions -UOCC_CONVERT_SIGNALS -ffile-prefix-map=$($Source -replace '\\', '/')=occt"
$options = @("-DCMAKE_TOOLCHAIN_FILE=$sdk\upstream\emscripten\cmake\Modules\Platform\Emscripten.cmake", '-DCMAKE_BUILD_TYPE=Release', '-DBUILD_LIBRARY_TYPE=Static',
    "-DCMAKE_CXX_FLAGS=$flags -include mutex", "-DCMAKE_C_FLAGS=$flags", "-DINSTALL_DIR=$BuildDir\occt-wasm",
    '-DBUILD_ADDITIONAL_TOOLKITS=TKDESTEP;TKDEIGES;TKDEVRML;TKXCAF;TKMesh;TKBool;TKFillet;TKOffset;TKPrim;TKShHealing',
    '-DBUILD_DOC_Overview=OFF', '-DBUILD_GTEST=OFF', '-DINSTALL_SAMPLES=OFF')
$options += 'FoundationClasses', 'ModelingData', 'ModelingAlgorithms', 'Visualization', 'ApplicationFramework', 'DataExchange', 'DETools', 'Draw' | ForEach-Object { "-DBUILD_MODULE_$_=OFF" }
$options += 'FREETYPE', 'FREEIMAGE', 'FFMPEG', 'OPENVR', 'TBB', 'TK', 'OPENGL', 'GLES2', 'D3D', 'VTK', 'DRACO', 'RAPIDJSON' | ForEach-Object { "-DUSE_$_=OFF" }
cmake -G Ninja -S $Source -B "$BuildDir\occt-wasm-obj" @options; Assert-Success 'CMake'
cmake --build "$BuildDir\occt-wasm-obj" --target install; Assert-Success 'Building Open CASCADE'

# Licence texts of what ends up in the module
$texts = "$BuildDir\occt-wasm\licenses"
New-Item -ItemType Directory -Force $texts | Out-Null
$em = "$sdk\upstream\emscripten"
Copy-Item "$Source\OCCT_LGPL_EXCEPTION.txt" "$texts\1 Open CASCADE, Ausnahme.txt"
Copy-Item "$Source\LICENSE_LGPL_21.txt" "$texts\2 Open CASCADE, LGPL-2.1.txt"
Copy-Item "$em\LICENSE" "$texts\3 Emscripten.txt"
Copy-Item "$em\system\lib\libc\musl\COPYRIGHT" "$texts\4 musl.txt"
Copy-Item "$em\system\lib\libcxx\LICENSE.TXT" "$texts\5 libc++.txt"
Copy-Item "$em\system\lib\libcxxabi\LICENSE.TXT" "$texts\6 libc++abi.txt"
Copy-Item "$em\system\lib\libunwind\LICENSE.TXT" "$texts\7 libunwind.txt"
Copy-Item "$em\system\lib\compiler-rt\LICENSE.TXT" "$texts\8 compiler-rt.txt"
Write-Host "Done: $BuildDir\occt-wasm"
