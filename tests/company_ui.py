"""Loopback only. Two independent cookie jars and IndexedDB profiles, no real company data."""
import os
import secrets
import subprocess
import tempfile
from pathlib import Path

import invoices_ui
from playwright.sync_api import expect
from quantity_ui import BrowserCase


class CompanySync(BrowserCase):
    for method in ("inv", "fill_header", "manual", "issue_invoice", "file"):
        locals()[method] = getattr(invoices_ui.NativeInvoice, method)
    del method

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.password = secrets.token_urlsafe(24)
        env = dict(os.environ, TCS_LAB_HOME=folder.name, TCS_PORT="0", TCS_OWNER_PASSWORD=self.password)
        process = subprocess.Popen(["node", "company/server.mjs"], cwd=Path(__file__).resolve().parents[1],
                                   stdout=subprocess.PIPE, text=True, env=env)
        self.addCleanup(process.stdout.close)
        self.addCleanup(process.wait, timeout=10)
        self.addCleanup(process.terminate)
        self.url = process.stdout.readline().strip()
        self.assertTrue(self.url.startswith("http://127.0.0.1:"))
        self.errors, self.dialogs, self.accept = [], [], True
        self.page = self.device(320)

    def device(self, width):
        ctx = self.browser.new_context(viewport={"width": width, "height": 800},
                                       is_mobile=True, has_touch=True, locale="ja-JP")
        self.addCleanup(ctx.close)
        p = ctx.new_page()
        p.set_default_timeout(10000)
        p.on("pageerror", lambda e: self.errors.append(str(e)))
        p.on("dialog", self.confirm)
        p.goto(self.url)
        expect(p.locator("#signin")).to_be_visible()
        expect(p.locator("#main")).to_have_count(0)
        self.login(p)
        return p

    def login(self, p):
        p.fill("#signin input", self.password)
        p.tap("#signin button")
        expect(p.locator("#status")).to_contain_text("共有版", timeout=10000)
        expect(p.locator("#settings")).to_be_enabled()

    def create(self, p, name):
        p.locator("[data-action=create]").first.tap()
        p.fill("#project-name", name)
        p.tap("#project-form button[type=submit]")
        expect(p.locator(".project-name")).to_have_text(name, timeout=10000)

    def test_owner_login_and_logout_isolated_from_public_storage(self):
        p = self.page
        self.assertTrue(p.evaluate("document.documentElement.scrollWidth<=innerWidth+1"))
        self.assertEqual(p.evaluate("document.cookie"), "")
        p.tap("#settings")
        expect(p.locator("#company-panel")).to_be_visible()
        expect(p.locator("[data-backup=restore]")).to_be_visible()
        self.assertTrue(p.evaluate("document.documentElement.scrollWidth<=innerWidth+1"))
        self.assertEqual(p.evaluate("indexedDB.databases().then(rows=>rows.map(x=>x.name))"), ["tcs-company-pending"])
        p.tap("#company-logout")
        expect(p.locator("#signin")).to_be_visible()
        p.reload()
        expect(p.locator("#main")).to_have_count(0)

    def test_two_devices_see_one_invoice_and_stale_confirmation_is_held(self):
        p, other = self.page, self.device(820)
        self.manual(p, "INV-SHARED")
        self.manual(other, "INV-SHARED")
        self.issue_invoice()
        expect(p.locator("#invoice-desk")).to_contain_text("共有台帳に原本を保存")
        self.inv("issue", other)
        expect(other.locator("#invoice-desk [role=alert]")).to_contain_text("共有版")
        expect(other.locator("[data-inv=save]")).to_have_count(0)
        other.reload()
        expect(other.locator("#status")).to_contain_text("第1版")
        other.tap("#nav [data-view=output]")
        other.tap("[data-action=invoice-list]")
        expect(other.locator("[data-inv=original]")).to_have_count(1)
        expect(other.locator("[data-inv=original]")).to_contain_text("INV-SHARED")
        self.inv("original", other)
        expect(other.frame_locator("#invoice-desk iframe").locator(".grand")).to_contain_text("30,800")

    def test_offline_edit_survives_tab_reload_and_only_syncs_after_reconnect(self):
        p = self.page
        # Serve login + reads after a restart, but keep the write path down.
        # A foreground event alone must not report a successful upload.
        ctx = p.context
        ctx.route("**/commit", lambda route: route.abort())
        p.context.set_offline(True)
        self.create(p, "未送信の架空現場")
        expect(p.locator("#status")).to_contain_text("未送信")
        other = self.device(820)
        expect(other.locator("#main")).not_to_contain_text("未送信の架空現場")
        p.close()
        p = self.page = ctx.new_page()
        p.on("pageerror", lambda e: self.errors.append(str(e)))
        p.on("dialog", self.confirm)
        p.context.set_offline(False)
        p.goto(self.url)
        expect(p.locator("#status")).to_contain_text("未送信")
        expect(p.locator(".project-name")).to_have_text("未送信の架空現場")
        other.reload()
        expect(other.locator("#status")).to_contain_text("共有版 第0版")
        expect(other.locator("#main")).not_to_contain_text("未送信の架空現場")
        ctx.unroute("**/commit")
        p.tap("#settings")
        p.tap("#company-sync")
        expect(p.locator("#status")).to_contain_text("第1版", timeout=10000)
        other.reload()
        expect(other.locator(".project-name")).to_have_text("未送信の架空現場")

    def test_online_restart_resumes_a_pending_edit_exactly_once(self):
        p = self.page
        ctx = p.context
        ctx.set_offline(True)
        self.create(p, "通信復帰の検証")
        expect(p.locator("#status")).to_contain_text("未送信")
        p.close()
        ctx.set_offline(False)
        p = self.page = ctx.new_page()
        p.on("pageerror", lambda e: self.errors.append(str(e)))
        p.goto(self.url)
        expect(p.locator("#status")).to_contain_text("共有版 第1版", timeout=10000)
        expect(p.locator(".project-name")).to_have_text("通信復帰の検証")
        p.reload()
        expect(p.locator("#status")).to_contain_text("共有版 第1版")
        other = self.device(820)
        expect(other.locator(".project-name")).to_have_text("通信復帰の検証")

    def test_daily_work_from_phone_shared_with_tablet_then_locked_back_on_phone(self):
        phone = self.page
        phone.tap("[data-action=worklog]")
        phone.tap("[data-wl=add]")
        form = phone.locator("#wl-form")
        form.locator("[name=workDate]").fill("2026-12-20")
        form.locator("[name=formal]").fill("架空工業")
        form.locator("[name=rate]").fill("18000")
        form.locator("[name=remember]").check()
        form.locator("[name=cutoff]").select_option("20")
        form.locator("[name=siteLabel]").fill("試験現場")
        form.locator("[type=submit]").tap()
        expect(phone.locator("#worklog [role=status]")).to_contain_text("保存しました")
        tab = self.page = self.device(820)
        tab.tap("#nav [data-view=output]")
        tab.tap("[data-action=invoice-review]")
        tab.fill("#worklog [name=month]", "2026-12")
        expect(tab.locator("#wl-summary")).to_contain_text("18,000")
        tab.tap("[data-wl=none]")
        expect(tab.locator("[data-wl=none]")).to_have_count(0)
        tab.tap("[data-wl=invoice]")
        tab.tap("[data-bill=create]")
        self.fill_header(number="SHARED-DAY")
        self.inv("preview")
        tab.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        phone.reload()
        expect(phone.locator("#status")).to_contain_text("共有版")
        phone.tap("#nav [data-view=output]")
        phone.tap("[data-action=invoice-review]")
        phone.fill("#worklog [name=month]", "2026-12")
        expect(phone.locator("#wl-lines")).to_contain_text("SHARED-DAY")
        expect(phone.locator("#wl-summary")).to_contain_text("集計 0件")
        expect(phone.locator("[data-wl=invoice]")).to_have_count(0)

    def test_fork_preserves_unsent_copy_without_overwriting_remote(self):
        p, other = self.page, self.device(820)
        p.context.set_offline(True)
        self.create(p, "端末の変更")
        self.create(other, "共有の変更")
        p.context.set_offline(False)
        expect(p.locator("#status")).to_contain_text("更新あり", timeout=10000)
        p.tap("#settings")
        p.tap("#company-hold")
        expect(p.locator(".project-name")).to_have_text("共有の変更")
        p.tap("#settings")
        p.tap("[data-archive]")
        expect(p.locator("#safe-dialog")).to_be_visible()
        p.fill("#safe-password", "synthetic-copy-2026")
        p.fill("#safe-repeat", "synthetic-copy-2026")
        p.tap("[data-safe=prepare]")
        expect(p.locator("#safe-dialog")).to_contain_text("暗号化したファイルを作成しました")
        other.reload()
        expect(other.locator(".project-name")).to_have_text("共有の変更")

    def test_no_offline_issue_and_no_retry_when_reply_is_lost(self):
        p = self.page
        self.manual(number="INV-UNCERTAIN")
        p.context.set_offline(True)
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("オンライン")
        p.context.set_offline(False)
        requests = []

        def lose_reply(route):
            requests.append(route.fetch().status)
            route.abort()

        p.route("**/commit", lose_reply)
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("未確認")
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("再発行せず")
        self.assertEqual(requests, [200])
        p.reload()
        expect(p.locator("#status")).to_contain_text("第1版")
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-list]")
        expect(p.locator("[data-inv=original]")).to_have_count(1)
        expect(p.locator("[data-inv=original]")).to_contain_text("INV-UNCERTAIN")
