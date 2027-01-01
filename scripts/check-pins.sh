#!/usr/bin/env bash
# Every line of ours that shows how to add this package pins one version exactly: the current one, or
# in an announcement the one it announces, if it is not the current one.
set -euo pipefail
version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)
names='vortex'
start="^[^a-zA-Z]*(${names}) = (\\{ version = )?\\\\?\""
offer="package = \\\\?\"(${names})\\\\?\", version = |${start}[=^~0-9]|\"@avarok/(${names})\": \"|(cargo add|cargo install|npm i|npm install|pip install)( --?[a-z-]+)* (@avarok/)?(${names})([^a-zA-Z_/.-]|\$)|(^|[^a-z-])(${names})==[0-9]"
found=0 loose=0
while IFS= read -r hit; do
  file=${hit%%:*}
  want=$version
  if [[ "$file" =~ announcing-([0-9]+\.[0-9]+\.[0-9]+)\.md$ ]]; then want="(${version}|${BASH_REMATCH[1]})"; fi
  found=$((found + 1))
  # A line taken out of a diff shows what was there before.
  [[ "$hit" =~ ^[^:]*:[0-9]+:-\  ]] && continue
  exact="\"=${want//./\\.}\\\\?\"|(${names})(==|@=?)${want//./\\.}([^0-9.]|\$)|\"@avarok/(${names})\": \"${want//./\\.}\""
  if ! grep -q -E -- "$exact" <<<"$hit"; then
    echo "::error file=${file}::not an exact pin of ${want}: ${hit#*:}"
    loose=$((loose + 1))
  fi
done < <(git grep -n -E -- "$offer" -- README.md llms.txt refresh.toml 'docs/*.md' src/lib.rs 'crates/*/src/lib.rs')
[ "$found" -ge 4 ] || { echo "::error::only ${found} lines found: the pins are no longer where this check looks"; exit 1; }
[ "$loose" -eq 0 ] || exit 1
echo "pins: ${found} lines, all exact"
