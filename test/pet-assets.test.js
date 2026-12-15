const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  PATCH_RULES,
  patchPetJsWithReport,
  inspectIndexHtml,
  injectIndexHtml,
  discoverKimiWorkAssets,
  importPetAssets,
  inspectPetDirectory,
  resolvePetDirectory
} = require('../src/pet-assets');

function buildSyntheticPetJs() {
  return [
    'window.DaimonPetThree = { mount() { return {}; } };',
    ...PATCH_RULES.map((r) => r.anchor)
  ].join('\n');
}

function buildSyntheticIndexHtml() {
  return `<!doctype html>
<html>
<head>
  <title>Pet</title>
</head>
<body>
  <canvas id="pet-three"></canvas>
  <script>
    const threeApi = window.DaimonPetThree;
    threePetHandle = threeApi.mount(threePet, { onBodyBoundsChange: () => {} });
  </script>
</body>
</html>`;
}

test('patchPetJsWithReport matches all anchors and detects already-patched code', () => {
  const raw = Buffer.from(buildSyntheticPetJs(), 'utf8');
  const first = patchPetJsWithReport(raw);
  assert.equal(first.compatibility, 'full');
  assert.equal(first.appliedCount, PATCH_RULES.length);
  assert.equal(first.missed.length, 0);

  const second = patchPetJsWithReport(first.buffer);
  assert.equal(second.compatibility, 'full');
  assert.equal(second.appliedCount, PATCH_RULES.length);
  assert.equal(second.buffer.toString('utf8'), first.buffer.toString('utf8'));

  const partial = patchPetJsWithReport(Buffer.from('window.DaimonPetThree = {};\n' + PATCH_RULES[0].anchor, 'utf8'));
  assert.equal(partial.compatibility, 'partial');
  assert.equal(partial.appliedCount, 1);

  const incompat = patchPetJsWithReport(Buffer.from('console.log("not pet");', 'utf8'));
  assert.equal(incompat.compatibility, 'incompatible');
});

test('injectIndexHtml injects shim and handle idempotently', () => {
  const raw = buildSyntheticIndexHtml();
  const before = inspectIndexHtml(raw);
  assert.equal(before.shimPresent, false);
  assert.equal(before.handlePresent, false);
  assert.equal(before.autoPatchable, true);

  const once = injectIndexHtml(raw);
  assert.equal(once.shimInjected, true);
  assert.equal(once.handleInjected, true);
  assert.equal(once.shimPresent, true);
  assert.equal(once.handlePresent, true);

  const twice = injectIndexHtml(once.html);
  assert.equal(twice.shimInjected, false);
  assert.equal(twice.handleInjected, false);
  assert.equal(twice.html, once.html);
});

test('discoverKimiWorkAssets, importPetAssets, and resolvePetDirectory work end-to-end', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-assets-'));
  const fakeHome = path.join(tmpDir, 'home');
  const widgetWs = path.join(fakeHome, '.kimi-work', 'daimon-share', 'daimon', 'agents', 'main', 'blueprint', 'widgets', 'w-123', 'workspace');
  const userPetDir = path.join(tmpDir, 'userData', 'pet');
  const repoPetDir = path.join(tmpDir, 'repo', 'pet');
  fs.mkdirSync(widgetWs, { recursive: true });

  fs.writeFileSync(path.join(widgetWs, 'pet.json'), JSON.stringify({ id: 'kimi', renderer: 'three', three: { file: 'pet.js', scene: 'kimi-jelly' } }));
  fs.writeFileSync(path.join(widgetWs, 'pet.js'), buildSyntheticPetJs());
  fs.writeFileSync(path.join(widgetWs, 'index.html'), buildSyntheticIndexHtml());

  const discovered = discoverKimiWorkAssets({ homeDir: fakeHome });
  assert.equal(discovered.length, 1);
  assert.equal(discovered[0].widgetId, 'w-123');
  assert.equal(discovered[0].status, 'ready');

  const imported = importPetAssets(discovered[0].dir, userPetDir);
  assert.equal(imported.status, 'ready');
  assert.equal(imported.html.shimPresent, true);
  assert.equal(imported.html.handlePresent, true);
  // Raw pet.js is kept untouched on disk so sha256 stays original
  assert.equal(fs.readFileSync(path.join(userPetDir, 'pet.js'), 'utf8'), buildSyntheticPetJs());

  const resolved = resolvePetDirectory({ userDataPetDir: userPetDir, repoPetDir });
  assert.equal(resolved.dir, userPetDir);
  assert.equal(resolved.sourceType, 'userData');

  const missingReport = inspectPetDirectory(path.join(tmpDir, 'missing'), 'none');
  assert.equal(missingReport.status, 'missing');
  assert.equal(missingReport.ready, false);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
