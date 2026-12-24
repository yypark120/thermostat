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
# The Chrome Web Store zip: manifest at the root and no "key", which the store rejects on upload.
cp -R extension dist/stage/store
find dist/stage/store -name '.DS_Store' -delete
node -e 'const fs=require("fs"),f="dist/stage/store/manifest.json",m=JSON.parse(fs.readFileSync(f));delete m.key;fs.writeFileSync(f,JSON.stringify(m,null,2)+"\n")'
(cd dist/stage/store && zip -qr "../../thermostat-$version-store.zip" .)
rm -rf dist/stage
echo "dist/thermostat-$version.zip"
echo "dist/thermostat-$version-store.zip"
