#!/usr/bin/env bash
# JellyPet 状态钩子：把 agent 事件转成多会话状态
# 用法：agent-state.sh [working|waiting|failed|idle] [agentName]
#       agent-state.sh permission [agentName]   ← Claude Code PermissionRequest：在桌宠气泡里允许/拒绝
# 或从 stdin 读 Claude Code / Codex / MiniMax / Antigravity / CodeBuddy / Qoder / Trae 的 hook JSON
#
# Python 自己读 stdin（不经 argv，避免大段 Write 内容撑爆参数长度），也自己发 HTTP。
# 任何异常都静默退出 0：桌宠没开 / 端口不通时，Agent 照常走原流程。
PY=$(cat <<'PYCODE'
import hashlib, json, os, sys, urllib.request

PORT = os.environ.get("JELLYPET_PORT", "19527")
arg_mode = (sys.argv[1] if len(sys.argv) > 1 else "").strip()
arg_agent = (sys.argv[2] if len(sys.argv) > 2 else "").strip() or os.environ.get("JELLYPET_AGENT", "").strip()

raw = ""
try:
    if not sys.stdin.isatty():
        raw = sys.stdin.read()
except Exception:
    raw = ""

d = {}
try:
    parsed = json.loads(raw) if raw.strip() else {}
    if isinstance(parsed, dict):
        d = parsed
except Exception:
    d = {}

def s(v):
    return v.strip() if isinstance(v, str) else ""

def short(v, n=80):
    t = " ".join(str(v or "").split()).strip()
    return t[:n] + ("…" if len(t) > n else "")

hook = s(d.get("hook_event_name") or d.get("hookEventName") or d.get("event"))
tool_name = s(d.get("tool_name") or d.get("toolName"))
tool_input = d.get("tool_input") if isinstance(d.get("tool_input"), dict) else {}

def tool_detail(name, inp):
    if not name:
        return ""
    base = lambda p: os.path.basename(str(p or "").rstrip("/\\")) or str(p or "")
    if name in ("Bash", "RunCommand"):  # RunCommand：Trae 的终端工具
        return short(inp.get("command"), 120)
    if name in ("Edit", "MultiEdit", "Write", "Read", "NotebookEdit", "NotebookRead"):
        return base(inp.get("file_path") or inp.get("notebook_path") or inp.get("path"))
    if name in ("Glob", "Grep"):
        return short(inp.get("pattern"), 60)
    if name == "LS":
        return base(inp.get("path"))
    if name == "WebFetch":
        url = str(inp.get("url") or "")
        return short(url.split("://", 1)[-1], 60)
    if name == "WebSearch":
        return short(inp.get("query"), 60)
    if name in ("Task", "Agent"):
        return short(inp.get("description") or inp.get("subagent_type"), 60)
    if name == "AskUserQuestion":
        qs = inp.get("questions")
        if isinstance(qs, list) and qs and isinstance(qs[0], dict):
            return short(qs[0].get("question"), 90)
        return ""
    return ""

state = arg_mode if arg_mode not in ("", "permission") else ""
notif_type = s(d.get("notification_type") or d.get("notificationType"))
notif_text = ""
if not state and arg_mode != "permission":
    if hook in ("UserPromptSubmit", "PreToolUse", "PostToolUse", "SubagentStart", "PreInvocation"):
        state = "working"
    elif hook in ("Notification", "PermissionRequest", "Elicitation"):
        # idle_prompt / auth_* / *_complete 之类不是“等你确认”，不打扰
        # ask_user_question / document_review / browser_interaction 是 Trae 的“等你操作”通知
        if hook == "Notification" and notif_type and notif_type not in (
            "permission_prompt", "elicitation_dialog", "elicitation_url_dialog", "agent_needs_input",
            "ask_user_question", "document_review", "browser_interaction"
        ):
            sys.exit(0)
        state = "waiting"
        notif_text = short(d.get("message"), 120)
    elif hook in ("PostToolUseFailure", "StopFailure"):
        state = "failed"
    else:
        state = "idle"

cwd = s(d.get("cwd")) or os.getcwd()
proj = os.path.basename(cwd.rstrip("/\\")) if cwd else ""
agent = arg_agent or s(d.get("agent") or d.get("agent_name")) or "Agent"
session_id = s(d.get("session_id") or d.get("sessionId") or d.get("conversation_id"))
session_id = f"{agent}:{session_id}" if session_id else f"{agent}:{proj or 'default'}"

title_src = (
    d.get("session_title") or d.get("sessionTitle") or d.get("conversation_title")
    or d.get("title") or d.get("prompt") or d.get("user_prompt")
    or ("" if hook == "Notification" else d.get("message")) or ""
)
real_title = short(title_src, 32)

out = {
    "sessionId": session_id,
    "agent": agent,
    "title": real_title or (f"{agent} · {proj}" if proj else agent),
    "fallbackTitle": not bool(real_title),
    "cwd": cwd,
}
if hook:
    out["event"] = hook
if tool_name:
    out["toolName"] = tool_name
    det = tool_detail(tool_name, tool_input)
    if det:
        out["detail"] = det
    try:
        blob = tool_name + "\n" + json.dumps(tool_input, sort_keys=True, ensure_ascii=False)
        out["toolKey"] = hashlib.sha1(blob.encode("utf-8")).hexdigest()[:16]
    except Exception:
        pass
if notif_text:
    out["text"] = notif_text
# 让桌宠点击气泡时能切回正确的终端 / 编辑器窗口
for env_key, field in (("__CFBundleIdentifier", "appBundleId"), ("TERM_PROGRAM", "termProgram"), ("ITERM_SESSION_ID", "itermSessionId")):
    v = os.environ.get(env_key, "").strip()
    if v:
        out[field] = v[:128]

def post(path, body, timeout):
    req = urllib.request.Request(
        f"http://127.0.0.1:{PORT}{path}",
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8") or "{}")

try:
    if arg_mode == "permission":
        # 桌宠持有请求直到你点了允许/拒绝、切回终端、或超时；拿不到决定就什么都不输出，走终端原生确认
        res = post("/permission", out, 330)
        decision = res.get("decision") if isinstance(res, dict) else None
        if decision in ("allow", "deny"):
            dec = {"behavior": decision}
            if decision == "deny":
                dec["message"] = s(res.get("message")) or "用户在 JellyPet 气泡中拒绝了这次操作"
            print(json.dumps({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": dec}}, ensure_ascii=False))
    else:
        out["state"] = state
        post("/state", out, 2)
except Exception:
    pass
sys.exit(0)
PYCODE
)
exec /usr/bin/python3 -c "$PY" "$@"
