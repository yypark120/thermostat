#!/bin/bash
# .claude/hooks/on-stop.sh: runs scripts/check.sh when Claude wants to stop.
# Exit 0 lets Claude stop; exit 2 sends it back with the failure on stderr.
cd "$CLAUDE_PROJECT_DIR" || exit 2
state="$(git rev-parse --git-dir 2>/dev/null || echo /tmp)/claude-check"
tries="$state.tries"

# Skip when nothing changed since the last passing run (keeps chat-only turns fast).
fingerprint="$(git rev-parse HEAD 2>/dev/null)$(git status --porcelain 2>/dev/null | md5 -q 2>/dev/null || git status --porcelain | md5sum)"
[ -f "$state.ok" ] && [ "$(cat "$state.ok")" = "$fingerprint" ] && exit 0

if bash scripts/check.sh > "$state.log" 2>&1 < /dev/null; then
  rm -f "$tries"; echo "$fingerprint" > "$state.ok"; exit 0
fi

# Still failing after three tries, so let Claude stop and say so.
echo try >> "$tries"
if [ "$(wc -l < "$tries")" -gt 3 ]; then
  rm -f "$tries"
  echo '{"systemMessage": "scripts/check.sh is still failing after three tries"}'
  exit 0
fi

echo "scripts/check.sh failed:" >&2
tail -n 80 "$state.log" | tail -c 8000 >&2
echo "Fix the cause. If a check is wrong or you can't reach something, don't work around it: say what's blocking you." >&2
echo "Checks failed"
exit 2
