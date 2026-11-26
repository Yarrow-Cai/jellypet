const $ = (id) => document.getElementById(id);

let cfg = null;

function render(c) {
  cfg = c;
  document.querySelectorAll('#sizeSeg button').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.scale) === Number(c.scale));
  });
  $('alwaysOnTop').checked = !!c.alwaysOnTop;
  $('snap').checked = !!c.snap;
  $('passthrough').checked = !!c.passthrough;
  $('autoLaunch').checked = !!c.autoLaunch;
  $('edgeClip').value = String(c.edgeClip ?? 45);
}

async function refresh() {
  const info = await window.jpSettings.get();
  render(info.config);
  $('info').textContent = `窗口 ${info.bounds.x},${info.bounds.y} · ${info.bounds.width}×${info.bounds.height} · 状态 ${info.state}`;
}

async function apply(patch) {
  const next = await window.jpSettings.apply(patch);
  render(next);
  refresh();
}

document.querySelectorAll('#sizeSeg button').forEach((b) => {
  b.addEventListener('click', () => apply({ scale: Number(b.dataset.scale) }));
});
$('alwaysOnTop').addEventListener('change', (e) => apply({ alwaysOnTop: e.target.checked }));
$('snap').addEventListener('change', (e) => apply({ snap: e.target.checked }));
$('passthrough').addEventListener('change', (e) => apply({ passthrough: e.target.checked }));
$('autoLaunch').addEventListener('change', (e) => apply({ autoLaunch: e.target.checked }));
$('edgeClip').addEventListener('change', (e) => apply({ edgeClip: Number(e.target.value) }));

document.querySelectorAll('[data-state]').forEach((b) => {
  b.addEventListener('click', () => window.jpSettings.testState(b.dataset.state));
});

$('reset').addEventListener('click', async () => { await window.jpSettings.reset(); refresh(); });
$('hide').addEventListener('click', () => window.jpSettings.hide());
$('quit').addEventListener('click', () => window.jpSettings.quit());

refresh();
setInterval(refresh, 1500);
