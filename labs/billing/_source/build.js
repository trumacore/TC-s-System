"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { readQuote } = require("../../../_src/dist/output.js");
const read = file => fs.readFileSync(path.join(__dirname,file),"utf8");
const safe = s => s.replace(/<\/script/gi, match => "<\\/" + match.slice(2));
const sample = readQuote(read("sample-quote.json"));
const ui = read("ui.js") + "\n" + read("quote-ui.js").replace("null /* @example */",()=>JSON.stringify(sample));
const scripts = ["invoice.js","adapter.js","records.js","quote.js","period.js","demo.js"].map(read).join("\n").replace("/* @ui */",()=>ui);
const html = read("demo.template.html")
  .replace("/* @style */",()=>read("style.css"))
  .replace("<!-- @invoice -->",()=>read("invoice.html"))
  .replace("<!-- @quote -->",()=>read("quote.html"))
  .replace("/* @engine */",()=>safe(read("worklog.js")))
  .replace("/* @demo */",()=>safe(scripts));
const file = path.join(__dirname,"..","index.html");
if (process.argv.includes("--check")) {
  if (fs.readFileSync(file,"utf8") !== html) throw Error("Regenerate labs/billing/index.html");
} else fs.writeFileSync(file,html);
