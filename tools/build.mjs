// Rebuild the single-file app using only checked-in sources and Node.js.
import { createHash } from 'node:crypto';
import { globSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Script } from 'node:vm';

const root = join(import.meta.dirname, '..');
const source = join(root, '_src');
const output = join(root, 'index.html');

function read(name) {
  const bytes = readFileSync(join(source, name));
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes) || text.includes('\r') || !text.endsWith('\n')) {
    throw new Error(name + ': expected UTF-8 with LF line endings and a final newline');
  }
  return text;
}

export function assemble({company=false}={}) {
  const { app, core, modules } = JSON.parse(read('manifest.json'));
  for (const version of [app, core]) {
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
      throw new Error('APP and CORE versions must have three numeric components');
    }
  }
  if (!Array.isArray(modules) || !modules.includes('web/app.js') || !modules.includes('dist/index.js')
      || new Set(modules).size !== modules.length
      || modules.some(id => typeof id !== 'string' || !/^(dist|web)\/[a-z0-9-]+\.js$/.test(id))) {
    throw new Error('Invalid, missing or duplicate module ID in manifest.json');
  }
  for (const name of globSync('**/*.js', { cwd: source })) {
    if (!modules.includes(name.replaceAll('\\', '/'))) throw new Error('Unlisted module: ' + name);
  }

  // Only shared pure modules. No trial UI, persistence or issued documents.
  const shared = ['worklog', 'period', 'adapter', 'invoice'].map(name => 'labs/billing/_source/' + name);
  // This module is only bundled in memory by the isolated company server.
  if (company) shared.push('company/client.js');
  const table = [...modules, ...shared].map(id => {
    const js = read(shared.includes(id) ? '../' + id + (id.endsWith('.js')?'':'.js') : id);
    if (/<\/script\b/i.test(js)) throw new Error('Inline script closing tag in ' + id);
    return JSON.stringify(id) + ':function(require,module,exports){\n' + js + '\n}';
  }).join(',\n');
  const css = read('web/app.css');
  if (/<\/style\b/i.test(css)) throw new Error('Inline style closing tag in web/app.css');

  const template = company ? read('template.html').replace('<html lang="ja">','<html lang="ja" data-company="test">') : read('template.html');
  const slots = { APP: app, CORE: core, CSS: css, MODULES: table };
  const tokens = /@@([A-Z_]+)@@/g;
  const keys = Array.from(template.matchAll(tokens), match => match[1]).sort();
  if (keys.join(',') !== 'APP,APP,CORE,CSS,MODULES') throw new Error('Unexpected template slots');
  // Substitute once. Dollar signs and marker-like strings in JS/CSS are literal.
  const html = template.replace(tokens, (_, key) => slots[key]);
  for (const [, js] of html.matchAll(/<script>([\s\S]*?)<\/script>/gi)) {
    new Script(js, { filename: 'index.html' }); // Compile only, do not run application code.
  }
  return { app, core, bytes: Buffer.from(html) };
}

function main(args) {
  if (args.length > 1 || (args.length && args[0] !== '--check')) {
    throw new Error('Usage: node tools/build.mjs [--check]');
  }
  const { app, core, bytes } = assemble();
  if (args[0] === '--check') {
    if (!readFileSync(output).equals(bytes)) {
      throw new Error('index.html differs from _src. Run node tools/build.mjs and review the diff.');
    }
  } else {
    const temp = mkdtempSync(join(root, '.build-'));
    try {
      writeFileSync(join(temp, 'index.html'), bytes);
      renameSync(join(temp, 'index.html'), output);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  const sha = createHash('sha256').update(bytes).digest('hex');
  console.log('APP ' + app + ' / CORE ' + core + ' | ' + bytes.length + ' bytes | SHA-256 ' + sha);
}

try {
  if (import.meta.main) main(process.argv.slice(2));
} catch (error) {
  console.error('Build failed:', error.message);
  process.exitCode = 1;
}
