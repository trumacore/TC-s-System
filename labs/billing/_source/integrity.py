"""Exercise the shipped HTML on a synthetic origin. No network or user profile."""
import copy
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

KEY = "tcs-billing-lab-v1"
URL = "https://audit.invalid/labs/billing/"
HTML = Path(__file__).resolve().parent.parent / "index.html"


def raw(page):
    return page.evaluate("key => localStorage.getItem(key)", KEY)


def put(page, text):
    page.evaluate("([k,v]) => localStorage.setItem(k,v)", [KEY, text])


def check(browser):
    errors = []

    def open_page(context=None):
        if context is None:
            context = browser.new_context(viewport={"width": 390, "height": 844},
                                          is_mobile=True, has_touch=True, locale="ja-JP")
            context.route("**/*", lambda r: r.fulfill(path=HTML, content_type="text/html; charset=utf-8")
                          if r.request.url == URL else r.abort())
        page = context.new_page()
        page.set_default_timeout(8000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(URL)
        return page

    p = open_page()
    p.click('nav a[href="#masters"]')
    p.click("#example-company")
    p.click("#saveCompany")
    p.click('nav a[href="#cal"]')
    for k, v in dict(client="架空社", workDate="2026-12-11", unitRateYen="18000", siteLabel="試験棟").items():
        p.fill(f"#entry [name={k}]", v)
    p.click("#confirm")
    p.click('nav a[href="#closing"]')
    p.select_option("#billing-client", label="架空社")
    p.fill("#billing [name=start]", "2026-12-01")
    p.fill("#billing [name=end]", "2026-12-31")
    p.click("#billing button[type=submit]")
    p.click("#convert")
    for k, v in dict(number="CHECK-1", issued="2026-12-31", due="2027-01-31").items():
        p.fill(f"#headFields [data-key={k}]", v)
    p.select_option("#basis", "out")
    p.select_option("#rounding", "floor")
    p.select_option("#lines [data-key=category]", "normal")
    for field in ("date", "qty", "unit", "price"):
        assert not p.locator(f"#lines [data-key={field}]").is_editable()
    # Read-only widgets are not proof of integrity. Exercise the second check.
    def change(value):
        p.locator("#lines [data-key=price]").evaluate(
            "(el,v) => {el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}))}", value)
    before = raw(p)
    change("28000")
    p.check("#checked")
    p.click("#finalInv")
    expect(p.locator("#toast")).to_contain_text("単価の不一致")
    assert raw(p) == before and not p.inner_text("#sheet")
    change("18000")
    assert not p.locator("#lines [data-key=category] option[value=reduced]").count()
    # #33 drafts may contain independent rate/category values. Load a broken pair.
    p.click("#saveInv")
    altered = json.loads(raw(p))
    altered["draft"]["lines"][0]["category"] = "reduced"
    put(p, json.dumps(altered))
    p.reload()
    p.click("#loadDraft")
    before = raw(p)
    assert p.input_value("#lines [data-key=category]") == ""
    p.check("#checked")
    p.click("#finalInv")
    expect(p.locator("#toast")).to_contain_text("軽減の区分は8%")
    assert raw(p) == before
    print("PASS inconsistent 10 percent reduced label refused")
    p.select_option("#lines [data-key=category]", "normal")
    p.check("#checked")
    p.click("#finalInv")
    original = raw(p)
    data = json.loads(original)
    assert data["ledger"][0]["total"] == "19800"
    expect(p.locator("#sheet .total")).to_contain_text("19,800")
    print("PASS linked fields locked, forged unit price refused, original issued for 19,800")

    other = open_page(p.context)
    other.once("dialog", lambda d: d.accept())
    other.click('nav a[href="#inv"]')
    other.get_by_text("取消", exact=True).click()
    expect(p.locator("#printInv")).to_be_disabled()
    expect(p.locator("#sheet")).to_be_empty()
    p.get_by_text("原本を表示", exact=True).click()
    expect(p.locator("#toast")).to_contain_text("再読込")
    expect(p.locator("#sheet")).to_be_empty()
    assert json.loads(raw(p))["ledger"][0]["cancelled"] is True
    p.context.close()
    print("PASS cancellation in a second tab invalidates display and print")

    p = open_page()
    damaged = copy.deepcopy(data)
    damaged["ledger"][0]["total"] = "99999"
    broken = json.dumps(damaged, ensure_ascii=False)
    put(p, broken)
    p.reload()
    expect(p.locator("#storage-note")).to_contain_text("原本表示・発行を停止")
    expect(p.locator("#preserve")).to_be_visible()
    assert p.get_by_text("原本を表示", exact=True).count() == 0
    assert p.is_disabled("#printInv")
    p.click("#sample")
    assert raw(p) == broken
    with p.expect_download() as download:
        p.click("#preserve")
    assert download.value.path().read_bytes() == broken.encode("utf-8")
    assert raw(p) == broken
    assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
    p.context.close()
    print("PASS conflicting total isolated, overwrite blocked, exact recovery copy downloaded")

    p = open_page()
    p.click('nav a[href="#masters"]')
    p.locator("#masters summary").last.click()
    for label in ("amount", "subtotal", "tax-group", "cancelled", "missing-history", "source-rate"):
        changed = copy.deepcopy(data)
        invoice = changed["ledger"][0]
        if label == "amount":
            invoice["lines"][0]["amount"] = "1"
        if label == "subtotal":
            invoice["subtotal"] = "1"
        if label == "tax-group":
            invoice["groups"][0]["base"] = "1"
        if label == "cancelled":
            invoice["cancelled"] = "false"
        if label == "missing-history":
            changed["ledger"].clear()
        if label == "source-rate":
            changed["entries"][0]["unitRateYen"] = "28000"
        contents = json.dumps(dict(schema="tcs.billing.lab.v1", model=changed)).encode()
        p.evaluate("document.getElementById('toast').hidden=true")
        p.set_input_files("#restore", {"name": "synthetic.json", "mimeType": "application/json",
                                        "buffer": contents})
        expect(p.locator("#toast")).to_be_visible()
        assert raw(p) is None, label
    p.context.close()
    assert not errors, errors
    print("PASS 6 mismatched backups blocked without writing, no page errors")


if __name__ == "__main__":
    with sync_playwright() as pw:
        engine = sys.argv[1] if len(sys.argv) > 1 else "chromium"
        b = getattr(pw, engine).launch(executable_path=os.getenv(engine.upper()+"_PATH"))
        print(engine, b.version)
        try:
            check(b)
        finally:
            b.close()
