import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');
const tracked = readFileSync(join(root, 'index.html'));

function checkout(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tcs-build-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path => join(dir, path);
  for (const path of ['_src', 'tools', 'labs/billing/_source/worklog.js', 'labs/billing/_source/period.js',
      'labs/billing/_source/adapter.js', 'labs/billing/_source/invoice.js']) cpSync(join(root, path), file(path), { recursive: true });
  const html = () => readFileSync(file('index.html'));
  const read = path => readFileSync(file('_src/' + path), 'utf8');
  const edit = (path, value) => writeFileSync(file('_src/' + path), value);
  function run(args = [], failure) {
    const result = spawnSync(process.execPath, [file('tools/build.mjs'), ...args], {
      cwd: tmpdir(), encoding: 'utf8',
    });
    assert.equal(result.status, failure ? 1 : 0, result.stderr);
    if (failure) assert.match(result.stderr, failure);
    return result.stdout;
  }
  return { file, html, read, edit, run };
}

test('clean build without an existing HTML or git history, repeatable from another cwd', t => {
  const { run, html } = checkout(t);
  const first = run();
  assert.deepEqual(html(), tracked);
  assert.equal(run(), first);
  assert.equal(run(['--check']), first);
  assert.deepEqual(html(), tracked);
});

test('check detects one changed byte and never repairs the file', t => {
  const { file, run, html } = checkout(t);
  const changed = Buffer.from(tracked);
  changed[0] ^= 1;
  writeFileSync(file('index.html'), changed);
  run(['--check'], /differs/);
  assert.deepEqual(html(), changed);
  run();
  assert.deepEqual(html(), tracked);
});

test('source changes reach the output exactly once, including literal replacement patterns', t => {
  const { edit, read, run, html } = checkout(t);
  run();
  const extra = '/* @@APP@@ $& $$ */\n';
  edit('web/app.js', read('web/app.js') + extra);
  edit('web/app.css', read('web/app.css') + extra);
  run(['--check'], /differs/);
  run();
  assert.equal(html().toString().split(extra).length, 3);
  run(['--check']);
});

test('versions propagate to the title and the legacy update footer', t => {
  const { edit, read, run, html } = checkout(t);
  const manifest = JSON.parse(read('manifest.json'));
  function versions(app) {
    edit('manifest.json', JSON.stringify({ ...manifest, app, core: '7.8.9' }) + '\n');
  }
  versions('9.10.11');
  run();
  assert.match(html().toString(), /APP 9\.10\.11<\/title>/);
  assert.match(html().toString(), /<footer><span>CORE 7\.8\.9 · APP 9\.10\.11<\/span><\/footer>/);
  versions('9.10.11-rc');
  run([], /versions/);
});

test('missing, extra, duplicate or invalid modules never overwrite the last good build', t => {
  const { file, edit, read, run, html } = checkout(t);
  run();
  const original = read('manifest.json');
  const manifest = JSON.parse(original);
  for (const id of ['web/app.js', '../bad.js', 'dist/missing.js']) {
    edit('manifest.json', JSON.stringify({ ...manifest, modules: [...manifest.modules, id] }) + '\n');
    run([], /module ID|ENOENT/);
  }
  edit('manifest.json', original);
  edit('dist/extra.js', 'void 0;\n');
  run([], /Unlisted module/);
  rmSync(file('_src/dist/extra.js'));
  rmSync(file('_src/dist/calc.js'));
  run([], /ENOENT/);
  assert.deepEqual(html(), tracked);
});

test('invalid template, line endings, inline tags and syntax fail before writing', t => {
  const { edit, read, run, html } = checkout(t);
  run();
  for (const [path, bad, error] of [
    ['template.html', read('template.html').replace('@@CSS@@', ''), /template slots/],
    ['web/app.css', 'body{}\r\n', /UTF-8/],
    ['web/app.css', '</STYLE>\n', /style closing tag/],
    ['web/app.js', '// </script>\n', /script closing tag/],
    ['web/app.js', 'const invalid = ;\n', /Unexpected token/],
  ]) {
    const original = read(path);
    edit(path, bad);
    run([], error);
    assert.deepEqual(html(), tracked);
    edit(path, original);
  }
});
