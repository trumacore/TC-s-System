"""F-001 の再現条件を、配布用 HTML と独立した IndexedDB で検証する。"""
import os
import unittest
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

HTML = (Path(__file__).resolve().parents[1] / "index.html").read_text(encoding="utf-8")
URL = "https://audit.invalid/"


def workspace(**geometry):
    counter = dict(id="a", projectId="p", groupId="north", itemId="joint",
                   itemName="目地", widthMm=5, depthMm=10, **geometry)
    material = dict(id="ms1", name="MS1", color="黒", capacityMl=333,
                    purchasePrice=900, packageUnit="本", lossPercent=0,
                    priceBasis="exclusive", taxCategory="standard10")
    data = dict(project=dict(id="p", name="試験現場", revision=0, schemaVersion=1),
                groups=[dict(id="north", projectId="p", name="北面")],
                counters=[counter],
                calc=dict(mode="linked", overrides=[], manualLines=[], costs=[],
                          defaults=dict(depthMm=10, material=material, primer=None)))
    history = [dict(revision=0, savedAt="2026-01-01T00:00:00Z",
                    reason="create", restoredFrom=None, data=data)]
    return dict(schemaVersion=1, generation=1, masters=[],
                projects=[dict(current=data, history=history)])


class BrowserCase(unittest.TestCase):
    browser_name = "chromium"
    initial_html = HTML

    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        engine = getattr(pw, cls.browser_name)
        cls.browser = engine.launch(executable_path=os.getenv(cls.browser_name.upper() + "_PATH"))
        print(f"{engine.name} {cls.browser.version}", flush=True)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        ctx = self.browser.new_context(viewport={"width": 390, "height": 844},
                                       is_mobile=True, has_touch=True, locale="ja-JP")
        self.addCleanup(ctx.close)
        ctx.route("**/*", lambda r: r.fulfill(body=self.initial_html, content_type="text/html; charset=utf-8")
                  if r.request.url == URL else r.abort())
        self.page = ctx.new_page()
        self.page.set_default_timeout(5000)
        self.errors = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.dialogs = []
        self.accept = True
        self.page.on("dialog", self.confirm)
        self.page.goto(URL)
        self.ready()

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def confirm(self, dialog):
        self.dialogs.append(dialog.message)
        dialog.accept() if self.accept else dialog.dismiss()

    def ready(self):
        self.page.wait_for_selector('#status[data-state="saved"]')

    def state(self, seed=None):
        return self.page.evaluate("""async seed => {
          const db = await new Promise((resolve, reject) => {
            const req = indexedDB.open('fortress-core');
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          try {
            return await new Promise((resolve, reject) => {
              const tx = db.transaction('workspace', seed ? 'readwrite' : 'readonly');
              const store = tx.objectStore('workspace');
              if (seed) store.put(seed, 'state');
              const read = store.get('state');
              tx.oncomplete = () => resolve(read.result);
              tx.onabort = () => reject(tx.error);
            });
          } finally { db.close(); }
        }""", seed)

    def start(self, **geometry):
        seed = workspace(**geometry)
        self.state(seed)
        self.page.reload()
        self.ready()
        self.click('#nav [data-view=takeoff]')
        return seed

    def click(self, selector):
        self.page.locator(selector).first.click()
        self.ready()

    def field(self, name):
        return self.page.locator(f'[name="{name}"]')

    def submit(self):
        self.click('#main form button[type=submit]')

    def direct(self, editor="edit"):
        self.click(f'[data-tk={editor}]')
        self.field("mode").select_option("direct")
        return self.field("lengthM")

    def saved(self):
        return self.state()["projects"][0]["current"]["counters"][0]


