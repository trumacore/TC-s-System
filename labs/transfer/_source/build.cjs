'use strict';
// Assemble only the CommonJS dependencies of the rehearsal. No app bootstrap or test globals.
const fs = require('node:fs');
const path = require('node:path');
const {Script} = require('node:vm');
const root = path.resolve(__dirname, '../../..');
const modules = new Map();
function bundle(file) {
  const id = path.relative(root,file).split(path.sep).join('/');
  if (modules.has(id)) return id;
  if (!/^(_src\/dist|integration|labs\/(billing|transfer)\/_source)\/[a-z-]+\.c?js$/.test(id))
    throw Error('Unexpected source ' + id);
  const text = fs.readFileSync(file,'utf8');
  if (/<\/script\b/i.test(text)) throw Error('Script end tag in ' + id);
  modules.set(id, null);
  const links = {};
  for (const [,key] of text.matchAll(/\brequire\(['"]([^'"]+)['"]\)/g)) {
    if (!key.startsWith('.')) throw Error('Expected a local module');
    links[key] = bundle(require.resolve(path.resolve(path.dirname(file),key)));
  }
  modules.set(id, JSON.stringify(id)+':['+JSON.stringify(links)+',function(require,module,exports){\n'+text+'\n}]');
  return id;
}
const main = bundle(path.join(__dirname,'app.cjs'));
const code = `(() => {
'use strict';
const modules = {${[...modules.values()].join(',\n')}};
const cache = new Map();
function load(id) {
  if (cache.has(id)) return cache.get(id).exports;
  const [links,fn] = modules[id], m = {exports:{}};
  cache.set(id,m);
  fn(key => load(links[key]),m,m.exports);
  return m.exports;
}
load(${JSON.stringify(main)});
})();`;
new Script(code);
const template = fs.readFileSync(path.join(__dirname,'page.html'),'utf8');
const html = template.replace('/* @bundle */',() => code);
const out = path.resolve(__dirname,'../index.html');
if (process.argv.includes('--check')) {
  if (fs.readFileSync(out, 'utf8') !== html) throw Error('Rebuild the transfer sample');
} else fs.writeFileSync(out, html);
