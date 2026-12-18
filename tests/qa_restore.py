"""Build a disposable, origin-bound QA directory. No server or deployment."""
import argparse
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
BACKUP = ROOT / "qa/f004/backup.json"


def restore_page(origin, backup):
    url = urlsplit(origin)
    if (url.scheme != "https" or not url.hostname or url.username or url.password
            or url.hostname.endswith(".github.io")
            or origin != f"https://{url.hostname}" + (f":{url.port}" if url.port else "")
            or not all(c in "abcdefghijklmnopqrstuvwxyz0123456789.-" for c in url.hostname)):
        raise ValueError("本番と異なる検証専用の HTTPS origin を指定してください")
    app = (ROOT / "index.html").read_text(encoding="utf-8")
    core = app[app.index("const modules={"):app.rindex("load('web/app.js')")]
    return """<!doctype html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>F-004 復元検証専用</title>
<h1>F-004 検証専用</h1>
<p>本番での使用禁止。新規の検証専用サイトでのみ、指定の架空3現場を復元できます。</p>
<input type="file" accept=".json,application/json">
<button disabled>空の検証環境に復元</button>
<p role="status"></p><a href="./" hidden>検証アプリを開く</a>
<script>
(()=>{""" + core + """
const api=load('dist/index.js'), status=document.querySelector('[role=status]');
const file=document.querySelector('input'), button=document.querySelector('button');
const allowed=location.origin==='""" + origin + """';
if(!allowed)status.textContent='検証用サイトが違います。';
file.onchange=()=>{button.disabled=!allowed||!file.files.length;};
button.onclick=async()=>{
 button.disabled=true;
 try{
  if(!allowed)throw Error('検証用サイトが違います。');
  const bytes=await file.files[0].arrayBuffer();
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if(Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('')!=='""" + sha256(backup).hexdigest() + """')
   throw Error('指定の検証ファイルと一致しません。');
  const store=new api.FortressStore(new api.IndexedDbAdapter());
  const result=await store.importBackup(new TextDecoder().decode(bytes),0,false);
  status.textContent=result.workspace.projects.length+'現場を復元しました。';
  document.querySelector('a').hidden=false;
 }catch(e){status.textContent='復元停止（既存データの上書き不可） '+e.message;}
};
})();</script></html>"""


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin")
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    page = restore_page(args.origin, BACKUP.read_bytes())
    args.directory.mkdir(exist_ok=False)
    (args.directory / "index.html").write_bytes((ROOT / "index.html").read_bytes())
    (args.directory / "restore.html").write_text(page, encoding="utf-8")
