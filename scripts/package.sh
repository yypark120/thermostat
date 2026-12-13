#!/bin/sh
# Builds dist/thermostat-<version>.zip: the extension folder, renamed to "thermostat", ready for
# Load unpacked. Used by the release workflow; also fine to run by hand.
set -e
cd "$(dirname "$0")/.."
version=$(node -p "require('./extension/manifest.json').version")
rm -rf dist && mkdir -p dist/stage
cp -R extension dist/stage/thermostat
find dist/stage -name '.DS_Store' -delete
(cd dist/stage && zip -qr "../thermostat-$version.zip" thermostat)
rm -rf dist/stage
echo "dist/thermostat-$version.zip"
