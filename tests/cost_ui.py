"""F-004. Legacy records and active-mode displays in isolated browser contexts."""
import unittest

from quantity_ui import BrowserCase
from quote_ui import fixture


class CostUI(BrowserCase):
    def load(self, seed):
        self.state(seed)
        self.page.reload()
        self.ready()

    def nav(self, view):
        self.click(f"#nav [data-view={view}]")

    def test_manual_length_edit_reload_and_switch(self):
        seed = fixture("manual")
        p = seed["projects"][0]["current"]
        p["calc"]["manualLines"][0]["quantity"] = 40
        self.load(seed)
        self.assertEqual(self.page.inner_text("#length"), "40 m")
        self.assertIn("単独計算", self.page.inner_text("main"))
        self.nav("calc")
        self.click(".ca-line summary")
        self.click("[data-ca=manual-edit]")
        self.field("ca-quantity").fill("42")
        self.submit()
        self.assertIn("42 m", self.page.inner_text("#ca-summary"))
        self.page.reload()
        self.ready()
        self.assertEqual(self.page.inner_text("#length"), "42 m")
        self.nav("calc")
        self.click("[data-mode=linked]")
        self.assertIn("80 m", self.page.inner_text("#ca-summary"))
        self.nav("home")
        self.assertEqual(self.page.inner_text("#length"), "80 m")
        self.assertIn("数量連携", self.page.inner_text("main"))
        self.nav("calc")
        self.click("[data-mode=manual]")
        self.assertIn("42 m", self.page.inner_text("#ca-summary"))
        self.assertEqual(self.state()["projects"][0]["current"]["counters"], p["counters"])

    def test_pieces_only(self):
        seed = fixture("manual")
        p = seed["projects"][0]["current"]
        p["calc"]["manualLines"].pop(0)
        p["sales"]["lines"].pop(0)
        self.load(seed)
        for view in ("home", "calc"):
            self.nav(view)
            self.assertIn("延長対象なし", self.page.inner_text("main"))
            self.assertNotIn("80 m", self.page.inner_text("main"))

    def test_linked_pieces_only(self):
        seed = fixture()
        p = seed["projects"][0]["current"]
        p["counters"].pop(0)
        p["sales"]["lines"].pop(0)
        self.load(seed)
        for view in ("home", "calc"):
            self.nav(view)
            self.assertIn("延長対象なし", self.page.inner_text("main"))
            self.assertIn("数量連携", self.page.inner_text("main"))
        self.assertEqual(self.state(), seed)

    def test_reference_and_missing_primer(self):
        seed = fixture()
        p = seed["projects"][0]["current"]
        pr = p["calc"]["defaults"]["primer"] = dict(
            id="primer", name="プライマー", capacityMl=500, rateMlPerM2=None,
            manualPackages=None, purchasePrice=1700, priceBasis="exclusive",
            taxCategory="standard10", lossPercent=0)
        for price in (1700, None):
            pr["purchasePrice"] = price
            self.load(seed)
            for view in ("home", "calc"):
                self.nav(view)
                text = self.page.inner_text("main")
                self.assertIn("概算利益", text)
                self.assertIn("参考値" if price else "プライマー費用未算出", text)

    def test_uncheck_exclusion_without_usage_is_pending_not_zero(self):
        seed = fixture()
        p = seed["projects"][0]["current"]
        p["calc"]["overrides"] = [dict(aggregateKey=p["sales"]["lines"][1]["sourceKeys"][0],
                                       settings=dict(mlPerUnit=None, quantityCostExcluded=True))]
        self.load(seed)
        self.nav("calc")
        self.page.locator(".ca-line summary").last.click()
        self.click("[data-ca=row-edit]:visible")
        self.field("ca-exclude").uncheck()
        self.submit()
        settings = self.state()["projects"][0]["current"]["calc"]["overrides"][0]["settings"]
        self.assertFalse(settings["quantityCostExcluded"])
        self.assertIsNone(settings["mlPerUnit"])
        self.assertIn("個別使用量未設定", self.page.inner_text("#ca-results"))
        self.click("[data-ca=row-edit]:visible")
        self.field("ca-ml-unit").fill("0")
        self.submit()
        settings = self.state()["projects"][0]["current"]["calc"]["overrides"][0]["settings"]
        self.assertEqual(settings["mlPerUnit"], 0)
        self.assertFalse(settings["quantityCostExcluded"])
        self.assertNotIn("個別使用量未設定", self.page.inner_text("#ca-results"))

    def test_legacy_conflict(self):
        seed = fixture()
        p = seed["projects"][0]["current"]
        p["calc"]["overrides"] = [dict(aggregateKey=p["sales"]["lines"][1]["sourceKeys"][0],
                                       settings=dict(mlPerUnit=500, quantityCostExcluded=True))]
        self.load(seed)
        self.assertIn("使用量と除外", self.page.inner_text("main"))
        self.nav("calc")
        self.assertIn("使用量と除外", self.page.inner_text("#ca-results"))
        self.assertEqual(self.state(), seed)
        self.page.locator(".ca-line summary").last.click()
        self.click("[data-ca=row-edit]:visible")
        self.field("ca-ml-unit").fill("")
        self.submit()
        self.assertNotIn("使用量と除外", self.page.inner_text("#ca-results"))
        self.assertTrue(self.state()["projects"][0]["current"]["calc"]["overrides"][0]
                        ["settings"]["quantityCostExcluded"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
