// 截管理面板的真实截图，拼成 docs/images/settings.png。
//   npm run docs:screenshots
// 在临时目录里搭一个「假家目录」（几个 Agent 的配置目录 + 预装的钩子），用隔离的 userData 启动源码版 App，
// 面板里显示的是假家目录的路径（截图时再替换成 ~），不会出现你本机的真实路径、也不会改你真实的 Agent 配置。
// 需要本地有宠物素材（pet/），用 Electron 的开发脚本模式驱动，见 scripts/lib/docs-shots.js。
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createHooksManager } = require('../src/hooks-manager');

const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jellypet-docs-'));
const home = path.join(tmp, 'home');

try {
  for (const dir of ['.claude', '.codex', '.codebuddy', '.qoder', '.trae/cli', '.kimi-code', '.config/amp', '.pi/agent', '.gemini/config']) {
    fs.mkdirSync(path.join(home, dir), { recursive: true });
  }
  const hooks = createHooksManager({
    homeDir: home,
    backupDir: path.join(tmp, 'backups'),
    hookScriptPath: path.join(ROOT, 'hooks', 'agent-state.sh')
  });
  for (const id of ['claude', 'codex', 'codebuddy', 'qoder', 'amp']) hooks.toggleHookWithSummary(id, true, 19527);

  const electron = require('electron'); // 在普通 Node 里 require('electron') 得到的是可执行文件路径
  const res = spawnSync(electron, [
    '.',
    `--user-data-dir=${path.join(tmp, 'userData')}`,
    '--dev-script',
    path.join(__dirname, 'lib', 'docs-shots.js')
  ], {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      HOME: home,
      JELLYPET_ALLOW_MULTI_INSTANCE: '1',
      JELLYPET_PORT: '39627',
      JELLYPET_WEB_PORT: '39628',
      JP_DOCS_OUT: path.join(ROOT, 'docs', 'images'),
      JP_FAKE_HOME: home
    }
  });
  if (res.status !== 0) throw new Error(`Electron 退出码 ${res.status}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
