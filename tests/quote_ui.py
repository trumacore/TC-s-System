"""F-003. Exercise the actual quote form and parse the downloaded HTML and CSV."""
import csv
import datetime
import io
import json
import unittest

from quantity_ui import BrowserCase, workspace


def key(*values):
    return json.dumps(values, ensure_ascii=False, separators=(",", ":"))


def fixture(mode="linked", taxes=("standard10", "standard10")):
    seed = workspace(mode="linear", lengthMm=80000, count=1)
    p = seed["projects"][0]["current"]
    p["counters"].append(dict(id="b", projectId="p", groupId="north", itemId="parts",
                              itemName="部品", mode="quantity", unit="個", widthMm=None, count=5))
    p["calc"]["mode"] = mode
    p["calc"]["defaults"]["material"].update(id="private-material", purchasePrice=123456)
    sources = [key("joint", 5, "m", 10), key("parts", None, "個")]
    if mode == "manual":
        p["calc"]["manualLines"] = [
            dict(id="a", itemName="目地", quantity=80, unit="m", widthMm=5, depthMm=10),
            dict(id="b", itemName="部品", quantity=5, unit="個", widthMm=None),
        ]
        sources = [key("manual", "a"), key("manual", "b")]
    p["sales"] = dict(mode=mode, excludedKeys=[], lines=[
        dict(id=key("sale", source), name=name, sourceKeys=[source], pricing="unit",
             unitPrice=price, priceBasis="exclusive", taxCategory=tax)
        for source, name, price, tax in zip(sources, ["目地", "部品"], [650, 200], taxes)
    ])
    return seed


