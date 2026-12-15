const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DEFAULT_CONFIG,
  sanitizeConfig,
  loadConfigFromFile,
  saveConfigToFile
} = require('../src/core/config');

test('sanitizeConfig keeps valid fields and strips unknown or invalid ones', () => {
  const out = sanitizeConfig({
    scale: 1.25,
    skin: 'sakura',
    edgeClip: 90,
    remindMinutes: 45,
    sound: false,
    unknownField: 'evil',
    __proto__: { polluted: true }
  });

  assert.equal(out.scale, 1.25);
  assert.equal(out.skin, 'sakura');
  assert.equal(out.edgeClip, 90);
  assert.equal(out.remindMinutes, 45);
  assert.equal(out.sound, false);
  assert.equal('unknownField' in out, false);
  assert.equal(({}).polluted, undefined);
});

test('sanitizeConfig rejects out-of-range scale and unknown skin', () => {
  const out = sanitizeConfig({
    scale: 99,
    skin: 'nonexistent',
    alwaysOnTop: 'yes',
    edgeClip: -10,
    remindMinutes: 999
  }, DEFAULT_CONFIG);

  assert.equal(out.scale, DEFAULT_CONFIG.scale);
  assert.equal(out.skin, DEFAULT_CONFIG.skin);
  assert.equal(out.alwaysOnTop, DEFAULT_CONFIG.alwaysOnTop);
  assert.equal(out.edgeClip, DEFAULT_CONFIG.edgeClip);
  assert.equal(out.remindMinutes, DEFAULT_CONFIG.remindMinutes);
});

test('saveConfigToFile and loadConfigFromFile round-trip safely', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-cfg-'));
  const cfgPath = path.join(tmpDir, 'jellypet-config.json');

  saveConfigToFile(cfgPath, { scale: 1.5, skin: 'cyber', edgeClip: 0, extra: 123 });
  const loaded = loadConfigFromFile(cfgPath);
  assert.equal(loaded.scale, 1.5);
  assert.equal(loaded.skin, 'cyber');
  assert.equal(loaded.edgeClip, 0);
  assert.equal('extra' in loaded, false);

  fs.writeFileSync(cfgPath, '{bad json', 'utf8');
  const fallback = loadConfigFromFile(cfgPath);
  assert.deepEqual(fallback, DEFAULT_CONFIG);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
