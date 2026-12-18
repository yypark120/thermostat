#!/bin/bash
# scripts/check.sh: the checks that have to pass before a change is done (Thermostat unit tests).
# Run by .claude/hooks/on-stop.sh at the end of each Claude turn that changed something.
set -o pipefail
cd "$(dirname "$0")/.." || exit 1
TZ=America/Detroit node --test test/*.test.js
