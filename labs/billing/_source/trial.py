import sys,json,os,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image,ImageDraw
import fitz
with tempfile.TemporaryDirectory() as tmp,sync_playwright() as pw:
    engine=sys.argv[1] if len(sys.argv)>1 else "chromium"
    b=getattr(pw,engine).launch(executable_path=os.getenv(engine.upper()+"_PATH"))
    errors=[]
    url="https://127.0.0.1:41342/trial.html"
    def page():
        p=b.new_page(viewport={"width":390,"height":844},has_touch=True)
        p.set_default_timeout(6000)
        p.on("pageerror",lambda e:errors.append(str(e)))
        p.route("**/*",lambda r:r.abort())
        p.route(url,lambda r:r.fulfill(path=Path(__file__).resolve().parent.parent/"index.html",content_type="text/html; charset=utf-8"))
        return p
    p=page()
    key="tcs-billing-lab-v1"
    def raw():return p.evaluate("k=>localStorage.getItem(k)",key)
    def model():return json.loads(raw())
    p.goto(url)
    def click(id):p.click("#"+id)
    def fill(**kw):
        for k,v in kw.items():p.fill(f'#entry [name="{k}"]',v)
    def select(**kw):
        for k,v in kw.items():p.select_option(f'#entry [name="{k}"]',v)
    def fields(parent,**kw):
        for k,v in kw.items():p.fill(f'#{parent} [data-key="{k}"]',v)
    def period():
        p.click('nav a[href="#closing"]')
        p.select_option("#billing-client",label="架空社")
        p.fill("#billing [name=start]","2026-12-01");p.fill("#billing [name=end]","2026-12-31")
        p.click("#billing button[type=submit]")
    def trip(day):
        fill(client="架空社",workDate="2026-12-"+day,unitRateYen="18000",siteLabel="作業棟",memo="内部秘密")
    def check():
        assert not errors,errors
        assert p.evaluate("document.documentElement.scrollWidth<=390")
    check()
    trip("15");click("plan")
    for _ in range(120):
        cur=p.locator("[data-date]").first.get_attribute("data-date")[:7]
        if cur=="2026-12": break
        click("prev" if cur>"2026-12" else "next")
    p.evaluate("""()=>{
      const cal=document.getElementById("calendar");
      for(const [type,x] of [["touchstart",260],["touchend",40]]){
        const t={clientX:x,clientY:100},e=new Event(type,{bubbles:true,cancelable:true});
        e.touches=e.changedTouches=[t];cal.dispatchEvent(e);
      }
    }""")
    assert p.locator("[data-date]").first.get_attribute("data-date")=="2027-01-01"
    click("prev")
    click("multi")
    p.tap('[data-date="2026-12-16"]');p.tap('[data-date="2026-12-17"]')
    fill(client="架空社",unitRateYen="18000",siteLabel="架空南棟");click("confirm")
    assert [e["workDate"] for e in model()["entries"][-2:]]==["2026-12-16","2026-12-17"]
    click("prev");click("next")
    p.tap('[data-date="2026-12-16"]')
    assert p.input_value('[name=siteLabel]')=="架空南棟"
    click("cancel")
    p.click('nav a[href="#masters"]')
    p.select_option("#masterChoice",label="架空社")
    fields("customer",rate="21000")
    click("saveCustomer")
    assert model()["entries"][-1]["unitRateYen"]=="18000"
    p.click('nav a[href="#cal"]')
    trip("19");select(fuel="yes",route="往復")
    fill(rule="休日ガソリンのみ",origin="架空事務所",km="120",kmPerL="12",yenPerL="170")
    click("confirm");assert "確認" in p.inner_text("#entry-note")
    p.check("[name=verified]");click("confirm")
    assert model()["entries"][-1]["travel"]["fuel"]=="yes"
    trip("20");select(toll="total");fill(rule="休日実費",tollYen="1940")
    p.check("[name=verified]");click("confirm")
    trip("20");fill(siteLabel="別現場");click("confirm");period()
    assert p.is_disabled("#convert") and "同じ日" in p.inner_text("#pending-list")
    p.locator("#pending-list").get_by_text("対象外にする",exact=True).last.click()
    assert "75,640" in p.inner_text("#subtotal"),p.inner_text("#billing-result")
    assert "予定" in p.inner_text("#outside")
    check();click("convert")
    assert p.locator("#lines fieldset").count()==6
    p.click('nav a[href="#masters"]')
    fields("company",name="試験工業",reg="T0000000000000",bank="架空銀行")
    click("saveCompany")
    def header(number):
        fields("headFields",number=number,issued="2026-12-31",due="2027-01-31",to="架空社 御中")
        p.select_option("#basis","out");p.select_option("#rounding","floor")
    def tax():
        for l in p.locator("#lines fieldset").all():
            l.locator('[data-key=category]').select_option("normal")
    p.click('nav a[href="#inv"]')
    header("SIM-1");tax();click("saveInv")
    p.reload();click("loadDraft");click("previewInv");check()
    click("finalInv")
    assert "確認" in p.inner_text("#toast") and not model().get("ledger")
    seal=Path(tmp)/"test.png"
    im=Image.new("RGB",(100,100),"white");draw=ImageDraw.Draw(im);draw.rectangle((1,1,98,98),outline="red",width=4);draw.text((12,36),"TEST",fill="red",font_size=24);im.save(seal)
    p.click('nav a[href="#masters"]')
    for buf in [b"not a png",b"x"*1000001]:
        p.set_input_files("#sealFile",{"name":"bad.png","mimeType":"image/png","buffer":buf})
        assert p.is_hidden("#sealPreview")
    p.set_input_files("#sealFile",seal);p.wait_for_selector("#sealPreview");click("saveCompany")
    p.click('nav a[href="#inv"]')
    p.check("#checked");click("finalInv")
    assert model().get("ledger"),p.inner_text("#toast")
    snapshot=model()["ledger"][0]
    assert snapshot["total"]=="83204" and "内部秘密" not in str(snapshot)
    p.click('nav a[href="#masters"]')
    fields("company",name="変更後");click("removeSeal");click("saveCompany")
    p.reload()
    p.click('nav a[href="#inv"]')
    p.get_by_text("原本を表示",exact=True).click()
    assert "試験工業" in p.inner_text("#sheet") and model()["ledger"][0]==snapshot
    assert p.locator("#sheet img").count()==1
    print("PASS calendar, batch, plans, weekend, duplicates, seal, frozen history",flush=True)
    period();assert p.is_disabled("#convert")
    p.click('nav a[href="#masters"]')
    p.locator("#masters summary").last.click()
    with p.expect_download() as ev:click("backup")
    backup=Path(tmp)/"data.json";ev.value.save_as(backup)
    before=raw();p.set_input_files("#restore",backup);assert raw()==before
    p=page();p.goto(url)
    p.click('nav a[href="#masters"]')
    p.locator("#masters summary").last.click()
    with p.expect_navigation():p.set_input_files("#restore",backup)
    assert model()["ledger"][0]=={**snapshot,"cancelled":False}
    p.click('nav a[href="#inv"]')
    p.get_by_text("原本を表示",exact=True).click()
    if engine=="chromium":
        pdf=fitz.open(stream=p.pdf(prefer_css_page_size=True),filetype="pdf")
        assert len(pdf)==1 and pdf[0].get_images() and "試験工業" in pdf[0].get_text()
    p.once("dialog",lambda dialog:dialog.accept());p.get_by_text("取消",exact=True).click()
    assert model()["ledger"][0]["cancelled"]
    period();assert not p.is_disabled("#convert")
    p.click('nav a[href="#inv"]')
    click("blank");header("SIM-2")
    fields("lines",date="2026-12-22",name="独立作業",price="1234");tax()
    p.locator("#lines button").filter(has_text="複製").click()
    p.locator("#lines fieldset").last.get_by_text("↑").click()
    p.locator("#lines fieldset").last.get_by_text("削除").click()
    p.once("dialog",lambda dialog:dialog.accept())
    click("saveInv")
    assert model()["draft"]["number"]=="SIM-2"
    for i in range(49):
        p.locator("#lines fieldset").last.get_by_text("複製").click()
        p.locator('#lines [data-key=name]').last.fill("架空工程%03d"%i)
    click("previewInv");check()
    if engine=="chromium":
        pdf=fitz.open(stream=p.pdf(prefer_css_page_size=True),filetype="pdf")
        txt="".join(x.get_text() for x in pdf)
        assert len(pdf)>1 and all(abs(x.rect.width-595)<2 and abs(x.rect.height-842)<2 for x in pdf)
        assert all(txt.count("架空工程%03d"%i)==1 for i in range(49))
        assert "消費税計" in txt and "内部秘密" not in txt
        for x in pdf:
            assert "取引内容" in x.get_text()
            assert all(w[1]>20 and w[3]<822 and w[0]>20 and w[2]<575 for w in x.get_text("words"))
        print("A4 pages",len(pdf),"rows per page",[x.get_text().count("架空工程")+x.get_text().count("独立作業") for x in pdf])
    print("PASS",engine,b.version,"restore, cancel, manual edit, preview, no page errors")

    # Worklog-only checks. Each page has its own synthetic storage.
    p=page();p.goto(url)
    trip("15");click("confirm")
    original=model()["entries"][0]
    p.click('nav a[href="#masters"]')
    p.select_option("#masterChoice",label="架空社")
    fields("customer",rate="21000");click("saveCustomer")

    def client(label):
        fill(client=label)
        p.locator('#entry [name=client]').blur()

    def value(name):
        return p.input_value('#entry [name="'+name+'"]')

    p.click('nav a[href="#cal"]')
    client("架空社")
    assert value("unitRateYen")=="21000"
    select(toll="one")
    fill(rule="片道",tollYen="1000")
    p.check("[name=verified]")
    client("架空B")
    assert value("unitRateYen")==value("tollYen")==value("rule")==""
    assert value("toll")=="none" and not p.is_checked("[name=verified]")
    click("confirm")
    assert model()["entries"]==[original]
    dialogs=[]
    def reject(d):
        dialogs.append(d.message)
        d.dismiss()
    p.on("dialog",reject)
    click("newDay")
    assert len(dialogs)==1 and value("client")=="架空B"
    p.remove_listener("dialog",reject)
    p.once("dialog",lambda d:d.accept())
    click("newDay")

    p.tap('[data-date="2026-12-15"]')
    fill(activity="訂正中")
    p.on("dialog",reject)
    p.tap('[data-date="2026-12-16"]')
    click("today");click("cancel");click("multi")
    p.locator("#entry-list button").first.click()
    assert len(dialogs)==6 and value("activity")=="訂正中"
    assert value("workDate")=="2026-12-15" and model()["entries"]==[original]
    p.click('nav a[href="#masters"]')
    fields("customer",label="改名先");click("saveCustomer")
    assert value("client")=="改名先" and value("unitRateYen")=="18000"
    p.click('nav a[href="#cal"]')
    click("confirm")
    assert len(model()["clients"])==1
    assert model()["entries"]==[{**original,"revision":2,"activity":"訂正中"}]
    p.reload()
    p.click('nav a[href="#closing"]')
    p.select_option("#billing-client",label="改名先")
    p.fill("#billing [name=start]","2026-12-01");p.fill("#billing [name=end]","2026-12-31")
    p.click("#billing button[type=submit]")
    assert "18,000" in p.inner_text("#subtotal")
    p.click('nav a[href="#cal"]')
    p.tap('[data-date="2026-12-15"]')
    client("架空B");click("confirm")
    assert value("unitRateYen")=="" and model()["entries"][0]["revision"]==2
    fill(unitRateYen="0");click("confirm")
    assert model()["entries"][0]["unitRateYen"]=="0"
    assert model()["entries"][0]["clientId"]!=original["clientId"]
    click("multi")
    for d in ("17","18"):
        p.tap('[data-date="2026-12-'+d+'"]')
    client("改名先");client("架空B");click("confirm")
    assert len(model()["entries"])==1 and value("unitRateYen")==""
    click("multi")
    assert len(dialogs)==7 and "2 日" in p.inner_text("#selected")
    fill(unitRateYen="19000");click("confirm")
    assert [e["unitRateYen"] for e in model()["entries"]]==["0","19000","19000"]
    assert len(dialogs)==7
    fill(unitRateYen="17500");client("架空C")
    assert value("unitRateYen")=="17500"
    client("改名先")
    assert value("unitRateYen")=="21000"
    click("add-expense")
    p.select_option('#expenses [data-field=billing]',"included")
    client("架空B")
    assert p.input_value('#expenses [data-field=billing]')==""
    check()
    print("PASS Worklog client switch, travel reset, rename, closing, discard and batch")
    b.close()
