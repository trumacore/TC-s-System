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

    def amounts(self, material="inclusive", primer="exclusive"):
        seed = fixture()
        p = seed["projects"][0]["current"]
        del p["sales"]
        p["counters"] = [dict(p["counters"][0], widthMm=10, lengthMm=240000)]
        d = p["calc"]["defaults"]
        d["material"].update(capacityMl=4000, packageUnit="缶", priceBasis=material,
                             purchasePrice=8000)
        d["primer"] = dict(id="pr", name="プライマー", capacityMl=500, rateMlPerM2=None,
                           manualPackages=None, purchasePrice=2000, priceBasis=primer,
                           taxCategory="standard10", lossPercent=0)
        return seed

    def guide(self, target, field, section="#ca-cost-summary"):
        self.click(f'{section} button[data-check="{target}"]')
        self.assertEqual(self.page.evaluate("document.activeElement.name"), field)
        self.assertTrue(self.field(field).first.is_visible())

    def test_unset_material_uses_common_settings_without_guessing_basis(self):
        seed = self.amounts("exclusive")
        d = seed["projects"][0]["current"]["calc"]["defaults"]
        d["material"] = None
        d["primer"] = None
        self.load(seed)
        self.nav("calc")
        self.guide("common", "ca-cap")
        self.page.locator('[name=ca-cap][value="4000"]').check()
        self.submit()
        self.guide("price", "ca-price")
        self.field("ca-price").fill("8000")
        self.assertEqual(self.field("ca-basis").input_value(), "unspecified")
        self.submit()
        self.guide("price", "ca-basis")
        self.field("ca-basis").select_option("exclusive")
        self.submit()
        self.assertIn("¥48,000", self.page.inner_text("#ca-cost-summary .tk-amount"))

    def test_revenue_basis_guides_keep_cost_and_profit_separate(self):
        seed = fixture()
        p = seed["projects"][0]["current"]
        for line in p["sales"]["lines"]:
            line["priceBasis"] = "inclusive"
        self.load(seed)
        self.nav("calc")
        for target, field in (("price", "ca-basis"), ("sales", "ca-sales-basis")):
            self.guide(target, field, "#ca-sales-summary")
            self.click("[data-ca=cancel]")
        self.assertIn("未算出", self.page.inner_text("#ca-sales-summary .tk-amount"))
        self.assertNotIn("未算出", self.page.inner_text("#ca-cost-summary .tk-amount"))
        self.assertEqual(self.state(), seed)

    def test_partial_cost_opens_affected_row_and_ignores_disabled_expenses(self):
        seed = fixture()
        p = seed["projects"][0]["current"]
        p["calc"]["overrides"] = [dict(aggregateKey=p["sales"]["lines"][1]["sourceKeys"][0],
                                       settings=dict(mlPerUnit=None, quantityCostExcluded=False))]
        p["calc"]["costFeatures"] = dict(primer=False, site=False, construction=False, subcontract=False)
        p["calc"]["costs"] = [dict(id="fee", category="site", name="経費",
                                  quantity=None, unit="式", unitPrice=None,
                                  priceBasis="unspecified", taxCategory="unspecified")]
        self.load(seed)
        self.nav("calc")
        self.assertEqual(self.page.locator("#ca-cost-summary [data-check=expense]").count(), 0)
        self.guide("row", "ca-ml-unit")
        self.assertIn("部品", self.page.inner_text(".ca-sheet h3"))
        self.assertEqual(self.state(), seed)

    def test_mixed_prices_open_both_editors_and_recalculate(self):
        seed = self.amounts()
        self.load(seed)
        self.nav("calc")
        panel = self.page.locator("#ca-cost-summary")
        self.assertEqual(panel.count(), 1)
        for text in ["¥48,000", "¥6,000", "税込", "税抜", "混在"]:
            self.assertIn(text, panel.inner_text())
        self.assertNotIn("¥54,000", panel.inner_text())
        self.guide("price", "ca-basis")
        self.assertEqual(self.field("ca-basis").input_value(), "inclusive")
        self.click("[data-ca=cancel]")
        self.assertEqual(self.state(), seed)
        self.guide("primer", "ca-basis")
        self.assertEqual(self.field("ca-basis").input_value(), "exclusive")
        self.field("ca-basis").select_option("inclusive")
        self.assertIn("自動換算されません", self.page.inner_text("#ca-primer-form"))
        self.assertEqual(self.field("ca-pr-price").input_value(), "2000")
        self.field("ca-pr-price").fill("2200")
        self.submit()
        self.assertIn("¥54,600", panel.inner_text())
        self.assertNotIn("混在", panel.inner_text())
        self.assertNotIn("sales", self.state()["projects"][0]["current"])
        self.page.reload()
        self.ready()
        self.nav("calc")
        self.assertIn("¥54,600", panel.inner_text())

    def test_mixed_warning_targets_exact_material_pool(self):
        seed = self.amounts("exclusive")
        p = seed["projects"][0]["current"]
        p["calc"]["defaults"]["primer"] = None
        second = dict(p["counters"][0], id="w", itemId="white", itemName="白目地")
        p["counters"].append(second)
        mat = dict(p["calc"]["defaults"]["material"], color="白", priceBasis="inclusive",
                   purchasePrice=4000)
        p["calc"]["overrides"] = [dict(aggregateKey='["white",10,"m",10]',
                                       settings=dict(material=mat))]
        self.load(seed)
        self.nav("calc")
        panel = self.page.locator("#ca-cost-summary")
        self.assertIn("混在", panel.inner_text())
        self.assertNotIn("¥72,000", panel.inner_text())
        self.click("#ca-cost-summary .ca-why")
        self.assertEqual(self.page.evaluate("document.activeElement.name"), "ca-basis")
        self.click("[data-ca=cancel]")
        panel.locator(".ca-check").filter(has_text="白").click()
        self.assertEqual(self.field("ca-price").input_value(), "4000")
        self.assertEqual(self.field("ca-basis").input_value(), "inclusive")
        self.assertEqual(self.state(), seed)

    def test_missing_legacy_primer_identifies_the_exact_row(self):
        seed = self.amounts("exclusive")
        p = seed["projects"][0]["current"]
        p["calc"]["overrides"] = [dict(aggregateKey='["joint",10,"m",10]',
                                       settings=dict(primer=None))]
        self.load(seed)
        self.nav("calc")
        self.click('#ca-cost-summary [data-check="legacy-primer"]')
        self.assertIn("共通設定は適用されません", self.page.inner_text(".ca-line[open]"))
        self.assertEqual(self.state(), seed)

    def test_missing_basis_and_zero_are_distinct(self):
        seed = self.amounts("unspecified")
        self.load(seed)
        self.nav("calc")
        panel = self.page.locator("#ca-cost-summary")
        self.assertEqual(panel.count(), 1)
        self.assertIn("未指定", panel.inner_text())
        self.assertIn("¥48,000", panel.inner_text())
        self.assertNotIn("¥54,000", panel.inner_text())
        self.guide("price", "ca-basis")
        self.field("ca-basis").select_option("exclusive")
        self.field("ca-price").fill("0")
        self.submit()
        self.assertIn("¥6,000", panel.locator(".tk-amount").inner_text())
        self.assertEqual(panel.locator("button[data-check]").count(), 0)

    def test_missing_price_and_expense_link(self):
        seed = self.amounts("exclusive")
        p = seed["projects"][0]["current"]
        p["calc"]["defaults"]["primer"]["purchasePrice"] = None
        p["calc"]["costs"] = [dict(id='e"1', category="site", name="<材料運搬>",
                                  quantity=1, unit="式", unitPrice=None,
                                  priceBasis="exclusive", taxCategory="standard10")]
        self.load(seed)
        self.nav("calc")
        self.guide("primer", "ca-pr-price")
        self.click("[data-ca=cancel]")
        self.guide("expense", "ca-cost-price")
        self.assertEqual(self.field("ca-cost-name").input_value(), "<材料運搬>")
        self.field("ca-cost-price").fill("2000")
        self.submit()
        self.assertIn("¥50,000", self.page.inner_text("#ca-cost-summary .tk-amount"))

    def test_linked_width_and_manual_quantity_open_the_right_source(self):
        seed = self.amounts("exclusive")
        seed["projects"][0]["current"]["counters"][0]["widthMm"] = None
        self.load(seed)
        self.nav("calc")
        self.guide("takeoff", "widthMm")
        self.assertEqual(self.page.locator('[data-tk-card="a"] #tk-joint-form').count(), 1)
        self.assertEqual(self.state(), seed)
        seed = fixture("manual")
        seed["projects"][0]["current"]["calc"]["manualLines"][0]["quantity"] = None
        self.load(seed)
        self.nav("calc")
        self.guide("manual", "ca-quantity")
        self.assertEqual(self.field("ca-name").input_value(), "目地")
        self.assertEqual(self.state(), seed)

    def test_stale_review_does_not_remove_anything(self):
        seed = self.amounts("exclusive")
        seed["projects"][0]["current"]["calc"]["overrides"] = [
            dict(aggregateKey='["old",10,"m"]', settings=dict(depthMm=5))]
        self.load(seed)
        self.nav("calc")
        self.click('#ca-cost-summary [data-check="stale"]')
        self.assertTrue(self.page.evaluate("document.activeElement.id==='ca-stale'"))
        self.assertEqual(self.dialogs, [])
        self.assertEqual(self.state(), seed)

    def test_home_and_sales_guide_preserve_other_settings(self):
        seed = fixture()
        p = seed["projects"][0]["current"]
        p["calc"]["defaults"]["material"]["purchasePrice"] = None
        p["sales"]["lines"][1]["unitPrice"] = None
        self.load(seed)
        self.guide("price", "ca-price", "main")
        self.click("[data-ca=cancel]")
        self.guide("sales", "ca-sale-1", "#ca-sales-summary")
        self.click("[data-ca=cancel]")
        self.assertEqual(self.state(), seed)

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
