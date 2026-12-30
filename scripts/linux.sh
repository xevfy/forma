#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
cargo build --release --locked
mkdir -p dist
install -m 755 "${CARGO_TARGET_DIR:-target}/release/forma" dist/forma
cp LICENSE THIRD_PARTY_NOTICES.txt ui/LUCIDE-LICENSE ui/INTER-LICENSE dist/
