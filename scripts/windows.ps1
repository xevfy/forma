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
} finally { Pop-Location }
