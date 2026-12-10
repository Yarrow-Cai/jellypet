#!/usr/bin/env bash
# JellyPet 状态钩子：把 agent 事件转成多会话状态
# 用法：agent-state.sh [working|waiting|failed|idle] [agentName]
# 或从 stdin 读 Claude Code / Codex / MiniMax / Antigravity 的 hook JSON
set -euo pipefail
PORT="${JELLYPET_PORT:-19527}"

arg_state="${1:-}"
arg_agent="${2:-${JELLYPET_AGENT:-}}"

stdin_payload=""
if [ ! -t 0 ]; then
  stdin_payload="$(cat || true)"
fi

json_body="$(printf '%s' "$stdin_payload" | /usr/bin/python3 - "$arg_state" "$arg_agent" "$PWD" <<'PY'
import json, os, sys

arg_state = (sys.argv[1] or "").strip()
arg_agent = (sys.argv[2] or "").strip()
cwd_arg = sys.argv[3] or ""

raw = sys.stdin.read().strip()
d = {}
if raw:
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            d = parsed
    except Exception:
        d = {}

hook = str(d.get("hook_event_name") or d.get("hookEventName") or d.get("event") or "").strip()

state = arg_state
if not state:
    if hook in ("UserPromptSubmit", "PreToolUse", "SubagentStart", "PreInvocation"):
        state = "working"
    elif hook in ("Notification", "PermissionRequest", "Elicitation"):
        state = "waiting"
    elif hook in ("PostToolUseFailure", "StopFailure"):
        state = "failed"
    elif hook in ("Stop", "SessionEnd", "PostCompact", "TeammateIdle", "PostInvocation"):
        state = "idle"
    else:
        state = "idle"

cwd = str(d.get("cwd") or cwd_arg or "").strip()
proj = os.path.basename(cwd.rstrip("/\\")) if cwd else ""

agent = arg_agent or str(d.get("agent") or d.get("agent_name") or "").strip() or "Agent"
session_id = str(d.get("session_id") or d.get("sessionId") or d.get("conversation_id") or "").strip()
if not session_id:
    session_id = f"{agent}:{proj or 'default'}"
else:
    session_id = f"{agent}:{session_id}"

def clean_title(s):
    s = " ".join(str(s or "").split()).strip()
    if not s:
        return ""
    return s[:32] + ("…" if len(s) > 32 else "")

raw_title = (
    d.get("session_title")
    or d.get("sessionTitle")
    or d.get("conversation_title")
    or d.get("title")
    or d.get("prompt")
    or d.get("user_prompt")
    or d.get("message")
    or ""
)
real_title = clean_title(raw_title)
fallback_title = f"{agent} · {proj}" if proj else agent

out = {
    "state": state,
    "sessionId": session_id,
    "agent": agent,
    "title": real_title or fallback_title,
    "fallbackTitle": not bool(real_title),
    "cwd": cwd,
}

print(json.dumps(out, ensure_ascii=False))
PY
)"

curl -s -m 2 -X POST "http://127.0.0.1:${PORT}/state" \
  -H 'content-type: application/json' \
  -d "$json_body" >/dev/null || true
