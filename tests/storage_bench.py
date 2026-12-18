"""Isolated IndexedDB measurements. No real origin, account, or storage profile."""
import csv
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright
from quantity_ui import HTML, URL

# Use the distribution loader without changing any of the shipped functions.
MODULES = HTML[HTML.index("const modules={"):HTML.rindex("load('web/app.js')")]
SETUP = """async ([n, width, versions]) => {
  const api=load('dist/index.js'), w=api.emptyWorkspace();
  w.generation=n*versions;
  for(let i=0;i<n;i++){
    const p=api.newProject('合成現場'+i,'p'+i), id=p.project.id;
    p.groups.push({id:'north',projectId:id,name:'北面'});
    for(let j=0;j<width;j++){
      const base={id:'c'+j,projectId:id,groupId:'north',itemId:'item'+j,itemName:'目地'+j};
      p.counters.push(j===1 ? {...base,mode:'quantity',unit:'個',widthMm:null,count:0} :
        {...base,mode:'linear',widthMm:5,depthMm:10,lengthMm:1500,count:1000});
    }
    const history=[];
    for(let j=0;j<versions;j++){
      p.project.revision=j;
      history.push({revision:j,reason:j?'edit':'create',restoredFrom:null,
        savedAt:'2026-01-01T00:00:00Z',data:structuredClone(p)});
    }
    w.projects.push({current:p,history});
  }
  const adapter=new api.IndexedDbAdapter();
  if(!await adapter.compareAndSwap(null,w))throw Error('not empty');
  await adapter.close();
  return new TextEncoder().encode(JSON.stringify(w)).length;
}"""
RUN = """async ([n,width,versions])=>{
  const api=load('dist/index.js'), adapter=new api.IndexedDbAdapter();
  const store=new api.FortressStore(adapter), w=await store.read();
  const p=structuredClone(w.projects[0].current);
  p.counters[0].count++;
  const t=()=>performance.now(), start=t();
  const saved=await store.save(p,w.generation), save=t()-start;
  const a=t(), json=await store.exportBackup(), backup=t()-a;
  const fresh=new api.IndexedDbAdapter('qa-empty');
  await fresh.read();
  const dest=new api.FortressStore(fresh);
  const b=t();
  await dest.importBackup(json,0,false);
  const restore=t()-b;
  const after=await dest.read();
  if(after.projects.length!==n||after.projects[0].current.counters[0].count!==1001||
    after.projects[0].history.length!==versions+1||
    JSON.stringify(after.projects)!==JSON.stringify(saved.projects))throw Error('round trip');
  const c=t();api.validateWorkspace(w);const validate=t()-c;
  const d=t();structuredClone(w);const clone=t()-d;
  await adapter.close();await fresh.close();
  return [save,backup,restore,validate,clone,new TextEncoder().encode(json).length,
          typeof navigator.storage?.estimate==='function'];
}"""


def run(page, source, args):
    return page.evaluate("async args=>{" + MODULES + "return (" + source + ")(args)}", args)


def measure(browser, writer):
    for args in [(1, 2, k) for k in (1, 201, 1001)] + [(10, 50, k) for k in (1, 11, 51)]:
        for i in range(1, 4):
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True,
                                      has_touch=True, locale="ja-JP")
            try:
                ctx.route("**/*", lambda r: r.fulfill(body=HTML, content_type="text/html; charset=utf-8")
                          if r.request.url == URL else r.abort())
                page = ctx.new_page()
                page.goto(URL)
                page.wait_for_selector('#status[data-state=saved]')
                size = run(page, SETUP, args)
                page.add_init_script("""new MutationObserver((_, observer)=>{
                  if(document.querySelector('#status[data-state=saved]')){
                    window.bootTime=performance.now();observer.disconnect();
                  }
                }).observe(document,{subtree:true,childList:true,attributes:true});""")
                page.reload()
                page.wait_for_function("window.bootTime>0")
                values = [page.evaluate("window.bootTime"), *run(page, RUN, args)]
                writer.writerow([*args, i, size, *[round(x, 2) for x in values[:-1]], values[-1]])
                print(args, i, "ok", flush=True)
            finally:
                ctx.close()


if __name__ == "__main__":
    with Path(sys.argv[1]).open("x", newline="") as output, sync_playwright() as pw:
        writer = csv.writer(output, lineterminator="\n")
        writer.writerow("projects counters revisions trial bytes boot_ms save_ms backup_ms restore_ms validate_ms clone_ms backup_bytes estimate".split())
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        measure(browser, writer)
        browser.close()
