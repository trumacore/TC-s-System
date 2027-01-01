"""Start with the published app, then use its update button or a real .tcs file."""
import re

from playwright.sync_api import expect

import backup_ui
import estimate_ui
import invoices_ui
from output_update_ui import HTML_TYPE, UPDATE_URL, historical_html
from quantity_ui import BrowserCase, HTML


class PublishedUpgrade(BrowserCase):
    for method in ("inv", "file", "manual", "fill_header", "issue_invoice", "seed", "log", "form",
                   "width", "do", "save", "record"):
        locals()[method] = getattr(invoices_ui.NativeInvoice, method)
    for method in ("raw", "other_page", "pack", "start_safe", "safe", "wait_safe", "save_file",
                   "check", "inspect", "unlock", "accept_restore", "blocked_estimate", "output",
                   "act", "create", "fill", "field_in", "issue", "preview"):
        locals()[method] = getattr(backup_ui.FullBackup, method)
    del method

    @classmethod
    def setUpClass(cls):
        cls.initial_html = historical_html(
            "app-0.9.26", "517c5789fadbb5b3f4ebdeaae917d48ddaf33844",
            "c1806fee9ac09a0d4e23a162d6c0dc26cf92771e")
        super().setUpClass()

    def setUp(self):
        super().setUp()
        expect(self.page.locator("footer")).to_contain_text("APP 0.9.26")

    def upgrade(self):
        # Serve both fetch and navigation on the same origin. Other tabs stay on the old build.
        p = self.page
        p.route(UPDATE_URL, lambda r: r.fulfill(body=HTML, content_type=HTML_TYPE))
        p.locator("#app-update").click()
        expect(p).to_have_url(re.compile(r"^https://audit\.invalid/\?_tc_update=\d+$"))
        self.ready()
        expect(p.locator("footer")).not_to_contain_text("APP 0.9.26")

    def test_bankless_original_reprints_and_matching_draft_requires_review(self):
        p = self.page
        self.manual()
        self.inv("edit")
        p.fill("#invoice-desk [name=bank]", "")
        self.inv("preview")
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        original = self.file()
        self.inv("close")
        self.manual(number="INV-2")
        self.inv("edit")
        p.fill("#invoice-desk [name=bank]", "")
        self.inv("keep")
        expect(p.locator("#inv-save-state")).to_have_text("下書き保存済み")
        self.inv("close")
        old = self.pack()
        before = self.raw("tcs-output")
        self.upgrade()
        self.assertEqual(self.raw("tcs-output"), before)
        self.output()
        p.tap("[data-action=invoice-list]")
        self.inv("original")
        self.assertEqual(self.file(), original)
        self.inv("close")
        p.tap("[data-action=invoice-drafts]")
        self.inv("resume")
        self.inv("preview")
        expect(p.locator("[data-inv=issue]")).to_have_count(0)
        self.inv("bank")
        p.fill("#invoice-desk [name=bank]", "今回の試験口座")
        self.inv("preview")
        expect(p.locator("#inv-overlap")).to_contain_text("INV-1")
        p.check("#invoice-desk [name=checked]")
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("チェック")
        self.assertEqual(self.raw("tcs-output"), before)
        p.select_option("#inv-overlap [name=separateReason]", "site")
        p.check("#inv-overlap [name=separate]")
        self.issue_invoice()
        revised = self.file()
        self.assertIn("今回の試験口座", revised)
        self.assertNotIn("別現場", revised)
        self.inv("close")
        after = self.raw("tcs-output")
        journal, = after["documents"]
        self.assertEqual((journal["version"], journal["reviewFrom"]), (4, 1))
        self.assertEqual(journal["events"][1]["separate"]["numbers"], ["INV-1"])
        self.start_safe("restore")
        self.unlock(old)
        expect(p.locator("#safe-dialog")).to_contain_text("請求原本や取消記録")
        expect(p.locator("[data-safe=apply]")).to_have_count(0)
        self.safe("close")
        self.assertEqual(self.raw("tcs-output"), after)
        saved = self.pack()
        self.page = self.other_page(tablet=True)
        self.inspect(saved)
        self.accept_restore()
        self.assertEqual(self.raw()["documents"], after["documents"])
        self.output()
        self.page.tap("[data-action=invoice-list]")
        for number, expected in [("INV-1", original), ("INV-2", revised)]:
            self.page.locator("[data-inv=original]").filter(has_text=number).tap()
            self.assertEqual(self.file(), expected)
            self.inv("list")

    def test_old_tab_cannot_commit_over_new_review_log(self):
        old = self.other_page()
        expect(old.locator("footer")).to_contain_text("APP 0.9.26")
        self.manual(old, number="OLD")
        self.upgrade()
        self.manual()
        self.issue_invoice()
        self.inv("close")
        self.manual(number="INV-2")
        self.page.check("#inv-overlap [name=separate]")
        self.issue_invoice()
        before = self.raw("tcs-output")
        journal, = before["documents"]
        self.assertEqual((journal["version"], len(journal["events"])), (4, 2))
        self.inv("issue", old)
        expect(old.locator("#invoice-desk [role=alert]")).to_contain_text("台帳")
        expect(old.locator("[data-inv=print]")).to_have_count(0)
        self.assertEqual(self.raw("tcs-output"), before)

    def test_worklog_draft_from_old_backup_adjust_issue_restore_and_cancel(self):
        self.seed()
        self.do("add")
        self.page.select_option("#wl-form [name=kind]", "contractWork")
        self.save()
        self.do("review")
        self.do("invoice")
        self.page.tap("[data-bill=create]")
        self.fill_header()
        self.inv("keep")
        expect(self.page.locator("#inv-save-state")).to_have_text("下書き保存済み")
        self.inv("close")
        self.do("close")
        before = self.record()
        self.assertEqual(before["version"], 3)
        old = self.pack()
        self.page = p = self.other_page(tablet=True)
        self.inspect(old)
        self.accept_restore()
        self.assertEqual(self.record("tcs-recovered"), before)
        self.output()
        p.tap("[data-action=invoice-drafts]")
        self.inv("resume")
        labor = p.locator("details[data-daily]").first
        labor.locator("summary").tap()
        labor.locator("[name=price]").fill("18700")
        toll = p.locator("details[data-daily]").filter(has_text="ETC")
        toll.locator("summary").tap()
        toll.locator("[data-inv=omit-row]").tap()
        self.inv("preview")
        expect(p.locator("#inv-changes summary")).to_contain_text("¥18,885 → ¥18,700")
        p.check("#invoice-desk [name=checked]")
        p.check("#invoice-desk [name=reconcile]")
        self.issue_invoice()
        html = self.file()
        self.assertIn("20,570", html)
        for token in ("ETC", "PRIVATE", "18,005", "自社請負"):
            self.assertNotIn(token, html)
        self.inv("close")
        issued = self.record("tcs-recovered")
        self.assertEqual(issued["entries"], before["entries"])
        self.assertEqual(len(issued["billed"]), 1)
        data = self.pack()
        self.page = p = self.other_page(tablet=True)
        self.inspect(data)
        self.accept_restore()
        self.assertEqual(self.record("tcs-recovered"), issued)
        self.output()
        p.tap("[data-action=invoice-list]")
        self.inv("original")
        self.assertEqual(self.file(), html)
        p.locator("#invoice-desk summary").filter(has_text="この発行を取り消す").tap()
        p.fill("#invoice-desk [name=reason]", "架空の訂正")
        self.inv("void")
        expect(p.locator("#invoice-desk")).to_contain_text("取消済み")
        canceled = self.record("tcs-recovered")
        self.assertEqual(canceled["entries"], before["entries"])
        self.assertEqual(canceled["billed"], [])
        self.inv("close")
        self.start_safe("restore")
        self.unlock(data)
        expect(p.locator("#safe-dialog")).to_contain_text("請求原本や取消記録")
        expect(p.locator("[data-safe=apply]")).to_have_count(0)
        self.assertEqual(self.record("tcs-recovered"), canceled)

    def test_issued_estimate_survives_upgrade_and_rejects_its_old_draft(self):
        self.output()
        self.create()
        self.act("save")
        draft = self.pack()
        estimate_ui.Estimates.reopen(self)
        original = self.issue()
        before = self.raw("tcs-output")
        self.upgrade()
        self.blocked_estimate(draft, "下書きに戻る", "−¥33,000")
        self.safe("close")
        self.assertEqual(self.raw("tcs-output"), before)
        self.assertEqual(self.raw()["meta"], [])
        estimate_ui.Estimates.reopen(self)
        self.assertEqual(self.preview(), original)
