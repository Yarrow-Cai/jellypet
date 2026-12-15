const $ = (id) => document.getElementById(id);

let cfg = null;
let hooksData = null;
let toastTimer = null;

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function activateTab(tab) {
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('on', p.id === 'tab-' + tab));
  if (tab === 'hooks') refreshHooks();
  if (tab === 'assets') refreshDoctor();
}

// ---------- Tabs ----------
document.querySelectorAll('.tabs button').forEach((btn) => {
  btn.addEventListener('click', () => activateTab(btn.dataset.tab));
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

function updateBannerAndFoot(info) {
  const banner = $('globalBanner');
  const msgs = [];
  let isErr = false;
  if (info.petReport && !info.petReport.ready) {
    msgs.push('尚未导入可用的 Kimi 桌宠素材，请在“素材与诊断”页完成导入后即可显示桌宠。');
    isErr = true;
  }
  if (info.portWarning) {
    msgs.push(info.portWarning);
  }
  if (msgs.length > 0) {
    banner.textContent = msgs.join(' ');
    banner.classList.toggle('err', isErr);
    banner.classList.add('show');
  } else {
    banner.classList.remove('show', 'err');
  }
  if (info.statePort) {
    $('footEndpoint').textContent = `状态接口 POST http://127.0.0.1:${info.statePort}/state`;
  }
}

async function refresh() {
  const info = await window.jpSettings.get();
  render(info.config);
  renderPomodoro(info.pomodoro);
  updateBannerAndFoot(info);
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
function makeBadge(cls, text) {
  const span = document.createElement('span');
  span.className = 'badge ' + cls;
  span.textContent = text;
  return span;
}

function makeActionBtn(cls, text, onClick) {
  const btn = document.createElement('button');
  btn.className = cls;
  btn.textContent = text;
  btn.addEventListener('click', onClick);
  return btn;
}

function renderHooks(data) {
  hooksData = data;
  $('hookScriptBox').textContent = `${data.scriptPath} working`;
  const box = $('hooksList');
  box.textContent = '';

  for (const agent of data.agents) {
    const item = document.createElement('div');
    item.className = 'hook-item';

    const head = document.createElement('div');
    head.className = 'hook-head';

    const left = document.createElement('div');
    const nameEl = document.createElement('span');
    nameEl.className = 'label';
    nameEl.textContent = agent.name;
    left.appendChild(nameEl);

    if (agent.configError) {
      left.appendChild(makeBadge('err', '配置损坏'));
    } else if (agent.installed) {
      if (agent.partial) {
        left.appendChild(makeBadge('warn', `部分接入 ${agent.installedEvents.length}/${agent.totalEvents}`));
      } else if (agent.stalePath) {
        left.appendChild(makeBadge('warn', '路径需更新'));
      } else {
        left.appendChild(makeBadge('ok', '已接入'));
      }
    } else {
      left.appendChild(makeBadge('off', agent.detected ? '未接入' : '未检测到目录'));
    }

    const hintEl = document.createElement('div');
    hintEl.className = 'hint';
    hintEl.textContent = agent.configError || agent.hint;
    if (agent.configError) hintEl.style.color = '#ff9d9d';
    left.appendChild(hintEl);

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '6px';
    actions.style.flex = '0 0 auto';

    if (agent.needsRepair && !agent.configError) {
      const repairBtn = makeActionBtn('act sm warn', '修复', async () => {
        repairBtn.disabled = true;
        const res = await window.jpSettings.hooksRepair(agent.id);
        if (res && res.ok) {
          renderHooks(res.all);
          showToast(`${res.status.name} Hook 已修复并更新路径`);
        } else {
          repairBtn.disabled = false;
          showToast('修复失败：' + (res?.error || '未知错误'));
        }
      });
      actions.appendChild(repairBtn);
    }

    if (agent.latestBackup) {
      const restoreBtn = makeActionBtn('act sm', '回滚', async () => {
        restoreBtn.disabled = true;
        const res = await window.jpSettings.hooksRestore(agent.id);
        if (res && res.ok) {
          renderHooks(res.all);
          showToast(`已恢复 ${res.status.name} 的上一次配置备份`);
        } else {
          restoreBtn.disabled = false;
          showToast('回滚失败：' + (res?.error || '未知错误'));
        }
      });
      restoreBtn.title = `恢复备份 (${agent.latestBackup.createdAt})`;
      actions.appendChild(restoreBtn);
    }

    const enable = !agent.installed;
    const toggleBtn = makeActionBtn(
      agent.installed ? 'act sm danger' : 'act sm primary',
      agent.installed ? '卸载 Hook' : '一键接入',
      async () => {
        toggleBtn.disabled = true;
        const res = await window.jpSettings.hooksToggle(agent.id, enable);
        if (res && res.ok) {
          renderHooks(res.all);
          const bakNote = res.summary?.backupPath ? '（已备份原配置）' : '';
          showToast(enable ? `${res.status.name} Hook 已接入${bakNote}` : `${res.status.name} Hook 已卸载${bakNote}`);
        } else {
          toggleBtn.disabled = false;
          showToast('操作失败：' + (res?.error || '未知错误'));
        }
      }
    );
    actions.appendChild(toggleBtn);

    head.appendChild(left);
    head.appendChild(actions);

    const meta = document.createElement('div');
    meta.className = 'hook-meta';
    const pathEl = document.createElement('div');
    pathEl.className = 'hook-path';
    pathEl.title = agent.configPath;
    pathEl.textContent = agent.configPath;
    const revealBtn = makeActionBtn('act sm', '定位', () => window.jpSettings.revealPath(agent.configPath));
    meta.appendChild(pathEl);
    meta.appendChild(revealBtn);

    item.appendChild(head);
    item.appendChild(meta);
    box.appendChild(item);
  }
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

// ---------- 素材导入与诊断 ----------
function renderDoctor(report) {
  const box = $('assetsDoctorBox');
  box.textContent = '';

  const head = document.createElement('div');
  head.className = 'row';
  const left = document.createElement('div');
  const title = document.createElement('span');
  title.className = 'label';
  title.textContent = '当前素材目录';
  left.appendChild(title);

  if (report.status === 'ready') left.appendChild(makeBadge('ok', '完整就绪'));
  else if (report.status === 'degraded') left.appendChild(makeBadge('warn', '降级兼容'));
  else if (report.status === 'invalid') left.appendChild(makeBadge('err', '不兼容 / 损坏'));
  else left.appendChild(makeBadge('err', '缺少素材'));

  const sub = document.createElement('div');
  sub.className = 'mono';
  sub.style.marginTop = '4px';
  sub.textContent = report.dir || '未配置';
  left.appendChild(sub);

  head.appendChild(left);
  if (report.dir && report.existsDir) {
    head.appendChild(makeActionBtn('act sm', '定位', () => window.jpSettings.revealPath(report.dir)));
  }
  box.appendChild(head);

  if (report.patch) {
    const patchRow = document.createElement('div');
    patchRow.className = 'row';
    const pLeft = document.createElement('div');
    const pLabel = document.createElement('div');
    pLabel.className = 'label';
    pLabel.textContent = `运行时补丁兼容度：${report.patch.appliedCount}/${report.patch.totalCount} 命中`;
    const pHint = document.createElement('div');
    pHint.className = 'hint';
    pHint.textContent = `pet.js SHA-256: ${report.patch.shortHash} · 兼容等级: ${report.patch.compatibility}`;
    pLeft.appendChild(pLabel);
    pLeft.appendChild(pHint);
    patchRow.appendChild(pLeft);
    box.appendChild(patchRow);
  }

  const showRepairHtml = Boolean(
    report.files?.['index.html']?.exists &&
    report.html &&
    (!report.html.shimPresent || !report.html.handlePresent) &&
    report.html.autoPatchable
  );
  $('repairHtmlBtn').style.display = showRepairHtml ? 'inline-block' : 'none';

  if (report.issues && report.issues.length > 0) {
    const ul = document.createElement('ul');
    ul.className = 'issue-list';
    for (const issue of report.issues) {
      const li = document.createElement('li');
      li.textContent = issue;
      ul.appendChild(li);
    }
    box.appendChild(ul);
  }
}

function renderDiscovery(list) {
  const box = $('assetsDiscoveryList');
  box.textContent = '';
  if (!Array.isArray(list) || list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'hint';
    empty.style.paddingBottom = '8px';
    empty.textContent = '未在常见 Kimi Work 目录自动发现素材，请先在 Kimi Work 中开启一次内置桌宠，或点击“手动选择目录导入…”。';
    box.appendChild(empty);
    return;
  }

  for (const cand of list) {
    const item = document.createElement('div');
    item.className = 'cand-item';

    const head = document.createElement('div');
    head.className = 'hook-head';
    const left = document.createElement('div');
    const name = document.createElement('span');
    name.className = 'label';
    name.textContent = `Widget: ${cand.widgetId}`;
    left.appendChild(name);
    left.appendChild(makeBadge(cand.status === 'ready' ? 'ok' : 'warn', cand.status === 'ready' ? '完全兼容' : cand.compatibility));

    const meta = document.createElement('div');
    meta.className = 'hint';
    meta.textContent = `pet.js ${cand.shortHash} · ${cand.dir}`;
    left.appendChild(meta);

    const importBtn = makeActionBtn('act sm primary', '导入并启用', async () => {
      importBtn.disabled = true;
      const res = await window.jpSettings.assetsImportDir(cand.dir);
      if (res && res.ok) {
        renderDoctor(res.report);
        refresh();
        showToast('素材已导入并启用，桌宠正在启动/重载');
      } else {
        importBtn.disabled = false;
        showToast('导入失败：' + (res?.error || '未知错误'));
      }
    });

    head.appendChild(left);
    head.appendChild(importBtn);
    item.appendChild(head);
    box.appendChild(item);
  }
}

async function refreshDoctor() {
  const report = await window.jpSettings.assetsDoctor();
  renderDoctor(report);
}

$('discoverAssets').addEventListener('click', async () => {
  const box = $('assetsDiscoveryList');
  box.textContent = '';
  const loading = document.createElement('div');
  loading.className = 'hint';
  loading.style.paddingBottom = '8px';
  loading.textContent = '正在扫描 Kimi Work 目录…';
  box.appendChild(loading);

  const res = await window.jpSettings.assetsDiscover();
  renderDiscovery(res);
});

$('pickAssetsDir').addEventListener('click', async () => {
  const res = await window.jpSettings.assetsPickDir();
  if (!res || res.canceled) return;
  if (res.ok) {
    renderDoctor(res.report);
    refresh();
    showToast('素材已导入并启用');
  } else {
    showToast('导入失败：' + (res?.error || '未知错误'));
  }
});

$('repairHtmlBtn').addEventListener('click', async () => {
  const res = await window.jpSettings.assetsRepairHtml();
  if (res && res.ok) {
    renderDoctor(res.report);
    showToast('已补齐 index.html 宿主垫片');
  } else {
    showToast('修复失败：' + (res?.error || '未知错误'));
  }
});

$('refreshAssets').addEventListener('click', async () => {
  await refreshDoctor();
  showToast('已完成素材诊断');
});

const params = new URLSearchParams(window.location.search);
const initialTab = params.get('tab');
if (initialTab && document.getElementById('tab-' + initialTab)) {
  activateTab(initialTab);
}

refresh();
refreshHooks();
refreshDoctor();
setInterval(refresh, 1000);
