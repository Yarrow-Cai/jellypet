const $ = (id) => document.getElementById(id);

let cfg = null;
let hooksData = null;
let toastTimer = null;

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

// ---------- Tabs ----------
document.querySelectorAll('.tabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b === btn));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('on', p.id === 'tab-' + tab));
    if (tab === 'hooks') refreshHooks();
  });
});

// ---------- 外观与交互 ----------
function formatClock(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

function renderPomodoro(p) {
  const el = $('pomoClock');
  if (!el) return;
  if (!p || !p.running) {
    el.textContent = '未开启';
    return;
  }
  const tag = p.mode === 'break' ? '休息中 ' : '专注中 ';
  el.textContent = tag + formatClock(p.remainingSec);
}

function render(c) {
  cfg = c;
  document.querySelectorAll('#sizeSeg button').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.scale) === Number(c.scale));
  });
  document.querySelectorAll('#skinSeg button').forEach((b) => {
    b.classList.toggle('on', b.dataset.skin === (c.skin || 'classic'));
  });
  $('agentColors').checked = c.agentColors !== false;
  $('alwaysOnTop').checked = !!c.alwaysOnTop;
  $('snap').checked = !!c.snap;
  $('edgeCrawl').checked = c.edgeCrawl !== false;
  $('sound').checked = c.sound !== false;
  $('passthrough').checked = !!c.passthrough;
  $('autoLaunch').checked = !!c.autoLaunch;
  $('edgeClip').value = String(c.edgeClip ?? 45);
  $('remindMinutes').value = String(c.remindMinutes ?? 0);
}

async function refresh() {
  const info = await window.jpSettings.get();
  render(info.config);
  renderPomodoro(info.pomodoro);
  $('info').textContent = `窗口 ${info.bounds.x},${info.bounds.y} · ${info.bounds.width}×${info.bounds.height} · 状态 ${info.state} · 会话 ${info.activeSessions ?? 0}`;
}

async function apply(patch) {
  const next = await window.jpSettings.apply(patch);
  render(next);
  refresh();
}

document.querySelectorAll('#sizeSeg button').forEach((b) => {
  b.addEventListener('click', () => apply({ scale: Number(b.dataset.scale) }));
});
document.querySelectorAll('#skinSeg button').forEach((b) => {
  b.addEventListener('click', () => apply({ skin: b.dataset.skin }));
});
$('agentColors').addEventListener('change', (e) => apply({ agentColors: e.target.checked }));
$('alwaysOnTop').addEventListener('change', (e) => apply({ alwaysOnTop: e.target.checked }));
$('snap').addEventListener('change', (e) => apply({ snap: e.target.checked }));
$('edgeCrawl').addEventListener('change', (e) => apply({ edgeCrawl: e.target.checked }));
$('sound').addEventListener('change', (e) => apply({ sound: e.target.checked }));
$('passthrough').addEventListener('change', (e) => apply({ passthrough: e.target.checked }));
$('autoLaunch').addEventListener('change', (e) => apply({ autoLaunch: e.target.checked }));
$('edgeClip').addEventListener('change', (e) => apply({ edgeClip: Number(e.target.value) }));
$('remindMinutes').addEventListener('change', (e) => {
  const mins = Number(e.target.value);
  apply({ remindMinutes: mins });
  showToast(mins > 0 ? `已开启每 ${mins} 分钟久坐提醒` : '已关闭久坐提醒');
});

// ---------- 番茄钟与测试 ----------
document.querySelectorAll('[data-pomo]').forEach((b) => {
  b.addEventListener('click', async () => {
    const mins = Number(b.dataset.pomo);
    const mode = b.dataset.mode || 'focus';
    const snap = await window.jpSettings.pomodoroStart(mins, mode);
    renderPomodoro(snap);
    showToast(mode === 'break' ? `开始休息 ${mins} 分钟` : `开始专注 ${mins} 分钟`);
  });
});
$('pomoStop').addEventListener('click', async () => {
  const snap = await window.jpSettings.pomodoroStop();
  renderPomodoro(snap);
  showToast('已停止番茄钟');
});
$('testRemind').addEventListener('click', async () => {
  await window.jpSettings.testRemind();
  showToast('已发送提醒气泡');
});