class QuoteUI(BrowserCase):
    def load(self, seed, view="output"):
        self.state(seed)
        self.page.reload()
        self.ready()
        self.nav(view)

    def nav(self, view):
        self.click(f"#nav [data-view={view}]")

    def blocked(self):
        for kind in ("quote", "html"):
            self.assertTrue(self.page.is_disabled(f"[data-out={kind}]"))

    def download(self, kind):
        with self.page.expect_download() as result:
            self.click(f"[data-out={kind}]")
            if kind == "html":
                self.click("[data-file=save]")
        data = result.value.path().read_text(encoding="utf-8-sig")
        for private in ("private-material", "sourceKeys", "purchasePrice", "123456",
                        "123,456", "projectProfit", "private-id", "利益", "原価"):
            self.assertNotIn(private, data)
        return data

    def lines(self):
        return list(csv.reader(io.StringIO(self.download("quote"))))[1:]

    def tables(self):
        return self.page.evaluate("""html => {
          const doc = new DOMParser().parseFromString(html, 'text/html');
          return [...doc.querySelectorAll('tbody')].map(body =>
            [...body.rows].map(row => [...row.cells].map(c => c.textContent)));
        }""", self.download("html"))

    def preview(self):
        return self.page.locator("#out-preview").inner_text()

    def check_names(self, expected):
        names = self.page.locator("#out-preview .out-lines .detail-row span strong")
        self.assertEqual(names.all_text_contents(), expected)
        self.assertEqual([r[1] for r in self.lines()], expected)
        self.assertEqual([r[0] for r in self.tables()[0]], expected)

    def sales_names(self):
        self.click("[data-ca=sales-edit]")
        names = self.page.locator(".ca-sales-line .tk-head strong:first-child").all_text_contents()
        self.click("[data-ca=cancel]")
        return names

    def test_tax_warning_finds_unset_detail_without_losing_recipient(self):
        seed = fixture(taxes=("standard10", "unspecified"))
        self.load(seed)
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("試験用宛先")
        self.click("#out-preview [data-check=quote-tax]")
        self.assertEqual(self.page.evaluate("document.activeElement.name"), "out-tax")
        self.field("out-tax").select_option("keep")
        self.click("[data-out-lines] summary")
        self.click("#out-preview [data-check=quote-tax]")
        self.assertEqual(self.page.evaluate("document.activeElement.name"), "out-tax-1")
        self.assertEqual(self.field("out-recipient").input_value(), "試験用宛先")
        self.assertEqual(self.dialogs, [])
        self.blocked()
        self.assertEqual(self.state(), seed)

    def test_changed_coverage_requires_consent_to_discard_line_settings(self):
        seed = fixture()
        seed["projects"][0]["current"]["sales"]["lines"][1]["unitPrice"] = None
        counters = seed["projects"][0]["current"]["counters"]
        counters.append(dict(counters[0], id="c", itemId="extra", itemName="追加目地"))
        self.load(seed)
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("試験宛先")
        self.field("out-tax").select_option("exempt")
        self.click("[data-out-lines] summary")
        self.field("out-name-1").fill("編集中の名前")
        self.accept = False
        self.click("#out-preview [data-check=sales]")
        self.assertIn("破棄", self.dialogs[-1])
        self.assertEqual(self.field("out-name-1").input_value(), "編集中の名前")
        self.accept = True
        self.click("#out-preview [data-check=sales]")
        self.assertEqual(self.page.evaluate("document.activeElement.name"), "ca-sale-1")
        self.assertEqual(self.state(), seed)
        self.field("ca-sale-1").fill("200")
        self.field("ca-sale-2").fill("700")
        self.click("#ca-sales-form button[type=submit]")
        self.assertEqual(self.field("out-recipient").input_value(), "試験宛先")
        self.assertEqual(self.field("out-name-1").input_value(), "")
        self.assertEqual(self.field("out-tax").input_value(), "original")
        self.assertTrue(self.page.is_visible("#out-repriced"))
        self.blocked()
        self.assertTrue(self.page.is_disabled("[data-out=start]"))
        self.field("out-tax").select_option("standard10")
        self.assertIn("¥119,900", self.preview())

    def test_manual_rename(self):
        self.load(fixture("manual"), "calc")
        self.click(".ca-line summary")
        self.click("[data-ca=manual-edit]")
        self.field("ca-name").fill("新工事")
        self.submit()
        self.assertEqual(self.sales_names(), ["新工事", "部品"])
        self.nav("output")
        self.check_names(["新工事", "部品"])
        self.assertEqual(self.lines()[0][5:7], ["650", "52000"])

    def test_linked_saved_names(self):
        seed = fixture()
        seed["projects"][0]["current"]["sales"]["lines"][0]["name"] = "特記工事"
        self.load(seed, "calc")
        names = self.sales_names()
        self.assertEqual(names, ["特記工事", "部品"])
        self.nav("output")
        self.check_names(names)
        self.assertEqual(self.state(), seed)

    def test_existing_manual_mismatch_is_visible_without_rewriting(self):
        seed = fixture("manual")
        seed["projects"][0]["current"]["calc"]["manualLines"][0]["itemName"] = "変更後"
        self.load(seed)
        self.assertIn("品目名が異な", self.page.locator("#out-form").inner_text())
        self.check_names(["目地", "部品"])
        self.click("[data-out-lines] summary")
        self.assertIn("変更後", self.page.locator("[data-out-lines]").inner_text())
        self.field("out-name-0").fill("変更後")
        self.check_names(["変更後", "部品"])
        self.assertEqual(self.state(), seed)

    def test_linked_stale_source(self):
        self.load(fixture(), "takeoff")
        self.click("[data-tk=name]")
        self.field("itemName").fill("新工事")
        self.click("#tk-joint-form button[type=submit]")
        self.nav("output")
        self.blocked()

    def test_override_same_name_and_reordered_lines(self):
        for mode in ("linked", "manual"):
            with self.subTest(mode=mode):
                seed = fixture(mode)
                lines = seed["projects"][0]["current"]["sales"]["lines"]
                lines[0].update(id='private-id "<&', name="同名")
                lines[1].update(id="__proto__", name="同名")
                lines.reverse()
                self.load(seed)
                self.assertEqual(self.page.locator('[name^="out-name-"]').count(), 2)
                self.field("out-tax").select_option("keep")
                self.field("out-name-0").fill("個数分")
                self.field("out-name-1").fill("延長分")
                self.field("out-tax-0").select_option("reduced8")
                # Neither the row order in the form nor its sequential field names are IDs.
                self.page.evaluate("""() => {
                  const rows=document.querySelectorAll('[data-out-id]');
                  rows[0].parentNode.append(rows[0]);
                  for(const kind of ['out-name-', 'out-tax-']){
                    const a=document.getElementsByName(kind+'0')[0];
                    const b=document.getElementsByName(kind+'1')[0];
                    [a.name,b.name]=[b.name,a.name];
                  }
                  rows[0].querySelector('input').dispatchEvent(new Event('input',{bubbles:true}));
                }""")
                self.check_names(["個数分", "延長分"])
                self.assertEqual([r[4:8] for r in self.lines()],
                                 [["個", "200", "1000", "8%"], ["m", "650", "52000", "10%"]])
                self.assertEqual(self.state(), seed)

    def test_unspecified_requires_explicit_tax(self):
        seed = fixture(taxes=("unspecified", "unspecified"))
        self.load(seed)
        self.blocked()
        self.assertIn("税区分", self.preview())
        self.assertTrue(self.page.is_enabled("[data-out=quantity]"))
        self.field("out-tax").select_option("standard10")
        for value in ("¥53,000", "¥5,300", "¥58,300"):
            self.assertIn(value, self.preview())
        self.assertEqual(self.tables()[1], [["10%", "53,000", "5,300", "58,300"]])
        self.assertEqual([r[7:] for r in self.lines()], [["10%", "税抜"]] * 2)
        self.assertEqual(self.state(), seed)

    def test_clear_saved_tax(self):
        self.load(fixture())
        self.field("out-tax").select_option("keep")
        self.field("out-tax-0").select_option("unspecified")
        self.blocked()
        self.assertNotIn("58,300", self.preview())

    def test_tax_scopes_and_breakdown(self):
        seed = fixture(taxes=("standard10", "reduced8"))
        self.load(seed)
        choice = self.field("out-tax")
        self.assertEqual(choice.input_value(), "original")
        self.assertIn("¥58,280", self.preview())
        self.assertEqual(self.tables()[1], [["10%", "52,000", "5,200", "57,200"],
                                           ["8%", "1,000", "80", "1,080"]])
        choice.select_option("keep")
        self.field("out-tax-0").select_option("exempt")
        self.assertIn("非課税", self.preview())
        self.assertIn("¥53,080", self.preview())
        choice.select_option("outOfScope")
        self.assertEqual([r[7] for r in self.lines()], ["対象外", "対象外"])
        self.assertEqual(self.tables()[1], [["対象外", "53,000", "0", "53,000"]])
        choice.select_option("keep")
        self.assertEqual([r[7] for r in self.lines()], ["非課税", "8%"])
        choice.select_option("original")
        self.assertEqual([r[7] for r in self.lines()], ["10%", "8%"])
        self.assertEqual(self.state(), seed)

    def test_inclusive_tax_and_line_amounts(self):
        seed = fixture(taxes=("standard10", "reduced8"))
        for line in seed["projects"][0]["current"]["sales"]["lines"]:
            line["priceBasis"] = "inclusive"
        self.load(seed)
        for value in ("¥48,199", "¥4,801", "¥53,000", "税込", "10%", "8%"):
            self.assertIn(value, self.preview())
        lines, taxes = self.tables()
        self.assertEqual([r[4:] for r in lines], [["650", "52,000", "10%"], ["200", "1,000", "8%"]])
        self.assertEqual(taxes, [["10%", "47,273", "4,727", "52,000"], ["8%", "926", "74", "1,000"]])
        self.assertEqual([r[6:] for r in self.lines()], [["52000", "10%", "税込"], ["1000", "8%", "税込"]])

    def test_rounding_settings_match_exports(self):
        seed = fixture()
        seed["projects"][0]["current"]["counters"][0]["lengthMm"] = 80123
        self.load(seed)
        self.assertIn("¥52,079", self.preview())
        self.assertIn("¥5,307", self.preview())
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-tax-round").select_option("ceil")
        self.assertIn("¥5,308", self.preview())
        self.assertEqual(self.tables()[1], [["10%", "53,079", "5,308", "58,387"]])
        self.field("out-line-round").select_option("halfUp")
        self.assertEqual(self.lines()[0][6], "52080")
        self.assertIn("¥58,388", self.preview())
        self.assertEqual(self.tables()[1], [["10%", "53,080", "5,308", "58,388"]])

    def test_missing_or_repeated_form_id_blocks_output(self):
        self.load(fixture())
        self.page.evaluate("""() => {
          const rows=document.querySelectorAll('[data-out-id]');
          rows[0].dataset.outId=rows[1].dataset.outId;
        }""")
        self.field("out-tax").select_option("standard10")
        self.blocked()

    def test_mixed_basis_and_incomplete_sales(self):
        for condition in ("mixed", "price", "quantity", "tax"):
            with self.subTest(condition=condition):
                seed = fixture("manual")
                p = seed["projects"][0]["current"]
                line = p["sales"]["lines"][1]
                if condition == "mixed":
                    line["priceBasis"] = "inclusive"
                elif condition == "price":
                    line["unitPrice"] = None
                elif condition == "quantity":
                    p["calc"]["manualLines"][1]["quantity"] = None
                else:
                    line["taxCategory"] = "unspecified"
                self.load(seed)
                self.blocked()
                if condition != "tax":
                    self.field("out-tax").select_option("standard10")
                    self.blocked()

    def test_jst_document_date(self):
        self.page.clock.set_fixed_time(datetime.datetime.fromisoformat("2026-12-17T22:00:00+00:00"))
        self.load(fixture())
        self.assertIn("作成日 2026-12-18", self.download("html"))
        self.assertIn("2026-12-18", self.preview())

    def test_midnight_while_open(self):
        self.page.clock.set_fixed_time(datetime.datetime.fromisoformat("2026-12-17T14:59:59+00:00"))
        self.load(fixture())
        self.assertIn("2026-12-17", self.preview())
        self.page.clock.set_fixed_time(datetime.datetime.fromisoformat("2026-12-17T15:00:00+00:00"))
        self.assertIn("作成日 2026-12-18", self.download("html"))
        self.assertIn("2026-12-18", self.preview())

    def test_names_are_output_only_and_escaped(self):
        seed = fixture()
        self.load(seed)
        self.field("out-tax").select_option("keep")
        self.field("out-name-0").fill('<b>"目地"</b>')
        self.field("out-name-1").fill("=1+1")
        self.assertEqual(self.page.locator("#out-preview b").count(), 0)
        self.assertIn("&lt;b&gt;&quot;目地&quot;&lt;/b&gt;", self.download("html"))
        self.assertEqual(self.lines()[1][1], "'=1+1")
        self.field("out-name-0").fill(" ")
        self.assertEqual(self.lines()[0][1], "目地")
        self.nav("home")
        self.nav("output")
        self.check_names(["目地", "部品"])
        self.assertEqual(self.state(), seed)


if __name__ == "__main__":
    unittest.main(verbosity=2)
