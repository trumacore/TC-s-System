"""Optional cross-engine recovery rehearsal. Needs both Playwright browsers."""
import argparse
import json
import os
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from phase2_browser import SCRIPT, URL, offline
from phase2c_browser import ready
from run_ci import ROOT, stage_backup

APP = "https://transfer.invalid/"
TRIAL = APP + "labs/billing/"


def open_app(browser, url, errors):
    context = browser.new_context(viewport={"width": 390, "height": 844},
                                  is_mobile=True, has_touch=True, locale="ja-JP")
    paths = {APP: ROOT / "index.html", TRIAL: ROOT / "labs/billing/index.html"}
    context.route("**/*", lambda r: r.fulfill(path=paths[r.request.url], content_type="text/html; charset=utf-8")
                  if r.request.url in paths else r.abort())
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    return page


def download(page, button, path):
    with page.expect_download() as info:
        page.click(button)
    info.value.save_as(path)
    return path.read_text(encoding="utf-8")


def roundtrip(page, source, target):
    page.wait_for_selector('#status[data-state="saved"]')
    page.click("#settings")
    page.set_input_files("#restore-file", source)
    page.wait_for_selector("#restore-preview")
    page.once("dialog", lambda dialog: dialog.accept())
    page.click("[data-action=import]")
    page.wait_for_selector("#restore-preview", state="detached")
    page.wait_for_selector('#status[data-state="saved"]')
    page.click("#settings")
    return download(page, "[data-action=backup]", target)


def period(page):
    page.click('nav a[href="#closing"]')
    page.select_option("#billing-client", label="架空社")
    page.fill("#billing [name=start]", "2026-12-01")
    page.fill("#billing [name=end]", "2026-12-31")
    page.click("#billing button[type=submit]")


def issue(page, target):
    page.click('nav a[href="#masters"]')
    page.click("#example-company")
    page.click("#saveCompany")
    page.click('nav a[href="#cal"]')
    for key, value in dict(client="架空社", workDate="2026-12-11", unitRateYen="18000", siteLabel="試験棟").items():
        page.fill(f"#entry [name={key}]", value)
    page.click("#confirm")
    period(page)
    page.click("#convert")
    for key, value in dict(number="TEST-1", issued="2026-12-31", due="2027-01-31").items():
        page.fill(f"#headFields [data-key={key}]", value)
    page.select_option("#basis", "out")
    page.select_option("#rounding", "floor")
    page.select_option("#lines [data-key=category]", "normal")
    page.check("#checked")
    page.click("#finalInv")
    expect(page.locator("#sheet .total")).to_contain_text("19,800")
    page.click('nav a[href="#masters"]')
    page.locator("#masters summary").last.click()
    return download(page, "#backup", target)


def verify(page, source):
    page.click('nav a[href="#masters"]')
    page.locator("#masters summary").last.click()
    with page.expect_navigation():
        page.set_input_files("#restore", source)
    page.click('nav a[href="#inv"]')
    page.get_by_text("原本を表示", exact=True).click()
    expect(page.locator("#sheet .total")).to_contain_text("19,800")
    page.eval_on_selector("#sheet img", "img => img.decode()")
    expected = json.loads(source.read_bytes())["model"]
    # Existing trial restoration makes the default cancellation flag explicit.
    expected["ledger"][0].setdefault("cancelled", False)
    actual = page.evaluate('JSON.parse(localStorage.getItem("tcs-billing-lab-v1"))')
    if actual != expected or actual["ledger"][0]["tax"] != "1800":
        raise AssertionError("Restored invoice or source differs")
    period(page)
    expect(page.locator("#convert")).to_be_disabled()


def open_lab(browser, errors):
    context = browser.new_context(viewport={"width": 390, "height": 844}, locale="ja-JP")
    offline(context)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(URL)
    page.evaluate(SCRIPT)
    ready(page)
    if page.evaluate("lab.read()") is not None:
        raise AssertionError("Expected an empty recovery profile")
    return page


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reverse", action="store_true", help="Export from WebKit and restore to Chromium")
    sender, receiver = ("webkit", "chromium") if parser.parse_args().reverse else ("chromium", "webkit")
    errors = []
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        root = Path(tmp)
        stage_backup(root)  # only the pinned F-004 synthetic fixture
        src = getattr(pw, sender).launch(executable_path=os.getenv(sender.upper() + "_PATH"))
        core = roundtrip(open_app(src, APP, errors), root / "backup.json", root / "source.json")
        billing = issue(open_app(src, TRIAL, errors), root / "trial.json")
        files = {"core": core, "billing": billing}
        # Old formats require explicit review once on the source device.
        lab = open_lab(src, errors)
        lab.set_input_files("#files", [root / "trial.json", root / "source.json"])
        expect(lab.locator("#apply")).to_be_disabled()
        lab.check("#pair")
        lab.click("#apply")
        expect(lab.locator("#status")).to_have_text("復元しました。")
        lab.click("#make")
        portable = root / "single-backup.json"
        export = json.loads(download(lab, "#save", portable))
        src.close()
        if any(export[k] != v for k, v in files.items()):
            raise AssertionError("Source records changed during export")

        # Supply just the actual browser download in a new engine and profile.
        dst = getattr(pw, receiver).launch(executable_path=os.getenv(receiver.upper() + "_PATH"))
        lab = open_lab(dst, errors)
        lab.set_input_files("#files", portable)
        expect(lab.locator("#review")).to_be_visible()
        expect(lab.locator("#pair")).to_be_hidden()
        expect(lab.locator("#replace")).to_be_hidden()
        lab.click("#apply")
        expect(lab.locator("#status")).to_have_text("復元しました。")
        restored = lab.evaluate("async () => (await lab.read()).files")
        lab.click("#make")
        again = json.loads(download(lab, "#save", root / "second.json"))
        if again["epoch"] == export["epoch"] or any(again[k] != v for k, v in files.items()):
            raise AssertionError("Unexpected identity or contents on re-export")
        lab.context.close()
        if restored != files:
            raise AssertionError("Backup pair changed in transit")
        for name, text in restored.items():
            (root / (name + ".json")).write_text(text, encoding="utf-8")
        result = roundtrip(open_app(dst, APP, errors), root / "core.json", root / "again.json")
        if json.loads(result) != json.loads(core):
            raise AssertionError("Restored project data differs")
        projects = json.loads(result)["workspace"]["projects"]
        if [len(p["history"]) for p in projects] != [23, 78, 11]:
            raise AssertionError("Expected 112 revisions")
        verify(open_app(dst, TRIAL, errors), root / "billing.json")
        dst.close()
        if errors:
            raise AssertionError(errors)
        print(f"PASS {sender} → one JSON → {receiver}, 112 revisions, 19,800 yen invoice, seal and billed source")


if __name__ == "__main__":
    main()
