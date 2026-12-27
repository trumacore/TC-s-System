"use strict";
// Include all standalone trial tests in the regular CI without copying the engines.
const {execFileSync} = require("node:child_process");
const path = require("node:path");
const test = require("node:test");
const dir = path.join(__dirname,"../labs/billing/_source");
test("billing trial matches build sources", () => {
  execFileSync(process.execPath, [path.join(dir,"build.js"), "--check"]);
});
for (const file of require("node:fs").readdirSync(dir).sort()) {
  if (file.endsWith(".test.js")) require(path.join(dir,file));
}
