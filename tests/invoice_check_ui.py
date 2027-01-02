"""Both entrances use the same saved, synthetic days and issue nothing."""
import days_ui
from quantity_ui import BrowserCase, URL
from playwright.sync_api import expect


class CheckInvoice(BrowserCase):
    for method in ("log", "width", "do", "form", "save", "other_page", "raw", "party", "add_client"):
        locals()[method] = getattr(days_ui.MainWorklog, method)
    del method

    def seed(self):
        self.log()
        self.form(name="見本<会社>", rate="18005")
        p = self.page
        p.fill("#wl-form [name=siteLabel]", "架空の現場")
        p.locator("#wl-form summary").first.tap()
        p.fill("#wl-form [name=memo]", "PRIVATE-MEMO")
        p.locator("#wl-form summary").last.tap()
        p.select_option("#wl-form [name=toll]", "one")
        p.fill("#wl-form [name=tollYen]", "880")
        p.fill("#wl-form [name=rule]", "PRIVATE-RULE")
        p.check("#wl-form [name=verified]")
        self.save()

    def output(self):
        p = self.page
        p.tap("#nav [data-view=output]")
        p.tap('[data-action="invoice-review"]')
        expect(p.locator("#worklog .wl-head")).to_contain_text("締め確認")
        if p.locator("#worklog [name=month]").count():
            p.fill("#worklog [name=month]", "2026-12")

    def bill(self):
        p = self.page
        self.do("invoice")
        expect(p.locator("#bill-client")).to_contain_text("見本<会社> 御中")
        expect(p.locator("#bill-client")).to_contain_text("2026-11-21 〜 2026-12-20")
        expect(p.locator("#bill-lines")).to_contain_text("ETC（片道）")
        expect(p.locator("#bill-review")).not_to_contain_text("PRIVATE")
        expect(p.locator("#bill-total")).to_contain_text("¥18,885")
        expect(p.locator("#bill-review [name=category]")).to_have_value("normal")
        expect(p.locator("#bill-review [name=rounding]")).to_have_value("floor")
        expect(p.locator("#bill-total strong")).to_have_text("¥20,773")
        p.select_option("#bill-review [name=rounding]", "")
        expect(p.locator("#bill-review strong")).to_have_count(0)
        p.select_option("#bill-review [name=category]", "normal")
        expect(p.locator("#bill-total")).to_contain_text("端数処理")
        p.select_option("#bill-review [name=rounding]", "floor")
        expect(p.locator("#bill-total strong")).to_have_text("¥20,773")
        p.select_option("#bill-review [name=rounding]", "nearest")
        expect(p.locator("#bill-total strong")).to_have_text("¥20,774")
        self.assertTrue(p.locator("#bill-review").evaluate("""d =>
            d.scrollWidth <= d.clientWidth+1 && d.getBoundingClientRect().bottom<=innerHeight+1"""))
        p.locator('#bill-review .bill-line').last.scroll_into_view_if_needed()
        self.assertEqual(p.url, URL)
        return p.locator("#bill-review").inner_text()

    def test_same_review_both_entrances_no_writes_or_handoff(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 670})
        self.seed()
        before = self.raw("tcs-output")
        self.do("review")
        a = self.bill()
        p.tap("[data-bill=back]")
        self.do("close")
        p.set_viewport_size({"width": 820, "height": 1180})
        self.output()
        self.assertEqual(self.bill(), a)
        self.assertEqual(self.raw("tcs-output"), before)
        self.assertEqual(len(p.context.pages), 1)
        p.tap("[data-bill=back]")
        self.do("close")
        expect(p.locator("[data-doc=new]")).to_be_visible()
        self.assertIsNone(self.state())

    def test_no_empty_or_partial_transfer(self):
        p = self.page
        self.output()
        expect(p.locator("#worklog")).to_contain_text("日報を記入すると")
        self.do("close")
        p.tap("#nav [data-view=home]")
        self.seed()
        p.tap('[data-date="2026-12-19"]')
        self.do("add")
        p.select_option("#wl-form [name=status]", "draft")
        self.save()
        self.do("review")
        expect(p.locator("#wl-summary")).to_contain_text("要確認 1件")
        expect(p.locator("[data-wl=invoice]")).to_have_count(0)
        self.do("open")
        p.select_option("#wl-form [name=status]", "planned")
        self.save()
        expect(p.locator("#wl-summary")).to_contain_text("除外 1件")
        self.bill()
        expect(p.locator("#bill-client")).to_contain_text("予定・対象外 1 件")
        p.tap("[data-bill=back]")
        p.select_option("#worklog [name=cutoff]", "")
        expect(p.locator("[data-wl=invoice]")).to_have_count(0)

    def test_other_tab_correction_invalidates_open_review(self):
        self.seed()
        self.do("review")
        self.bill()
        b = self.other_page()
        self.log(b)
        self.do("review", b)
        b.fill("#worklog [name=month]", "2026-12")
        self.do("open", b)
        b.fill("#wl-form [name=rate]", "22000")
        self.save(b, error="確認")
        expect(self.page.locator("#bill-total strong")).to_have_text("¥20,774")
        b.check("#wl-form [name=verified]")
        self.save(b)
        p = self.page
        expect(p.locator("#bill-review [role=alert]")).to_contain_text("更新")
        expect(p.locator("#bill-total")).to_be_empty()
        expect(p.locator("#bill-lines")).to_be_empty()
        p.tap("[data-bill=back]")
        expect(p.locator("#wl-summary")).to_contain_text("¥22,880")
        self.do("invoice")
        expect(p.locator("#bill-total")).to_contain_text("¥22,880")
        expect(p.locator("#bill-review [name=category]")).to_have_value("normal")

    def test_trial_has_no_direct_issuance(self):
        p = self.page
        p.route(URL+"?demo", lambda r: r.fulfill(body=self.initial_html, content_type="text/html; charset=utf-8"))
        p.goto(URL+"?demo")
        p.wait_for_selector("#status[data-state=demo]")
        p.tap('[data-action="worklog"]')
        self.form()
        self.save()
        self.do("review")
        self.do("none")
        expect(p.locator("[data-wl=invoice]")).to_be_visible()
        expect(p.locator("[data-wl=none]")).to_have_count(0)
        expect(p.locator("[data-wl=create-invoice]")).to_have_count(0)
        self.do("invoice")
        expect(p.locator("#bill-total")).to_contain_text("19,800")
        expect(p.locator("[data-bill=create]")).to_have_count(0)

    def test_changed_directory_between_review_and_transfer_blocks_old_recipient(self):
        self.seed()
        self.do("review")
        b = self.other_page()
        b.tap("#settings")
        self.party("clients", b)
        self.add_client("別の宛先", "試験先", page=b)
        self.do("invoice")
        p = self.page
        expect(p.locator("#bill-review [role=alert]")).to_contain_text("更新")
        expect(p.locator("#bill-lines")).to_be_empty()
        p.tap("[data-bill=back]")
        expect(p.locator("#worklog [role=status]")).to_contain_text("反映")
        self.bill()
