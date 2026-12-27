"""Phase 3C. Exercise the standalone billing HTML offline with fictitious records."""
from datetime import datetime, timezone
from pathlib import Path

from quantity_ui import BrowserCase, URL

LAB = URL + "labs/billing/"
HTML = (Path(__file__).resolve().parents[1] / "labs/billing/index.html").read_text(encoding="utf-8")
CLIENT = "架空試験社"


class Closing(BrowserCase):
    def setUp(self):
        ctx = self.browser.new_context(viewport={"width": 393, "height": 852},
                                       is_mobile=True, has_touch=True, locale="ja-JP")
        self.addCleanup(ctx.close)
        ctx.route("**/*", lambda r: r.fulfill(body=HTML, content_type="text/html; charset=utf-8")
                  if r.request.url == LAB else r.abort())
        p = self.page = ctx.new_page()
        self.errors, self.dialogs, self.accept = [], [], False
        p.set_default_timeout(5500)
        p.on("pageerror", lambda e: self.errors.append(str(e)))
        p.on("dialog", self.confirm)
        p.clock.set_fixed_time(datetime(2026, 12, 22, tzinfo=timezone.utc))
        p.goto(LAB)

    def model(self):
        return self.page.evaluate("JSON.parse(localStorage.getItem('tcs-billing-lab-v1'))")

    def client(self, label=CLIENT, cutoff="20", trip=False):
        p = self.page
        p.select_option("#masterChoice", "")
        for k, v in dict(label=label, cutoff=cutoff, rate="18000", rule="実費" if trip else "").items():
            p.fill(f"#customer [data-key={k}]", v)
        if trip:
            p.select_option("#customer [data-key=fuel]", "yes")
            p.select_option("#customer [data-key=toll]", "one")
        p.click("#saveCustomer")
        self.assertEqual(self.model()["clients"][-1]["label"], label)

    def choose(self):
        self.page.fill("#entry [name=client]", CLIENT)
        self.page.locator("#entry [name=client]").blur()
        self.assertEqual(self.page.input_value("[name=unitRateYen]"), "18000")

    def select_days(self):
        p = self.page
        p.click("#multi")
        p.tap('[data-date="2026-12-15"]')
        p.click("#prev")
        p.tap('[data-date="2026-11-21"]')
        self.choose()

    def review(self):
        self.page.click("#billing button[type=submit]")

    def period(self, start, end):
        self.assertEqual(self.page.input_value("#billing [name=start]"), start)
        self.assertEqual(self.page.input_value("#billing [name=end]"), end)

    def fits(self):
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth<=innerWidth"))

    def test_dates_follow_selection_and_trip_decision_resets(self):
        p = self.page
        self.client(trip=True)
        p.tap('[data-date="2026-12-10"]')
        p.fill("[name=workDate]", "2026-12-11")
        self.assertIn("2026-12-11", p.inner_text("#selected"))
        self.assertEqual(p.get_attribute("#calendar .selected", "data-date"), "2026-12-11")
        p.fill("[name=workDate]", "2027-01-01")
        self.assertEqual(p.get_attribute("#calendar .selected", "data-date"), "2027-01-01")
        p.reload()
        self.select_days()
        self.assertTrue(p.is_hidden("[name=workDate]"))
        self.assertIn("2026-11-21、2026-12-15", p.inner_text("#entry"))
        self.assertIn("交通費", p.inner_text("#batch-dates"))
        p.check("[name=noTrip]")
        p.tap('[data-date="2026-11-20"]')
        self.assertFalse(p.is_checked("[name=noTrip]"))
        p.tap('[data-date="2026-11-20"]')
        p.click("#multi")  # decline discard
        self.assertEqual(len(self.dialogs), 1)
        p.click("#confirm")
        self.assertIn("交通費", p.inner_text("#entry-note"))
        self.assertEqual(self.model()["entries"], [])
        p.check("[name=noTrip]")
        p.click("#confirm")
        entries = self.model()["entries"]
        self.assertEqual([e["workDate"] for e in entries], ["2026-11-21", "2026-12-15"])
        self.assertEqual(len({e["id"] for e in entries}), 2)
        self.assertTrue(all("travel" not in e for e in entries))
        self.fits()

    def test_client_switch_unknown_manual_and_master_change(self):
        p = self.page
        self.client(cutoff="毎月２０日締め")
        self.client("別会社", "随時")
        p.select_option("#billing-client", label=CLIENT)
        self.period("2026-11-21", "2026-12-20")
        self.review()
        p.fill("[name=closingMonth]", "2027-01")
        self.period("2026-12-21", "2027-01-20")
        self.assertTrue(p.is_hidden("#billing-result"))
        p.select_option("#billing-client", label="別会社")
        self.period("", "")
        self.assertIn("開始日と終了日を入力", p.inner_text("#period-note"))
        self.review()
        self.assertIn("締め期間", p.inner_text("#billing-note"))
        p.fill("[name=start]", "2027-01-31")
        p.fill("[name=end]", "2027-01-01")
        self.review()
        self.assertTrue(p.is_disabled("#export"))
        p.select_option("#billing-client", label=CLIENT)
        p.fill("[name=start]", "2027-01-05")
        self.assertIn("手動指定", p.inner_text("#period-note"))
        p.click("#saveCompany")
        self.period("2027-01-05", "2027-01-20")
        p.click("#auto-period")
        self.period("2026-12-21", "2027-01-20")
        self.review()
        p.select_option("#masterChoice", label=CLIENT)
        p.fill("#customer [data-key=cutoff]", "月末")
        p.click("#saveCustomer")
        self.period("2027-01-01", "2027-01-31")
        self.assertTrue(p.is_hidden("#billing-result"))
        self.fits()

    def test_batch_unverified_travel_survives_reload(self):
        p = self.page
        self.client(trip=True)
        self.select_days()
        p.click("#save-draft")
        p.reload()
        p.select_option("#billing-client", label=CLIENT)
        self.review()
        self.assertEqual(p.locator("#pending-list li").count(), 2)
        for selector in ("#export", "#close-period", "#convert"):
            self.assertTrue(p.is_disabled(selector))
        self.assertTrue(all(e["travel"]["verified"] is False for e in self.model()["entries"]))
        p.locator("#pending-list li").first.get_by_text("確認", exact=True).click()
        self.assertEqual(p.input_value("[name=workDate]"), "2026-11-21")
        self.assertEqual(p.input_value("[name=toll]"), "one")
        self.assertEqual(p.input_value("[name=tollYen]"), "")
        p.click("#confirm")
        self.assertIn("確認", p.inner_text("#entry-note"))
        p.select_option("[name=fuel]", "no")
        p.select_option("[name=toll]", "none")
        p.click("#confirm")
        self.review()
        self.assertEqual(p.locator("#pending-list li").count(), 1)
        self.assertEqual(p.locator("#ready li").count(), 1)
        self.assertTrue(p.is_disabled("#convert"))
        self.fits()

    def test_recipient_lookup_preserves_unsaved_manual_fields(self):
        p = self.page
        self.client()
        self.choose()
        p.fill("[name=workDate]", "2026-12-15")
        p.click("#confirm")
        self.client("別会社", "月末")
        p.select_option("#billing-client", label="別会社")
        p.select_option("#recipient", label=CLIENT)
        p.fill("#headFields [data-key=toAddress]", "手入力の宛先")
        p.click("#from-worklog")
        self.period("2026-11-21", "2026-12-20")
        self.review()
        p.click("#convert")
        self.assertEqual(len(self.dialogs), 1)
        self.assertEqual(p.input_value("#headFields [data-key=toAddress]"), "手入力の宛先")
        self.assertTrue(p.is_hidden("#invoice-period"))

    def test_stale_source_cannot_be_saved_printed_or_confirmed(self):
        p = self.page
        self.client()
        self.choose()
        p.fill("[name=workDate]", "2026-12-20")
        p.click("#confirm")
        self.review()
        p.click("#convert")
        self.set_invoice()
        p.click("#saveInv")
        original = self.model()["draft"]
        p.click("#previewInv")
        self.assertIn("19,800", p.inner_text("#sheet"))
        p.tap('[data-date="2026-12-20"]')
        p.fill("[name=activity]", "同額の訂正")
        p.click("#confirm")
        self.assertEqual(self.model()["entries"][0]["revision"], 2)
        self.assertTrue(p.is_disabled("#printInv"))
        p.fill("#headFields [data-key=number]", "CHANGED")
        p.click("#saveInv")
        self.assertIn("日報の変更", p.inner_text("#toast"))
        self.assertEqual(self.model()["draft"], original)
        p.reload()
        p.click("#loadDraft")
        p.click("#previewInv")
        self.assertIn("日報の変更", p.inner_text("#toast"))
        p.check("#checked")
        p.click("#finalInv")
        self.assertIn("日報の変更", p.inner_text("#toast"))
        self.assertFalse(self.model().get("ledger"))

    def set_invoice(self):
        p = self.page
        p.click("#example-company")
        p.click("#saveCompany")
        p.fill("#headFields [data-key=number]", "TEST-001")
        p.fill("#headFields [data-key=due]", "2027-01-20")
        p.select_option("#basis", "out")
        p.select_option("#rounding", "floor")
        for row in p.locator("#lines fieldset").all():
            row.locator("[data-key=rate]").fill("10")
            row.locator("[data-key=category]").select_option("normal")

    def test_phone_worklog_to_invoice(self):
        self.issue_from_worklog(False)

    def test_tablet_invoice_to_worklog(self):
        self.page.set_viewport_size({"width": 820, "height": 1180})
        self.issue_from_worklog(True)

    def issue_from_worklog(self, invoice_first):
        p = self.page
        self.client(trip=True)
        self.select_days()
        p.check("[name=noTrip]")
        p.click("#confirm")
        p.click("#next")
        for day, button in [("16", "plan"), ("21", "confirm")]:
            p.tap(f'[data-date="2026-12-{day}"]')
            self.choose()
            p.select_option("[name=fuel]", "no")
            p.select_option("[name=toll]", "none")
            p.click("#" + button)
        p.reload()
        entries = self.model()["entries"]
        self.assertEqual([x["workDate"] for x in entries],
                         ["2026-11-21", "2026-12-15", "2026-12-16", "2026-12-21"])
        first, second, plan, outside = entries
        if invoice_first:
            p.select_option("#recipient", label=CLIENT)
            p.click("#from-worklog")
        else:
            p.select_option("#billing-client", label=CLIENT)
        self.period("2026-11-21", "2026-12-20")
        self.review()
        self.assertIn("36,000", p.inner_text("#subtotal"))
        self.assertIn("予定", p.inner_text("#outside"))
        self.assertIn(plan["id"], p.inner_text("#outside"))
        self.assertNotIn(outside["id"], p.inner_text("#billing-result"))
        for row, e in zip(p.locator("#line-list li").all(), entries[:2], strict=True):
            self.assertIn(e["workDate"], row.inner_text())
            self.assertIn(e["id"] + " / 版 1", row.inner_text())
        self.fits()
        # The old range produces the same amount, but different IDs.
        p.fill("[name=start]", "2026-12-01")
        p.fill("[name=end]", "2026-12-22")
        self.assertTrue(p.is_disabled("#convert"))
        self.review()
        self.assertIn("36,000", p.inner_text("#subtotal"))
        self.assertNotIn(first["id"], p.inner_text("#line-list"))
        self.assertIn(outside["id"], p.inner_text("#line-list"))
        p.click("#auto-period")
        self.review()
        p.locator("#ready li").last.get_by_text("日報を確認").click()
        self.assertEqual(p.input_value("[name=workDate]"), second["workDate"])
        p.select_option("[name=fuel]", "yes")
        p.select_option("[name=toll]", "one")
        p.select_option("[name=route]", "往復")
        for key, value in dict(origin="架空出発地", rule="実費", km="120",
                               kmPerL="12", yenPerL="170", tollYen="880", memo="非公開メモ").items():
            p.fill(f"[name={key}]", value)
        p.check("[name=verified]")
        p.click("#confirm")
        self.review()
        self.assertIn("38,580", p.inner_text("#subtotal"))
        self.assertIn("1,700", p.inner_text("#line-list"))
        self.assertIn("880", p.inner_text("#line-list"))
        p.click("#convert")
        self.assertIn("2026-11-21 〜 2026-12-20", p.inner_text("#invoice-period"))
        self.set_invoice()
        p.click("#from-worklog")
        self.review()
        p.click("#convert")
        self.assertEqual(p.input_value("#headFields [data-key=number]"), "TEST-001")
        p.click("#saveInv")
        draft = self.model()["draft"]
        self.assertEqual(draft["scope"], dict(clientId=first["clientId"], start="2026-11-21", end="2026-12-20"))
        expected = [(first["id"], 1, "2026-11-21", "18000")] + [
            (second["id"], 2, "2026-12-15", price) for price in ("18000", "1700", "880")]
        def sources(doc):
            return [(x["sourceId"], x["sourceRevision"], x["date"], x["price"]) for x in doc["lines"]]
        self.assertEqual(sources(draft), expected)
        p.reload()
        p.select_option("#billing-client", label=CLIENT)
        self.review()
        p.click("#convert")
        self.assertEqual(p.input_value("#headFields [data-key=number]"), "TEST-001")
        p.click("#previewInv")
        self.assertIn("42,438", p.inner_text("#sheet"))
        self.assertNotIn("非公開メモ", p.inner_text("#sheet"))
        self.fits()
        p.check("#checked")
        p.click("#finalInv")
        saved = self.model()
        self.assertEqual(len(saved["ledger"]), 1)
        invoice = saved["ledger"][0]
        self.assertEqual(invoice["draftId"], draft["draftId"])
        self.assertEqual(sources(invoice), expected)
        self.assertEqual((invoice["subtotal"], invoice["tax"], invoice["total"]), ("38580", "3858", "42438"))
        self.assertEqual([x.get("invoiceNo") for x in saved["entries"]], ["TEST-001", "TEST-001", None, None])
        self.assertNotIn("非公開メモ", str(invoice))
        p.reload()
        # Open the opposite entry point: both use the very same ledger.
        if invoice_first:
            p.select_option("#billing-client", label=CLIENT)
        else:
            p.select_option("#recipient", label=CLIENT)
            p.click("#from-worklog")
        self.review()
        self.assertEqual(p.locator("#line-list li").count(), 0)
        self.assertEqual(p.inner_text("#outside").count("発行済み TEST-001"), 2)
        self.assertTrue(p.is_disabled("#convert"))
        self.assertTrue(p.is_disabled("#export"))
        p.click("#loadDraft")
        self.assertEqual(p.input_value("#headFields [data-key=number]"), "TEST-001")
        p.fill("#headFields [data-key=number]", "TEST-002")
        p.check("#checked")
        p.click("#finalInv")
        self.assertIn("締めレビュー", p.inner_text("#toast"))
        self.assertEqual(self.model(), saved)
        self.assertFalse(self.dialogs)
        self.fits()
