$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
  cargo build --release --locked
  if ($LASTEXITCODE -ne 0) { throw "Cargo build failed" }
  $target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { 'target' }
  New-Item -ItemType Directory -Force -Path dist | Out-Null
  Copy-Item (Join-Path $target 'release/forma.exe') -Destination 'dist/Forma.exe'
  Get-ChildItem (Join-Path $target 'release') -Filter '*.dll' | Copy-Item -Destination dist
  Get-ChildItem (Join-Path $target 'release/build/webview2-com-sys-*/out/x64/WebView2Loader.dll') | Copy-Item -Destination dist
  Copy-Item LICENSE, THIRD_PARTY_NOTICES.txt, ui/LUCIDE-LICENSE, ui/INTER-LICENSE -Destination dist
  $nsis = Get-Command makensis -ErrorAction SilentlyContinue
  $compiler = if ($nsis) { $nsis.Source } else { Join-Path ${env:ProgramFiles(x86)} 'NSIS/makensis.exe' }
  if (-not (Test-Path $compiler)) { throw 'Install NSIS to build the .exe installer.' }
  $version = (Select-String '^version = "(.+)"' Cargo.toml).Matches.Groups[1].Value
  & $compiler "/DVERSION=$version" "/DSOURCE_DIR=$((Resolve-Path dist).Path)" "/DOUTPUT_FILE=$((Resolve-Path dist).Path)/Forma-Setup-x64.exe" scripts/installer.nsi
  if ($LASTEXITCODE -ne 0) { throw 'NSIS packaging failed' }
} finally { Pop-Location }
