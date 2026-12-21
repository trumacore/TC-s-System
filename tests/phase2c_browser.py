"""Phase 2C. Real file selection and downloads, synthetic data only."""
import json
import os
from pathlib import Path

from playwright.sync_api import expect

from phase2_browser import LabCase


def upload(name, text):
    return dict(name=name, mimeType="application/json", buffer=text.encode("utf-8"))


def ready(page):
    page.evaluate("mountBackup()")
    page.locator("#files").wait_for()


def download(page):
    page.click("#make")
    with page.expect_download() as d:
        page.click("#save")
    return d.value.path().read_text(encoding="utf-8")


class Unified(LabCase):
    def setUp(self):
        super().setUp()
        ready(self.page)

    def pair(self, files):
        self.page.set_input_files("#files", [upload("日報.json", files["billing"]),
                                              upload("現場.json", files["core"])])
        expect(self.page.locator("#review")).to_be_visible()

    def choose(self, json_text):
        self.page.set_input_files("#files", upload("TCS.json", json_text))
        expect(self.page.locator("#review")).to_be_visible()

    def test_legacy_review_and_single_download(self):
        p = self.page
        self.pair(self.files)
        expect(p.locator("#origin")).to_contain_text("現場　現場.json")
        expect(p.locator("#replace")).to_be_hidden()
        expect(p.locator("#links")).to_contain_text("参照先なし1件")
        expect(p.locator("#apply")).to_be_disabled()
        self.assertIsNone(p.evaluate("lab.read()"))
        p.check("#pair")
        p.click("#apply")
        expect(p.locator("#status")).to_have_text("復元しました。")
        before = p.evaluate("lab.read()")
        data = json.loads(download(p))
        self.assertEqual(data["core"], self.files["core"])
        self.assertEqual(data["billing"], self.files["billing"])
        self.assertEqual(data["epoch"], before["token"]["epoch"])
        self.assertEqual(p.evaluate("lab.read()"), before)
        self.assertEqual(p.evaluate("legacy(false)"), self.files)
        self.assertNotIn("保存しました", p.inner_text("#export-note"))

    def test_old_pair_confirmation_required_even_via_api(self):
        p = self.page
        result = p.evaluate("""async files => {
          const pair = Object.values(files).map(json => new File([json],'legacy.json'));
          const plan = await lab.previewFiles(pair);
          return outcome(() => plan.commit({pairConfirmed:'yes'}));
        }""", self.files)
        self.assertIn("組み合わせ", result)
        self.assertIsNone(p.evaluate("lab.read()"))

    def test_cancel_then_unified_restore_and_archive(self):
        first = self.load()
        p = self.page
        text = download(p)
        p.evaluate("v => lab.reviseRate(v.token,'free',1,'0')", first)
        later = p.evaluate("lab.read()")
        self.choose(text)
        expect(p.locator("#pair")).to_be_hidden()
        expect(p.locator("#apply")).to_be_disabled()
        p.click("#cancel")
        self.assertEqual(p.evaluate("lab.read()"), later)
        self.choose(text)
        p.check("#replace")
        p.click("#apply")
        expect(p.locator("#status")).to_contain_text("控え")
        after = self.tab().evaluate("lab.read()")
        self.assertEqual(after["files"], first["files"])
        self.assertNotEqual(after["token"]["epoch"], first["token"]["epoch"])
        self.assertEqual(p.evaluate("id => lab.archived(id)", later["token"]["epoch"]), later)
        p.click("#copy")
        with p.expect_download() as d:
            p.click("#old-save")
        self.assertTrue(d.value.suggested_filename.startswith("TCS-before-restore-"))
        raw = d.value.path().read_text(encoding="utf-8")
        archive = json.loads(raw)
        self.assertEqual(archive["source"], "archive")
        self.assertEqual(archive["billing"], later["files"]["billing"])
        self.choose(raw)
        expect(p.locator("#origin")).to_contain_text("復元前の控え")
        p.check("#replace")
        p.click("#apply")
        expect(p.locator("#status")).to_contain_text("復元しました")
        self.assertEqual(p.evaluate("lab.read()")["files"], later["files"])

    def test_stale_preview_rejected_after_other_tab_saves(self):
        before = self.load()
        p = self.page
        self.choose(download(p))
        other = self.tab()
        other.evaluate("v => edit(v,'新しい現場名')", before)
        expected = other.evaluate("lab.read()")
        p.check("#replace")
        p.click("#apply")
        expect(p.locator("#status")).to_contain_text("別の画面")
        expect(p.locator("#review")).to_be_hidden()
        self.assertEqual(p.evaluate("lab.read()"), expected)
        self.assertEqual(p.evaluate("lab.archiveIds()"), [])

    def test_bad_file_clears_prior_preview(self):
        before = self.load()
        p = self.page
        text = download(p)
        self.choose(text)
        p.check("#replace")
        broken = json.loads(text)
        broken["billing"] = broken["billing"].replace("18000", "19000")
        p.set_input_files("#files", upload("broken.json", json.dumps(broken)))
        expect(p.locator("#status")).to_have_class("warning")
        expect(p.locator("#review")).to_be_hidden()
        expect(p.locator("#apply")).to_be_disabled()
        self.assertEqual(p.evaluate("lab.read()"), before)
        self.assertEqual(p.evaluate("lab.archiveIds()"), [])

    def test_equal_counts_still_warn_on_invoice_diff(self):
        before = self.load()
        model = json.loads(self.files["billing"])
        model["model"]["ledger"][0]["to"] = "別の架空宛先"
        self.pair({**self.files, "billing": json.dumps(model)})
        p = self.page
        expect(p.locator("#links")).to_contain_text("内容が変わる請求原本 1件（TEST-1）")
        p.check("#pair")
        expect(p.locator("#apply")).to_be_disabled()
        p.click("#cancel")
        self.assertEqual(p.evaluate("lab.read()"), before)

    def test_read_once_even_if_worklog_changes_during_export(self):
        first = self.load()
        p = self.page
        p.evaluate("""() => {
          const digest = crypto.subtle.digest.bind(crypto.subtle);
          crypto.subtle.digest = (...args) => new Promise(resolve => {
            window.resume = () => resolve(digest(...args));
          });
          window.capturing = lab.backup();
        }""")
        p.wait_for_function("() => !!window.resume")
        other = self.tab()
        other.evaluate("v => lab.reviseRate(v.token,'free',1,'22000')", first)
        other.evaluate("v => edit(v,'新名称')", first)
        data = json.loads(p.evaluate("async () => {resume();return (await capturing).json}"))
        self.assertEqual(data["billing"], first["files"]["billing"])
        self.assertEqual(data["core"], first["files"]["core"])
        self.assertEqual(data["billingVersion"], first["token"]["billing"])
        self.assertEqual(data["coreGeneration"], first["token"]["core"])
        latest = other.evaluate("lab.read()")
        self.assertNotEqual(data["billing"], latest["files"]["billing"])
        self.assertNotEqual(data["core"], latest["files"]["core"])

    def test_f004_three_sites_no_horizontal_scroll(self):
        self.files["core"] = Path(os.environ["F004_BACKUP"]).read_text(encoding="utf-8")
        p = self.page
        self.pair(self.files)
        expect(p.locator("tbody")).to_contain_text("112")
        for width in (320,390,820):
            p.set_viewport_size({"width":width,"height":844})
            self.assertTrue(p.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        p.check("#pair")
        p.click("#apply")
        expect(p.locator("#status")).to_have_text("復元しました。")
        self.assertEqual(json.loads(download(p))["core"], self.files["core"])

    def test_invalid_empty_state_no_download(self):
        self.page.click("#make")
        expect(self.page.locator("#status")).to_have_class("warning")
        expect(self.page.locator("#save")).to_be_hidden()
        self.assertIsNone(self.page.evaluate("lab.read()"))
