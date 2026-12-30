#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
cargo build --release --features live --locked
exec "${CARGO_TARGET_DIR:-target}/release/forma" --dev
