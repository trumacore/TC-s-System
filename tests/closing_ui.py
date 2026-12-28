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
        p.click('nav a[href="#masters"]')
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
        p.click('nav a[href="#cal"]')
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
        p.click('nav a[href="#cal"]')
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
        p.click('nav a[href="#closing"]')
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
        p.click('nav a[href="#masters"]')
        p.click("#saveCompany")
        p.click('nav a[href="#closing"]')
        self.period("2027-01-05", "2027-01-20")
        p.click("#auto-period")
        self.period("2026-12-21", "2027-01-20")
        self.review()
        p.click('nav a[href="#masters"]')
        p.select_option("#masterChoice", label=CLIENT)
        p.fill("#customer [data-key=cutoff]", "月末")
        p.click("#saveCustomer")
        p.click('nav a[href="#closing"]')
        self.period("2027-01-01", "2027-01-31")
        self.assertTrue(p.is_hidden("#billing-result"))
        self.fits()

    def test_batch_unverified_travel_survives_reload(self):
        p = self.page
        self.client(trip=True)
        self.select_days()
        p.click("#save-draft")
        p.reload()
        p.click('nav a[href="#closing"]')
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
        p.click('nav a[href="#closing"]')
        self.review()
        self.assertEqual(p.locator("#pending-list li").count(), 1)
        self.assertEqual(p.locator("#ready li").count(), 1)
        self.assertTrue(p.is_disabled("#convert"))
        self.fits()

    def test_recipient_lookup_preserves_unsaved_manual_fields(self):
        p = self.page
        self.client()
        p.click('nav a[href="#cal"]')
        self.choose()
        p.fill("[name=workDate]", "2026-12-15")
        p.click("#confirm")
        self.client("別会社", "月末")
        p.click('nav a[href="#closing"]')
        p.select_option("#billing-client", label="別会社")
        p.click('nav a[href="#inv"]')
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
        p.click('nav a[href="#cal"]')
        self.choose()
        p.fill("[name=workDate]", "2026-12-20")
        p.click("#confirm")
        p.click('nav a[href="#closing"]')
        self.review()
        p.click("#convert")
        self.set_invoice()
        p.click("#saveInv")
        original = self.model()["draft"]
        p.click("#previewInv")
        self.assertIn("19,800", p.inner_text("#sheet"))
        p.click('nav a[href="#cal"]')
        p.tap('[data-date="2026-12-20"]')
        p.fill("[name=activity]", "同額の訂正")
        p.click("#confirm")
        self.assertEqual(self.model()["entries"][0]["revision"], 2)
        self.assertTrue(p.is_disabled("#printInv"))
        p.click('nav a[href="#inv"]')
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
        p.click('nav a[href="#masters"]')
        p.click("#example-company")
        p.click("#saveCompany")
        p.click('nav a[href="#inv"]')
        p.fill("#headFields [data-key=number]", "TEST-001")
        p.fill("#headFields [data-key=due]", "2027-01-20")
        p.select_option("#basis", "out")
        p.select_option("#rounding", "floor")
        for row in p.locator("#lines fieldset").all():
            row.locator("[data-key=category]").select_option("normal")

    def manual_invoice(self, stamp=False):
        p = self.page
        self.set_invoice()
        if not stamp:
            p.click('nav a[href="#masters"]')
            p.click("#removeSeal")
            p.click("#saveCompany")
        p.click('nav a[href="#inv"]')
        p.fill("#headFields [data-key=to]", CLIENT)
        for key, value in dict(date="2026-12-15", name="シーリング工事", price="18000").items():
            p.fill(f"#lines [data-key={key}]", value)

    def test_manual_invoice_no_stamp_freezes_dates_and_issuer(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 680})
        self.manual_invoice()
        p.click("#previewInv")
        self.assertIn("19,800", p.inner_text("#sheet"))
        self.assertEqual(self.model().get("ledger", []), [])
        p.check("#checked")
        p.click("#finalInv")
        original = self.model()["ledger"][0]
        self.assertEqual((original["issued"], original["lines"][0]["date"]), ("2026-12-22", "2026-12-15"))
        self.assertEqual(original["issuer"]["seal"], "")
        self.assertEqual(original["total"], "19800")
        p.click('nav a[href="#masters"]')
        p.fill("#company [data-key=name]", "別の架空会社")
        p.click("#saveCompany")
        p.reload()
        p.click('nav a[href="#inv"]')
        p.get_by_text("原本を表示", exact=True).click()
        self.assertEqual(self.model()["ledger"][0], original)
        output = p.inner_text("#sheet")
        for text in ("見本・提出不可", "2026-12-15", "2026-12-22", "試験シーリング", "19,800"):
            self.assertIn(text, output)
        self.assertNotIn("軽減", output)
        self.assertNotIn("別の架空会社", output)
        self.assertEqual(p.locator("#sheet img").count(), 0)
        self.assertTrue(p.is_hidden("#legacy-note"))
        self.fits()

    def test_review_dates_and_reset_confirmation_after_edits(self):
        p = self.page
        self.manual_invoice()
        p.fill("#lines [data-key=date]", "")
        p.click("#previewInv")
        self.assertIn("取引日", p.inner_text("#fix-line"))
        self.assertTrue(p.is_disabled("#printInv"))
        p.tap("#fix-line")
        self.assertTrue(p.is_hidden("#toast"))
        self.assertTrue(p.locator("#lines [data-key=date]").evaluate(
            "e=>e.getBoundingClientRect().top>=0 && e.getBoundingClientRect().bottom<=innerHeight"))
        p.fill("#lines [data-key=date]", "2026-12-15")
        p.locator("#lines").get_by_text("複製", exact=True).click()
        p.locator("#lines [data-key=date]").last.fill("2027-01-03")
        self.assertIn("年をまた", p.inner_text("#date-note"))
        self.assertIn("発行日より後", p.inner_text("#date-note"))
        p.click("#previewInv")
        p.check("#checked")
        p.fill("#headFields [data-key=issued]", "2027-01-04")
        self.assertNotIn("発行日より後", p.inner_text("#date-note"))
        self.assertFalse(p.is_checked("#checked"))
        self.assertTrue(p.is_disabled("#printInv"))
        p.click("#finalInv")
        self.assertEqual(self.model().get("ledger", []), [])
        p.check("#checked")
        p.click("#finalInv")
        self.assertEqual([l["date"] for l in self.model()["ledger"][0]["lines"]], ["2026-12-15", "2027-01-03"])

    def test_old_draft_tax_is_never_silently_replaced(self):
        p = self.page
        self.manual_invoice()
        p.click("#saveInv")
        data = self.model()
        data["draft"]["lines"][0]["rate"] = "7"
        p.evaluate("d=>localStorage.setItem('tcs-billing-lab-v1', JSON.stringify(d))", data)
        p.reload()
        p.click("#loadDraft")
        self.assertIn("7%", p.inner_text("#lines"))
        p.click("#plus")
        p.click("#standard-empty")
        categories = p.locator("#lines [data-key=category]")
        self.assertEqual((categories.first.input_value(), categories.last.input_value()), ("", "normal"))
        p.click("#previewInv")
        self.assertTrue(p.is_disabled("#printInv"))
        p.check("#checked")
        p.click("#finalInv")
        self.assertEqual(self.model(), data)
        self.assertIn("1行目", p.inner_text("#fix-line"))
        p.click("#fix-line")
        self.assertTrue(p.is_hidden("#toast"))
        self.assertTrue(categories.first.evaluate("e=>e===document.activeElement"))
        categories.first.select_option("normal")
        self.assertTrue(p.is_hidden("#fix-line"))
        self.assertFalse(p.is_checked("#checked"))
        p.click("#saveInv")
        self.assertEqual(self.model()["draft"]["lines"][0]["rate"], "10")

    def test_bulk_standard_preserves_manual_reduced_and_worklog_dates(self):
        p = self.page
        self.client()
        self.select_days()
        p.click("#confirm")
        p.click('nav a[href="#closing"]')
        self.review()
        p.click("#convert")
        self.assertEqual(p.locator("#lines [value=reduced]").count(), 0)
        p.click("#plus")
        row = p.locator("#lines fieldset").last
        for k, v in dict(date="2026-12-21", name="軽減対象品", price="100").items():
            row.locator(f"[data-key={k}]").fill(v)
        row.locator("[data-key=category]").select_option("reduced")
        self.assertIn("取込期間外", p.inner_text("#date-note"))
        row.locator("[data-key=date]").fill("2026-12-15")
        p.click("#standard-empty")
        self.assertTrue(p.is_hidden("#date-note"))
        p.select_option("#basis", "out")
        p.select_option("#rounding", "floor")
        p.click("#saveInv")
        lines = self.model()["draft"]["lines"]
        self.assertEqual([(x["date"], x["rate"], x["category"]) for x in lines], [
            ("2026-11-21", "10", "normal"), ("2026-12-15", "10", "normal"), ("2026-12-15", "8", "reduced")])
        p.click("#previewInv")
        self.assertIn("39,708", p.inner_text("#sheet"))
        self.assertIn("8%※", p.inner_text("#sheet"))
        self.fits()

    def test_unverified_number_never_saves_or_issues(self):
        p = self.page
        self.manual_invoice()
        saved = self.model()
        p.check("#checked")
        p.click('nav a[href="#masters"]')
        p.fill("#company [data-key=reg]", "T0000000000001")
        self.assertFalse(p.is_checked("#checked"))
        p.click("#saveCompany")
        self.assertIn("見本番号", p.inner_text("#toast"))
        p.click('nav a[href="#inv"]')
        p.check("#checked")
        p.click("#finalInv")
        self.assertEqual(self.model(), saved)
        p.click('nav a[href="#masters"]')
        p.click("#sample-reg")
        p.click("#saveCompany")
        self.assertEqual(self.model()["company"], saved["company"])
        self.assertFalse(p.is_checked("#checked"))
        self.assertFalse(self.errors)

    def test_old_trial_and_new_snapshot_survive_restore_together(self):
        import json
        p = self.page
        self.manual_invoice(stamp=True)
        p.check("#checked")
        p.click("#finalInv")
        data = self.model()
        # Reproduce the v1 envelope and amounts accepted before the rate check.
        old = data["ledger"][0]
        old.update(schema="fortress.issued.v1", total="19260", tax="1260", number="OLD-7")
        old["lines"][0]["rate"] = "7"
        old["groups"][0].update(rate="7", tax="1260")
        del data["draft"]
        backup = {"schema": "tcs.billing.lab.v1", "model": data}
        p.evaluate("localStorage.clear()")
        p.reload()
        p.click('nav a[href="#masters"]')
        with p.expect_navigation():
            p.set_input_files("#restore", {"name": "test.json", "mimeType": "application/json",
                                          "buffer": json.dumps(backup).encode()})
        p.click('nav a[href="#inv"]')
        p.get_by_text("原本を表示", exact=True).click()
        self.assertTrue(p.is_visible("#legacy-note"))
        self.assertIn("19,260", p.inner_text("#sheet"))
        self.assertIn("7%", p.inner_text("#sheet"))
        p.click("#blank")
        self.accept = True
        self.manual_invoice()
        p.check("#checked")
        p.click("#finalInv")
        p.reload()
        first, second = self.model()["ledger"]
        self.assertEqual(first, {**old, "cancelled": False})
        self.assertEqual((second["schema"], second["total"]), ("fortress.issued.v2", "19800"))
        self.assertFalse(self.errors)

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
            p.click('nav a[href="#inv"]')
            p.select_option("#recipient", label=CLIENT)
            p.click("#from-worklog")
        else:
            p.click('nav a[href="#closing"]')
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
        p.click('nav a[href="#closing"]')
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
        p.click('nav a[href="#closing"]')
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
            p.click('nav a[href="#closing"]')
            p.select_option("#billing-client", label=CLIENT)
        else:
            p.click('nav a[href="#inv"]')
            p.select_option("#recipient", label=CLIENT)
            p.click("#from-worklog")
        self.review()
        self.assertEqual(p.locator("#line-list li").count(), 0)
        self.assertEqual(p.inner_text("#outside").count("発行済み TEST-001"), 2)
        self.assertTrue(p.is_disabled("#convert"))
        self.assertTrue(p.is_disabled("#export"))
        p.click('nav a[href="#inv"]')
        p.click("#loadDraft")
        self.assertEqual(p.input_value("#headFields [data-key=number]"), "TEST-001")
        p.fill("#headFields [data-key=number]", "TEST-002")
        p.check("#checked")
        p.click("#finalInv")
        self.assertIn("締めレビュー", p.inner_text("#toast"))
        self.assertEqual(self.model(), saved)
        self.assertFalse(self.dialogs)
        self.fits()

    def test_navigation_keeps_unfinished_forms_and_explains_blocked_closing(self):
        p = self.page
        p.fill("#entry [name=client]", "架空入力中")
        p.fill("[name=activity]", "まだ保存しない")
        p.tap('nav a[href="#inv"]')
        p.fill("#headFields [data-key=to]", "架空の宛先 御中")
        p.tap('nav a[href="#masters"]')
        p.fill("#customer [data-key=label]", "登録途中")
        p.tap('nav a[href="#closing"]')
        self.review()
        self.assertIn("入力中の日報", p.inner_text("#billing-note"))
        self.assertTrue(p.is_disabled("#convert"))
        p.tap("#resume-entry")
        self.assertTrue(p.is_visible("#entry"))
        self.assertEqual(p.input_value("[name=activity]"), "まだ保存しない")
        p.tap('nav a[href="#masters"]')
        self.assertEqual(p.input_value("#customer [data-key=label]"), "登録途中")
        p.tap('nav a[href="#inv"]')
        self.assertEqual(p.input_value("#headFields [data-key=to]"), "架空の宛先 御中")
        self.assertFalse(self.dialogs)
        self.assertIsNone(self.model())
        p.tap('nav a[href="#cal"]')
        p.tap("#cancel")  # dismiss discard
        self.assertEqual(p.input_value("[name=activity]"), "まだ保存しない")
        self.accept = True
        p.tap("#cancel")
        self.assertEqual(p.input_value("[name=activity]"), "")
        self.assertIsNone(self.model())
        self.assertFalse(self.errors)

    def test_one_screen_at_a_time_history_and_no_horizontal_overflow(self):
        p = self.page
        for width in (320, 393, 820):
            p.set_viewport_size({"width": width, "height": 750})
            for screen in ("cal", "closing", "masters", "quote", "inv"):
                p.tap(f'nav a[href="#{screen}"]')
                self.assertEqual(p.locator("nav [aria-current=page]").all_text_contents(),
                                 [p.inner_text(f'nav a[href="#{screen}"]')])
                self.assertEqual(p.evaluate("""[...new Set([...document.querySelectorAll('[data-screen]')]
                    .filter(el=>el.getClientRects().length).map(el=>el.dataset.screen))]"""), [screen])
                self.fits()
                p.evaluate("window.scrollTo(0,document.body.scrollHeight)")
                self.assertGreaterEqual(p.locator("nav").bounding_box()["y"], -1)
        p.go_back()
        p.wait_for_selector("#quote")
        p.go_forward()
        p.wait_for_selector("#inv")
        p.tap('#inv a[href="#ledger-title"]')
        p.reload()
        self.assertTrue(p.is_visible("#ledger-title"))
        self.assertTrue(p.is_hidden("#cal"))
        p.evaluate("location.hash='#unknown'")
        p.wait_for_selector("#cal")
        self.assertIsNone(self.model())
        self.assertFalse(self.errors)

    def test_hide_other_print_targets_and_invalidate_obsolete_closing(self):
        p = self.page
        self.manual_invoice()
        p.click("#previewInv")
        self.assertIn("19,800", p.inner_text("#sheet"))
        p.click('nav a[href="#quote"]')
        p.click("#demo-quote")
        self.assertIn("178,860", p.inner_text("#proof"))
        self.assertTrue(p.is_hidden("#sheet"))
        p.evaluate("window.print=()=>window.printAsked=true")
        p.click("#proof-print")
        p.wait_for_function("window.printAsked")
        p.emulate_media(media="print")
        self.assertTrue(p.is_hidden("#sheet"))
        self.assertTrue(p.is_visible("#proof"))
        p.emulate_media(media="screen")
        p.click('nav a[href="#inv"]')
        p.emulate_media(media="print")
        self.assertTrue(p.is_hidden("#proof"))
        self.assertTrue(p.is_visible("#sheet"))
        p.emulate_media(media="screen")
        p.click('nav a[href="#cal"]')
        p.click("#sample")
        p.click('nav a[href="#closing"]')
        self.review()
        self.assertTrue(p.is_visible("#billing-result"))
        p.click('nav a[href="#cal"]')
        p.fill("[name=activity]", "追加作業")
        p.click('nav a[href="#closing"]')
        self.assertTrue(p.is_hidden("#billing-result"))
        self.assertTrue(p.is_disabled("#convert"))
        self.assertTrue(p.is_disabled("#export"))
        self.assertFalse(self.errors)
