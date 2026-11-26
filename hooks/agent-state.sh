#!/usr/bin/env bash
# JellyPet 状态钩子：把 agent 事件转成宠物状态
# 用法：agent-state.sh working|waiting|failed|idle
# 或从 stdin 读 Claude Code / Codex 的 hook JSON（自动按 hook_event_name 推断）
set -euo pipefail
PORT="${JELLYPET_PORT:-19527}"

state="${1:-}"

if [ -z "$state" ] && [ ! -t 0 ]; then
  payload="$(cat || true)"
  hook="$(printf '%s' "$payload" | /usr/bin/python3 -c 'import json,sys;
try:
    d=json.load(sys.stdin)
except Exception:
    print(""); raise SystemExit
print(d.get("hook_event_name") or d.get("hookEventName") or "")' 2>/dev/null || true)"
  case "$hook" in
    UserPromptSubmit|PreToolUse) state=working ;;
    Notification) state=waiting ;;
    PostToolUseFailure|StopFailure) state=failed ;;
    Stop|SessionEnd|PostCompact) state=idle ;;
    *) state=idle ;;
  esac
fi

state="${state:-idle}"
curl -s -m 2 -X POST "http://127.0.0.1:${PORT}/state" \
  -H 'content-type: application/json' \
  -d "{\"state\":\"${state}\"}" >/dev/null || true
