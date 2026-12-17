const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DOC_FILES = ['README.md', 'docs/architecture.md', 'docs/agents.md', 'docs/behaviors.md', 'pet/README.md'];

function relativeTargets(text) {
  const targets = [];
  for (const m of text.matchAll(/\]\(([^)\s]+)\)|src="([^"]+)"/g)) {
    const url = m[1] || m[2];
    if (/^(https?:|mailto:|#)/.test(url)) continue;
    targets.push(url.split('#')[0]);
  }
  return targets.filter(Boolean);
}

test('every relative link and image in the README and docs points at a file that exists', () => {
  const missing = [];
  for (const file of DOC_FILES) {
    const dir = path.dirname(path.join(ROOT, file));
    for (const target of relativeTargets(fs.readFileSync(path.join(ROOT, file), 'utf8'))) {
      if (!fs.existsSync(path.resolve(dir, target))) missing.push(`${file} → ${target}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('the README shows the product with real PNG / SVG images', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const images = relativeTargets(readme).filter((t) => /\.(png|svg)$/i.test(t));
  assert.ok(images.length >= 5, 'the README should show the product');
  for (const rel of images) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    const head = buf.subarray(0, 8).toString('latin1');
    const isPng = head.startsWith('\x89PNG');
    const isSvg = buf.subarray(0, 200).toString('utf8').includes('<svg') || buf.subarray(0, 60).toString('utf8').includes('<?xml');
    assert.ok(isPng || isSvg, `${rel} should be a PNG or an SVG`);
  }
});

test('the public repo never tracks the proprietary pet files', () => {
  const ignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  for (const pattern of ['pet/*.js', 'pet/*.json', 'pet/*.html']) {
    assert.ok(ignore.split('\n').includes(pattern), `.gitignore should keep ${pattern} out of the repo`);
  }
});
