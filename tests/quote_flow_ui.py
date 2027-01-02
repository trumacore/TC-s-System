"""Unit prices and the route from a saved project to a separate estimate."""
import copy
import unittest

from playwright.sync_api import expect
from quantity_ui import BrowserCase
from quote_ui import fixture


def multiple():
    seed = fixture()
    data = seed["projects"][0]["current"]
    first = data["counters"][0]
    first["lengthMm"] = 60000
    data["counters"].append(dict(first, id="c", itemId="edge", itemName="外周", lengthMm=20000))
    lines = data["sales"]["lines"]
    lines.append(dict(lines[0], id="edge-sale", name="外周", unitPrice=900,
                      sourceKeys=['["edge",5,"m",10]']))
    return seed


class QuoteFlow(BrowserCase):
    def load(self, seed, view="output", width=390):
        self.page.set_viewport_size({"width": width, "height": 690 if width == 320 else 844})
        self.state(seed)
        self.page.reload()
        self.ready()
        self.click(f"#nav [data-view={view}]")
        if view == "calc":
            self.click("[data-ca=sales-edit]")

    def save(self):
        self.click("#ca-sales-form [type=submit]")

    def prices(self):
        return [line["unitPrice"] for line in self.state()["projects"][0]["current"]["sales"]["lines"]]

    def test_one_meter_line_direct_save_reload_and_copy(self):
        self.load(fixture(), "calc")
        self.assertEqual(self.field("ca-sales-batch").count(), 0)
        self.field("ca-sale-0").fill("700")
        self.save()
        self.page.reload()
        self.ready()
        self.assertEqual(self.prices(), [700, 200])
        self.click("#nav [data-view=output]")
        expect(self.page.locator("[data-out=start]")).to_contain_text("62,700")
        self.page.tap("[data-out=start]")
        expect(self.page.locator("#est-gross")).to_contain_text("62,700")
        self.assertEqual(self.dialogs, [])

    def test_save_blocks_pending_price_then_honors_override(self):
        seed = multiple()
        self.load(seed, "calc", 320)
        p = self.page
        expect(p.locator("[data-ca=sales-batch]")).to_contain_text("2件")
        self.field("ca-sales-batch").fill("700")
        expect(p.locator("#ca-batch-note")).to_contain_text("900")
        self.save()
        self.assertEqual(self.state(), seed)
        expect(p.locator("#ca-batch-note")).to_contain_text("未適用")
        expect(p.locator("[data-ca=sales-batch]")).to_be_focused()
        self.assertTrue(p.locator(".ca-sheet").evaluate("el => el.scrollWidth <= el.clientWidth"))
        self.click("[data-ca=sales-batch]")
        expect(self.field("ca-sales-batch")).to_have_value("")
        expect(self.field("ca-sale-2")).to_have_value("700")
        self.field("ca-sale-2").fill("675")
        self.save()
        p.reload()
        self.ready()
        self.assertEqual(self.prices(), [700, 200, 675])
        self.click("#nav [data-view=output]")
        expect(p.locator("#out-preview")).to_contain_text("62,150")
        self.assertEqual(self.dialogs, [])

    def test_zero_clear_and_resubmit_preserve_individual_edits(self):
        seed = multiple()
        self.load(seed, "calc")
        self.field("ca-sale-0").fill("675")
        self.field("ca-sales-batch").fill("0")
        self.page.locator("#ca-sales-form").evaluate("f => f.requestSubmit()")
        self.assertEqual(self.state(), seed)
        self.click("[data-ca=sales-clear]")
        self.save()
        self.assertEqual(self.prices(), [675, 200, 900])
        self.click("[data-ca=sales-edit]")
        self.field("ca-sales-batch").fill("0")
        self.click("[data-ca=sales-batch]")
        self.save()
        self.assertEqual(self.prices(), [0, 200, 0])

    def test_invalid_or_cancelled_batch_never_writes(self):
        seed = multiple()
        self.load(seed, "calc")
        self.field("ca-sales-batch").fill("-1")
        self.click("[data-ca=sales-batch]")
        self.save()
        expect(self.field("ca-sale-0")).to_have_value("650")
        expect(self.field("ca-sale-2")).to_have_value("900")
        self.field("ca-sales-batch").fill("750")
        self.accept = False
        self.click("[data-ca=cancel]")
        self.assertIn("破棄", self.dialogs[-1])
        expect(self.field("ca-sales-batch")).to_have_value("750")
        self.accept = True
        self.click("[data-ca=cancel]")
        self.assertEqual(self.state(), seed)

    def test_project_entry_requires_tax_and_keeps_manual_separate(self):
        seed = fixture(taxes=("unspecified", "unspecified"))
        self.load(seed, width=320)
        p = self.page
        expect(p.locator("[data-doc=new]")).to_contain_text("手入力")
        expect(p.locator("[data-out=start]")).to_be_disabled()
        self.field("out-tax").select_option("standard10")
        for key in ["[name=out-tax]", "[data-out=start]", "[data-doc=new]", "[data-doc=list]"]:
            self.assertTrue(p.locator(key).evaluate("""el => {
                const b=el.getBoundingClientRect();
                return b.y >= 0 && b.bottom < document.querySelector('#nav').getBoundingClientRect().top
                    && el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
                    && document.documentElement.scrollWidth <= innerWidth;
            }"""), key)
        expect(p.locator("[data-out=start]")).to_contain_text("58,300")
        p.tap("[data-doc=new]")
        expect(p.locator("#estimate-form [name=projectName]")).to_have_value("")
        p.tap("[data-doc=back]")
        p.tap("[data-out=start]")
        expect(p.locator("#est-gross")).to_contain_text("58,300")
        expect(p.locator("#est-state")).to_contain_text("未保存")
        self.assertEqual(self.state(), seed)

    def test_first_prices_open_from_output_and_return_to_tax(self):
        seed = fixture()
        del seed["projects"][0]["current"]["sales"]
        self.load(seed, width=320)
        button = self.page.locator("[data-out=sales]")
        expect(button).to_be_in_viewport()
        button.tap()
        self.field("ca-sale-0").fill("650")
        self.field("ca-sale-1").fill("200")
        self.save()
        expect(self.field("out-tax")).to_be_in_viewport()
        expect(self.page.locator("[data-out=start]")).to_be_disabled()
        self.field("out-tax").select_option("standard10")
        expect(self.page.locator("[data-out=start]")).to_contain_text("58,300")

    def test_empty_sources_offer_quantity_input_and_guard_existing_settings(self):
        seed = fixture()
        data = seed["projects"][0]["current"]
        data["counters"] = []
        self.load(seed)
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("架空宛先")
        self.accept = False
        self.click("#out-help [data-view=takeoff]")
        expect(self.field("out-recipient")).to_have_value("架空宛先")
        self.assertIn("破棄", self.dialogs[-1])
        self.assertEqual(self.state(), seed)
        del data["sales"]
        self.load(seed)
        expect(self.page.locator("#out-start [data-view=takeoff]")).to_be_visible()
        self.assertEqual(self.page.locator("[data-out=sales]").count(), 0)
        data["calc"]["mode"] = "manual"
        self.load(seed)
        expect(self.page.locator("#out-start [data-view=calc]")).to_be_visible()

    def test_only_meter_lines_are_changed_in_manual_mode(self):
        seed = fixture("manual")
        data = seed["projects"][0]["current"]
        data["calc"]["manualLines"].append(dict(data["calc"]["manualLines"][0], id="c", itemName="外周"))
        lines = data["sales"]["lines"]
        lines.append(dict(lines[0], id="edge-sale", name="外周", sourceKeys=['["manual","c"]']))
        lines.append(dict(lines[0], id="lump", name="運搬費", pricing="lump", unitPrice=800, sourceKeys=[]))
        self.load(seed, "calc")
        self.field("ca-sales-batch").fill("700")
        self.click("[data-ca=sales-batch]")
        self.save()
        self.assertEqual(self.prices(), [700, 200, 700, 800])
        self.click("#nav [data-view=output]")
        expect(self.page.locator("#out-start")).to_contain_text("単独計算")
        expect(self.page.locator("[data-out=start]")).to_contain_text("125,180")

    def test_repair_preserves_header_mixed_tax_and_names_only_for_this_visit(self):
        seed = fixture()
        seed["projects"][0]["current"]["sales"]["lines"][1]["unitPrice"] = None
        self.load(seed)
        p = self.page
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("架空の宛先")
        self.field("out-validity").fill("45日間")
        self.field("out-tax").select_option("keep")
        self.field("out-tax-1").select_option("reduced8")
        self.field("out-name-1").fill("換気フード")
        self.click("#out-preview [data-check=sales]")
        expect(self.field("ca-sale-1")).to_be_focused()
        self.click("[data-ca=cancel]")
        expect(self.field("out-recipient")).to_have_value("架空の宛先")
        expect(self.field("out-tax")).to_have_value("keep")
        expect(self.field("out-tax-1")).to_have_value("reduced8")
        self.click("#out-preview [data-check=sales]")
        self.field("ca-sale-1").fill("200")
        self.save()
        expect(p.locator("[data-out=start]")).to_contain_text("58,280")
        expect(self.field("out-tax")).to_have_value("keep")
        expect(self.field("out-tax-1")).to_have_value("reduced8")
        expect(self.field("out-name-1")).to_have_value("換気フード")
        expect(self.field("out-validity")).to_have_value("45日間")
        self.assertEqual(self.dialogs, [])
        self.accept = False
        self.click("#nav [data-view=home]")
        self.assertIn("破棄", self.dialogs[-1])
        expect(self.field("out-recipient")).to_have_value("架空の宛先")
        self.accept = True
        self.click("#nav [data-view=home]")
        self.click("#nav [data-view=output]")
        expect(self.field("out-recipient")).to_have_value("")
        expect(self.field("out-tax")).to_have_value("original")

    def test_quick_edit_and_price_repair_stop_on_stale_source(self):
        for missing in (False, True):
            with self.subTest(missing=missing):
                seed = fixture()
                if missing:
                    seed["projects"][0]["current"]["sales"]["lines"][1]["unitPrice"] = None
                self.load(seed)
                changed = copy.deepcopy(seed)
                changed["projects"][0]["current"]["counters"][0]["lengthMm"] = 160000
                self.state(changed)
                self.page.tap("#out-preview [data-check=sales]" if missing else "[data-out=start]")
                expect(self.page.locator("#out-check")).to_contain_text("更新")
                expect(self.page.locator("[data-out=start]")).to_be_disabled()
                self.assertEqual(self.page.locator("#ca-sales-form,#estimate-form").count(), 0)
                self.assertEqual(self.state(), changed)


if __name__ == "__main__":
    unittest.main()
