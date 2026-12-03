# Builds the whisper-server that vizzy downloads as its built-in Whisper
# (src-tauri/src/whisper_local.rs, PLAN-whisper.md): whisper.cpp with Vulkan,
# one statically linked exe that needs nothing but a GPU driver.
#
#   powershell -File tools/whisper-server/build-win.ps1 [-Tag v1.9.5] [-Out ..\vizzy-build]
#
# Needs once:  winget install Kitware.CMake KhronosGroup.VulkanSDK
# plus the MSVC build tools the Rust toolchain already wants.
#
# Prints size and SHA-256. Upload the exe to the GitHub release
# `whisper-server-<version>` and put URL, size and hash into PROGRAM in
# whisper_local.rs — a new build has a new hash, so the three go together.

param(
  [string]$Tag = "v1.9.5",
  [string]$Out = (Join-Path $PSScriptRoot "..\..\..\vizzy-build")
)
$ErrorActionPreference = "Stop"

if (-not $env:VULKAN_SDK) {
  $sdk = Get-ChildItem "C:\VulkanSDK" -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
  if (-not $sdk) { throw "Vulkan SDK not found (winget install KhronosGroup.VulkanSDK)" }
  $env:VULKAN_SDK = $sdk.FullName
}
$env:PATH = "$env:VULKAN_SDK\Bin;$env:PATH"

New-Item -ItemType Directory -Force $Out | Out-Null
$src = Join-Path $Out "whisper.cpp"
if (-not (Test-Path $src)) {
  git clone --depth 1 --branch $Tag https://github.com/ggml-org/whisper.cpp $src
}

# static, and without OpenMP: with it the exe wants VCOMP140.DLL, which a
# fresh Windows does not have. The GPU does the work either way.
cmake -S $src -B "$src\build-vk" -G "Visual Studio 17 2022" -A x64 `
  -DGGML_VULKAN=1 -DGGML_OPENMP=OFF `
  -DWHISPER_BUILD_SERVER=ON -DWHISPER_BUILD_TESTS=OFF `
  -DBUILD_SHARED_LIBS=OFF `
  -DCMAKE_POLICY_DEFAULT_CMP0091=NEW -DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded
cmake --build "$src\build-vk" --config Release --target whisper-server -j 12

$version = $Tag.TrimStart("v")
$exe = Join-Path $Out "out\whisper-server-$version-vulkan-win-x64.exe"
New-Item -ItemType Directory -Force (Split-Path $exe) | Out-Null
Copy-Item "$src\build-vk\bin\Release\whisper-server.exe" $exe -Force

"file:   $exe"
"size:   $((Get-Item $exe).Length)"
"sha256: $((Get-FileHash $exe -Algorithm SHA256).Hash.ToLower())"