class QuantityUI(BrowserCase):
    def test_pool_boundary(self):
        self.start(mode="linear", lengthMm=639, count=1)
        self.click('[data-tk=new]')
        self.field("groupId").select_option("north")
        self.field("mode").select_option("direct")
        for name, value in dict(itemName="目地", widthMm="5", depthMm="10", lengthM="2.007").items():
            self.field(name).fill(value)
        self.submit()
        card = self.page.locator("[data-tk-card]").last
        for count in ("2", "3"):
            card.locator("[data-tk=plus]").click()
            expect(card.locator("[data-tk-count]")).to_have_text(count)
        self.click('#nav [data-view=calc]')
        pool = self.page.locator(".ca-pool").first.inner_text()
        self.assertIn("1 本", pool)
        self.assertIn("¥900", pool)
        self.assertEqual(self.page.locator(".ca-pool").first.locator(".tk-head").last
                         .locator("strong").inner_text(), "¥900")
        self.click('#nav [data-view=output]')
        with self.page.expect_download() as download:
            self.click('[data-out=quantity]')
        csv = download.value.path().read_text(encoding="utf-8-sig")
        self.assertIn(',6.66,"m"', csv)

    def test_direct_quote(self):
        self.start(mode="linear", lengthMm=1000, count=1)
        self.direct("geometry").fill("1.015")
        self.submit()
        self.click('[data-tk=edit]')
        self.field("count").fill("12")
        self.submit()
        self.click('#nav [data-view=calc]')
        self.click('[data-ca=sales-edit]')
        self.field("ca-sale-0").fill("650")
        self.submit()
        self.click('#nav [data-view=output]')
        self.assertTrue(self.page.is_disabled("[data-out=html]"))
        self.field("out-tax").select_option("standard10")
        self.assertIn("¥7,917", self.page.locator("#out-preview").inner_text())
        self.assertEqual(self.saved()["lengthMm"], 1015)

    def check_total(self, editor, expected_mm, **geometry):
        self.start(**geometry)
        total = self.direct(editor).input_value()
        self.submit()
        saved = self.saved()
        self.assertEqual((total, saved.get("lengthMm"), saved["count"]),
                         (str(expected_mm // 1000), expected_mm, 1))
        self.assertEqual(saved["groupId"], "north")
        self.assertEqual(len(self.dialogs), 1)

    def test_linear_full(self):
        self.check_total("edit", 160000, mode="linear", lengthMm=80000, count=2)

    def test_linear_quick(self):
        self.check_total("geometry", 160000, mode="linear", lengthMm=80000, count=2)

    def test_perimeter_full(self):
        self.check_total("edit", 18000, mode="perimeter", heightMm=2000, breadthMm=1000, count=3)

    def test_perimeter_quick(self):
        self.check_total("geometry", 18000, mode="perimeter", heightMm=2000, breadthMm=1000, count=3)

    def test_full_uses_unsaved_inputs(self):
        self.start(mode="linear", lengthMm=80000, count=2)
        self.click('[data-tk=edit]')
        self.field("count").fill("3")
        self.field("lengthMm").fill("1250.5")
        self.field("mode").select_option("direct")
        self.assertEqual(self.field("lengthM").input_value(), "3.7515")
        self.field("lengthM").fill("4.125")
        self.submit()
        self.assertEqual(self.saved()["lengthMm"], 4125)

    def test_quick_uses_unsaved_inputs(self):
        self.start(mode="perimeter", heightMm=2000, breadthMm=1000, count=3)
        self.click('[data-tk=geometry]')
        self.field("heightMm").fill("2500")
        self.field("mode").select_option("direct")
        self.assertEqual(self.field("lengthM").input_value(), "21")

    def test_cancel_full(self):
        original = self.start(mode="linear", lengthMm=80000, count=2)
        self.accept = False
        self.direct().fill("100")
        self.submit()
        self.assertEqual(self.state(), original)
        self.assertEqual(self.field("lengthM").input_value(), "100")

    def test_cancel_quick(self):
        original = self.start(mode="linear", lengthMm=80000, count=2)
        self.accept = False
        self.direct("geometry")
        self.submit()
        self.assertEqual(self.state(), original)

    def test_no_length_from_pieces(self):
        self.start(mode="quantity", unit="個", count=20)
        self.assertEqual(self.direct().input_value(), "")

    def test_zero_count_is_not_one_length(self):
        self.start(mode="linear", lengthMm=80000, count=0)
        self.assertEqual(self.direct().input_value(), "")

    def test_invalid_dimension_does_not_reuse_old_total(self):
        self.start(mode="linear", lengthMm=80000, count=2)
        self.click('[data-tk=geometry]')
        self.field("lengthMm").fill("")
        self.field("mode").select_option("direct")
        self.assertEqual(self.field("lengthM").input_value(), "")

    def test_switch_back_keeps_original_geometry(self):
        self.start(mode="linear", lengthMm=80000, count=2)
        self.direct()
        self.field("mode").select_option("linear")
        self.assertEqual(self.field("count").input_value(), "2")
        self.assertEqual(self.field("lengthMm").input_value(), "80000")

    def test_submillimeter_is_not_rounded_to_integer(self):
        self.start(mode="linear", lengthMm=1000, count=1)
        self.direct().fill("0.0012345")
        self.submit()
        self.assertEqual(self.saved()["lengthMm"], 1.2345)

    def test_legacy_no_implicit_correction(self):
        original = self.start(mode="linear", lengthMm=2007.0000000000002, count=3)
        self.assertEqual(self.state(), original)
        self.click('[data-tk=name]')
        self.field("itemName").fill("既存目地")
        self.submit()
        record = self.state()["projects"][0]
        self.assertEqual(record["history"][0], original["projects"][0]["history"][0])
        self.assertEqual(self.saved()["lengthMm"], 2007.0000000000002)


if __name__ == "__main__":
    unittest.main(verbosity=2)
