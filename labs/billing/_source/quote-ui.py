"""Mobile views, TCS CSV import, no-storage fallback and print isolation. No network."""
from pathlib import Path
import os, sys, subprocess, json, re
from playwright.sync_api import sync_playwright, expect
import fitz
here = Path(__file__).resolve().parent
source = Path(os.getenv("LAB_HTML", str(here.parent / "index.html"))).read_bytes()
csv = subprocess.check_output(["node", "-e", "process.stdout.write(require('../../../_src/dist/output.js').quoteCSV(require('./sample-quote.json')))"],cwd=here)
engine = sys.argv[1] if len(sys.argv)>1 else "chromium"
url = "https://127.0.0.1:41491/TC-s-System/labs/billing/"
def shot(p,name):
    if folder:=os.getenv("LAB_SHOTS"):
        p.screenshot(path=str(Path(folder)/(engine+"-"+name+".png")))
def fits(p):
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
with sync_playwright() as pw:
    b = getattr(pw,engine).launch(executable_path=os.getenv(engine.upper()+"_PATH"))
    for width in [320,393,820]:
        p = b.new_page(viewport={"width":width,"height":844},has_touch=True,is_mobile=True,locale="ja-JP")
        p.set_default_timeout(7000)
        errors=[]
        p.on("pageerror",lambda e:errors.append(str(e)))
        def unexpected(d): errors.append(d.message);d.dismiss()
        p.on("dialog",unexpected)
        p.route("**/*",lambda r: r.fulfill(body=source, content_type="text/html; charset=utf-8")
                if r.request.url==url else (errors.append("unexpected URL"),r.abort()))
        p.add_init_script("""
          Object.defineProperty(window,'indexedDB',{get(){throw Error('IndexedDB must not be opened')}});
          localStorage.setItem('fortress-worklog-trial-v4','sentinel');
          for (const name of ['getItem','setItem','removeItem']) {
            const orig = Storage.prototype[name];
            Storage.prototype[name]=function(key,...args) {
              if(key!=='tcs-billing-lab-v1') throw Error('unexpected storage key');
              return orig.call(this,key,...args);
            };
          }
          window.print=()=>window.testPrint=1;
        """)
        p.goto(url)
        fits(p)
        if width==393: shot(p,"home")
        p.click('nav a[href="#quote"]')
        p.tap("#demo-quote")
        expect(p.locator("#proof")).to_contain_text("178,860")
        expect(p.locator("#match")).to_contain_text("一致")
        expect(p.locator("#proof tbody tr")).to_have_count(3)
        assert "16,260" in p.inner_text("#proof") and "換気フード" in p.inner_text("#proof")
        assert p.evaluate("localStorage.length===1 && localStorage['fortress-worklog-trial-v4']==='sentinel'")
        fits(p)
        if width==393:
            shot(p,"proof")
            p.tap("#proof-print")
            assert p.evaluate("window.testPrint===1")
            if engine=="chromium":
                pdf=fitz.open(stream=p.pdf(prefer_css_page_size=True),filetype="pdf")
                txt="".join(page.get_text() for page in pdf)
                assert len(pdf)==1 and all(w in txt for w in ["下書き","南面開口","換気フード","178,860","16,260","架空建設"]),txt
                assert not any(w in txt for w in ["原価","利益","試用発行を確定","日報から作る","税込見積額","案内","sourceId"])
            p.evaluate("window.dispatchEvent(new Event('afterprint'))")
        p.tap("#proof-back")
        expect(p.locator("#quote-result")).to_be_hidden()
        p.tap("#quote-form summary")
        p.set_input_files("#quote-file",{"name":"tc-quote.csv","mimeType":"text/csv","buffer":csv})
        expect(p.locator("#quote-text")).to_have_value(re.compile("北面目地"))
        p.fill("#quote-day","2026-12-20")
        p.fill("#quote-total","178,861")
        p.select_option("#quote-tax","floor")
        p.fill("#quote-to","架空の宛先 御中")
        p.tap("#check-quote")
        expect(p.locator("#quote-note")).to_contain_text("合いません")
        expect(p.locator("#proof")).to_be_empty()
        p.fill("#quote-total","178,860")
        p.tap("#check-quote")
        expect(p.locator("#proof")).to_contain_text("架空の宛先")
        fits(p)
        p.fill("#quote-text",csv.decode("utf-8-sig").replace("換気フード",'<img src=x onerror=alert(1)>'))
        expect(p.locator("#proof")).to_be_empty()
        p.tap("#check-quote")
        expect(p.locator("#proof")).to_contain_text("<img")
        assert not p.locator("#proof img").count()
        p.set_input_files("#quote-file",{"name":"bad.csv","mimeType":"text/csv","buffer":b"\xff"})
        expect(p.locator("#quote-note")).to_contain_text("UTF-8")
        expect(p.locator("#proof")).to_be_empty()
        assert p.evaluate("localStorage.length===1")
        p.tap("#start-blank")
        expect(p.locator('[data-key=issued]')).not_to_have_value("")
        if width==393:
            p.fill('#lines [data-key=qty]',"2")
            p.once("dialog",lambda d:d.dismiss())
            p.remove_listener("dialog",unexpected)
            p.click('nav a[href="#quote"]')
            p.tap("#start-blank")
            assert p.input_value('#lines [data-key=qty]')=="2"
            p.on("dialog",unexpected)
            p.click('nav a[href="#masters"]')
            p.tap("#example-company")
            expect(p.locator("#sealPreview")).to_be_visible()
            assert p.evaluate("localStorage.length===1")
            p.tap("#saveCompany")
            company=json.loads(p.evaluate("localStorage.getItem('tcs-billing-lab-v1')"))["company"]
            assert company["seal"].startswith("data:image/png;base64,") and company["name"]=="試験シーリング"
            assert p.evaluate("localStorage.length===2 && localStorage['fortress-worklog-trial-v4']==='sentinel'")
        assert not errors,errors
        p.close()
        print(engine,width,"OK draft, CSV file/paste, invalid data, no write, no network",flush=True)
    p=b.new_page(viewport={"width":390,"height":844},has_touch=True)
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.route("**/*",lambda r:r.fulfill(body=source,content_type="text/html; charset=utf-8") if r.request.url==url else r.abort())
    p.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw Error('unavailable')}})")
    p.goto(url)
    p.tap('nav a[href="#quote"]')
    p.tap("#demo-quote")
    expect(p.locator("#proof")).to_contain_text("178,860")
    expect(p.locator("#storage-note")).to_contain_text("利用できません")
    assert not errors,errors
    print(engine,b.version,"OK preview without storage")
    b.close()