document.querySelectorAll('[data-state]').forEach((b) => {
  b.addEventListener('click', () => window.jpSettings.testState(b.dataset.state));
});
$('testMulti').addEventListener('click', () => window.jpSettings.testMulti());
document.querySelectorAll('[data-expr]').forEach((b) => {
  b.addEventListener('click', () => window.jpSettings.testExpr(b.dataset.expr));
});

$('reset').addEventListener('click', async () => { await window.jpSettings.reset(); refresh(); });
$('hide').addEventListener('click', () => window.jpSettings.hide());
$('quit').addEventListener('click', () => window.jpSettings.quit());

// ---------- Agent Hooks 管理 ----------
function renderHooks(data) {
  hooksData = data;
  $('hookScriptBox').textContent = `${data.scriptPath} working`;
  const box = $('hooksList');
  box.innerHTML = '';

  for (const agent of data.agents) {
    const item = document.createElement('div');
    item.className = 'hook-item';

    const statusBadge = agent.installed
      ? (agent.partial
          ? `<span class="badge warn">部分接入 ${agent.installedEvents.length}/${agent.totalEvents}</span>`
          : `<span class="badge ok">已接入</span>`)
      : (agent.detected
          ? `<span class="badge off">未接入</span>`
          : `<span class="badge off">未检测到目录</span>`);

    const btnLabel = agent.installed ? '卸载 Hook' : '一键接入';
    const btnClass = agent.installed ? 'act sm danger' : 'act sm primary';

    item.innerHTML = `
      <div class="hook-head">
        <div>
          <span class="label">${agent.name}</span>${statusBadge}
          <div class="hint">${agent.hint}</div>
        </div>
        <div style="display:flex;gap:6px;flex:0 0 auto">
          <button class="${btnClass}" data-hook-toggle="${agent.id}" data-enable="${agent.installed ? '0' : '1'}">${btnLabel}</button>
        </div>
      </div>
      <div class="hook-meta">
        <div class="hook-path" title="${agent.configPath}">${agent.configPath}</div>
        <button class="act sm" data-reveal="${agent.configPath}">定位</button>
      </div>
    `;
    box.appendChild(item);
  }

  box.querySelectorAll('[data-hook-toggle]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const agentId = btn.dataset.hookToggle;
      const enable = btn.dataset.enable === '1';
      btn.disabled = true;
      const res = await window.jpSettings.hooksToggle(agentId, enable);
      if (res && res.ok) {
        renderHooks(res.all);
        showToast(enable ? `${res.status.name} Hook 已接入` : `${res.status.name} Hook 已卸载`);
      } else {
        btn.disabled = false;
        showToast('操作失败：' + (res?.error || '未知错误'));
      }
    });
  });

  box.querySelectorAll('[data-reveal]').forEach((btn) => {
    btn.addEventListener('click', () => window.jpSettings.revealPath(btn.dataset.reveal));
  });
}

async function refreshHooks() {
  const data = await window.jpSettings.hooksList();
  renderHooks(data);
}

$('copyScript').addEventListener('click', async () => {
  if (!hooksData) return;
  await window.jpSettings.copyText(hooksData.scriptPath);
  showToast('已复制脚本路径');
});

$('copyCurl').addEventListener('click', async () => {
  const endpoint = hooksData?.endpoint || 'http://127.0.0.1:19527/state';
  await window.jpSettings.copyText(`curl -s -X POST ${endpoint} -H 'content-type: application/json' -d '{"state":"working"}'`);
  showToast('已复制 curl 示例');
});

$('refreshHooks').addEventListener('click', async () => {
  await refreshHooks();
  showToast('已刷新检测状态');
});

refresh();
refreshHooks();
setInterval(refresh, 1000);
