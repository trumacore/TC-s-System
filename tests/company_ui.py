"""Loopback only. Two independent cookie jars and IndexedDB profiles, no real company data."""
import os
import secrets
import ssl
import subprocess
import tempfile
from http.client import HTTPSConnection
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import invoices_ui
from playwright.sync_api import expect, sync_playwright
from quantity_ui import BrowserCase


class CompanyCase(BrowserCase):
    automatic = False
    tls = None
    for method in ("inv", "fill_header", "manual", "issue_invoice", "file"):
        locals()[method] = getattr(invoices_ui.NativeInvoice, method)
    del method

    def setUp(self):
        self.password = secrets.token_urlsafe(24)
        self.recovery = secrets.token_urlsafe(24)
        self.serve(self.automatic)
        self.errors, self.dialogs, self.accept = [], [], True
        self.page = self.device(320)

    def serve(self, automatic):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = {k: v for k, v in os.environ.items() if not k.startswith("TCS_")}
        env.update(TCS_LAB_HOME=folder.name, TCS_PORT="0", TCS_OWNER_PASSWORD=self.password)
        cmd = ["node", "company/server.mjs"]
        if self.tls:
            cmd.append("--https")
            env.update(TCS_HTTPS_IP="127.0.0.1", TCS_HTTPS_KEY=str(self.tls / "test.key"),
                       TCS_HTTPS_CERT=str(self.tls / "test.pem"))
        root = Path(__file__).resolve().parents[1]
        checkpoint = subprocess.check_output([*cmd, "--init"], cwd=root, text=True, env=env).strip()
        self.assertRegex(checkpoint, r"^[0-9a-f-]{36}:0:-$")
        del env["TCS_OWNER_PASSWORD"]
        env["TCS_EXPECTED_LEDGER"] = checkpoint
        if automatic:
            self.copies = Path(folder.name) / "copies"
            self.copies.mkdir(mode=0o700)
            env.update(TCS_BACKUP_DIR=str(self.copies), TCS_BACKUP_PASSWORD=self.recovery)
        process = subprocess.Popen(cmd, cwd=root,
                                   stdout=subprocess.PIPE, text=True, env=env)
        self.addCleanup(process.stdout.close)
        self.addCleanup(process.wait, timeout=10)
        self.addCleanup(process.terminate)
        self.url = process.stdout.readline().strip()
        if self.tls:
            self.assertRegex(self.url, r"^https://127\.0\.0\.1:\d+$")
            # Verify the actual chain and SAN before the disposable browser visits this origin.
            ctx = ssl.create_default_context(cafile=str(self.tls / "test.pem"))
            conn = HTTPSConnection("127.0.0.1", urlsplit(self.url).port, context=ctx, timeout=5)
            try:
                conn.request("GET", "/")
                self.assertEqual(conn.getresponse().status, 200)
            finally:
                conn.close()
        else:
            self.assertTrue(self.url.startswith("http://127.0.0.1:"))

    def device(self, width):
        webkit_fixture = bool(self.tls and self.browser_name == "webkit")
        ctx = self.browser.new_context(viewport={"width": width, "height": 800}, is_mobile=True,
                                       has_touch=True, locale="ja-JP", ignore_https_errors=webkit_fixture)
        self.addCleanup(ctx.close)
        if webkit_fixture:
            # WebKit has no Chromium SPKI flag. Scope the exception to this verified loopback origin.
            origin = self.url + "/"
            ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin) else r.abort())
        p = ctx.new_page()
        p.set_default_timeout(10000)
        p.on("pageerror", lambda e: self.errors.append(str(e)))
        p.on("dialog", self.confirm)
        p.goto(self.url)
        expect(p.locator("#signin")).to_be_visible()
        expect(p.locator("#main")).to_have_count(0)
        if self.tls:
            expect(p.locator("#endpoint")).to_have_text(self.url)
            self.assertTrue(p.evaluate("isSecureContext && !!crypto.subtle && location.protocol === 'https:'"))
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


class CompanySync(CompanyCase):
    def test_owner_login_and_logout_isolated_from_public_storage(self):
        p = self.page
        self.assertTrue(p.evaluate("document.documentElement.scrollWidth<=innerWidth+1"))
        self.assertEqual(p.evaluate("document.cookie"), "")
        p.tap("#settings")
        expect(p.locator("#company-panel")).to_be_visible()
        expect(p.locator("#company-backup-state")).to_contain_text("未設定")
        expect(p.locator("#company-backup-download")).to_be_hidden()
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
        endpoint = self.url + "/commit"
        blocked, replies = [], []

        def interrupt(route):
            blocked.append(route.request.method)
            route.abort("internetdisconnected")

        ctx.on("response", lambda r: replies.append(r.status) if r.url == endpoint else None)
        ctx.route(endpoint, interrupt)
        p.context.set_offline(True)
        self.create(p, "未送信の架空現場")
        expect(p.locator("#status")).to_contain_text("未送信")
        other = self.device(820)
        expect(other.locator("#main")).not_to_contain_text("未送信の架空現場")
        p.close()
        ctx.set_offline(False)
        p = self.page = ctx.new_page()
        p.on("pageerror", lambda e: self.errors.append(str(e)))
        p.on("dialog", self.confirm)
        # Enforce the write outage on the new page itself after the network
        # transition and observe an actual failed POST before checking the UI.
        p.route(endpoint, interrupt)
        blocked.clear()
        with p.expect_event("requestfailed", lambda r: r.url == endpoint and r.method == "POST", timeout=10000):
            p.goto(self.url)
        self.assertIn("POST", blocked)
        expect(p.locator("#status")).to_contain_text("未送信")
        expect(p.locator(".project-name")).to_have_text("未送信の架空現場")
        other.reload()
        expect(other.locator("#status")).to_contain_text("共有版 第0版")
        expect(other.locator("#main")).not_to_contain_text("未送信の架空現場")
        self.assertEqual(replies, [])
        p.unroute(endpoint, interrupt)
        ctx.unroute(endpoint, interrupt)
        p.tap("#settings")
        p.tap("#company-sync")
        expect(p.locator("#status")).to_contain_text("第1版", timeout=10000)
        self.assertIn(200, replies)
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


class CompanyBackups(CompanyCase):
    automatic = True

    def test_verified_copy_recovers_invoice_on_a_new_tablet(self):
        phone = self.page
        self.manual(number="ARCHIVE-1")
        self.issue_invoice()
        original = self.file()
        self.inv("close")
        phone.tap("#settings")
        expect(phone.locator("#company-backup-state")).to_contain_text("照合済み　第1版", timeout=15000)
        self.assertTrue(phone.evaluate("document.documentElement.scrollWidth<=innerWidth+1"))
        self.assertNotIn(self.recovery, phone.content())
        with phone.expect_download() as capture:
            phone.tap("#company-backup-download")
        data = capture.value.path().read_bytes()
        self.assertTrue(capture.value.suggested_filename.endswith(".tcs"))
        self.assertTrue(data.startswith(b"TCSB0001"))
        self.assertEqual(data, next(self.copies.glob("*.tcs")).read_bytes())
        self.serve(False)
        tab = self.page = self.device(820)
        tab.tap("#settings")
        tab.tap("[data-backup=restore]")
        tab.set_input_files("#safe-file", {"name": "test.tcs", "mimeType": "application/octet-stream",
                                          "buffer": data})
        tab.fill("#safe-password", self.recovery)
        tab.tap("[data-safe=prepare]")
        expect(tab.locator("#safe-dialog")).to_contain_text("請求原本・取消履歴")
        tab.tap("[data-safe=apply]")
        expect(tab.locator("#safe-dialog")).to_have_count(0)
        expect(tab.locator("#status")).to_contain_text("第1版")
        tab.reload()
        expect(tab.locator("#status")).to_contain_text("第1版")
        tab.tap("#nav [data-view=output]")
        tab.tap("[data-action=invoice-list]")
        expect(tab.locator("[data-inv=original]")).to_have_count(1)
        self.inv("original")
        self.assertEqual(original, self.file())

    def test_offline_data_is_not_claimed_as_backed_up(self):
        p = self.page
        p.context.set_offline(True)
        self.create(p, "未送信のテスト")
        p.tap("#settings")
        expect(p.locator("#company-backup-state")).to_contain_text("未送信分は含まれません")
        expect(p.locator("#company-backup-download")).to_be_hidden()
        self.assertEqual(list(self.copies.iterdir()), [])
        p.context.set_offline(False)
        p.tap("#company-sync")
        expect(p.locator("#company-state")).to_contain_text("第1版")
        expect(p.locator("#company-backup-state")).to_contain_text("照合済み　第1版", timeout=15000)
        expect(p.locator("#company-backup-download")).to_be_visible()
        self.assertEqual(len(list(self.copies.glob("*.tcs"))), 1)

    def test_missing_backup_destination_does_not_turn_an_issue_into_a_failure(self):
        p = self.page
        self.manual(number="ARCHIVE-2")
        moved = self.copies.rename(self.copies.with_name("removed"))
        self.issue_invoice()
        self.inv("close")
        p.tap("#settings")
        expect(p.locator("#company-backup-state")).to_contain_text("保存先を確認", timeout=10000)
        expect(p.locator("#company-backup-download")).to_be_hidden()
        expect(p.locator("#company-state")).to_contain_text("共有版 第1版")
        moved.rename(self.copies)
        p.tap("#company-backup-check")
        expect(p.locator("#company-backup-state")).to_contain_text("照合済み　第1版", timeout=15000)
        p.reload()
        expect(p.locator("#status")).to_contain_text("第1版")
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-list]")
        expect(p.locator("[data-inv=original]")).to_have_count(1)


class CompanyHTTPS(CompanyCase):
    automatic = True

    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.tls = Path(folder.name)
        pin = subprocess.check_output(["node", str(Path(__file__).with_name("company-cert.mjs")), folder.name],
                                      text=True).strip()
        if cls.browser_name != "chromium":
            return super().setUpClass()
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                         args=["--ignore-certificate-errors-spki-list=" + pin])
        cls.addClassCleanup(cls.browser.close)

    def test_pairing_and_logout_on_independent_profiles(self):
        phone, tablet = self.page, self.device(820)
        endpoints = []
        for p in (phone, tablet):
            cookies = p.context.cookies(self.url)
            self.assertEqual(len(cookies), 1)
            cookie = cookies[0]
            self.assertEqual(cookie["name"], "__Host-tcs_owner")
            self.assertTrue(cookie["secure"] and cookie["httpOnly"])
            self.assertEqual(cookie["sameSite"], "Strict")
            self.assertEqual(p.evaluate("document.cookie"), "")
            p.tap("#settings")
            endpoints.append(p.locator("#company-endpoint").inner_text())
            self.assertTrue(p.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
        self.assertEqual(endpoints[0], endpoints[1])
        self.assertTrue(endpoints[0].startswith(self.url))
        self.assertRegex(endpoints[0], r"共有先 [0-9a-f]{8}$")
        phone.tap("#company-logout")
        expect(phone.locator("#signin")).to_be_visible()
        self.assertFalse(phone.context.cookies(self.url))
        tablet.reload()
        expect(tablet.locator("#status")).to_contain_text("共有版")

    def test_archive_fork_warns_and_keeps_edits_local_after_reload(self):
        phone = self.page
        self.manual(number="CONFLICT-1")
        self.issue_invoice()
        self.inv("close")
        phone.tap("#settings")
        state = phone.locator("#company-backup-state")
        expect(state).to_contain_text("照合済み　第1版", timeout=15000)
        original, = self.copies.glob("*.tcs")
        before = original.read_bytes()
        fork = original.with_name(original.name.split("-r1-")[0] + "-r1-" + str(uuid4()) + ".tcs")
        fork.write_bytes(before)
        phone.tap("#company-backup-check")
        expect(state).to_contain_text("保存・発行・取消を停止中", timeout=10000)
        expect(phone.locator("#company-backup-check")).to_be_hidden()
        expect(phone.locator("#company-backup-download")).to_be_hidden()
        tablet = self.device(820)
        self.create(tablet, "停止中の架空現場")
        expect(tablet.locator("#status")).to_contain_text("未送信")
        tablet.reload()
        expect(tablet.locator("#status")).to_contain_text("未送信")
        expect(tablet.locator(".project-name")).to_have_text("停止中の架空現場")
        phone.reload()
        expect(phone.locator("#status")).to_contain_text("共有版 第1版")
        expect(phone.locator("#main")).not_to_contain_text("停止中の架空現場")
        self.assertEqual([original.read_bytes(), fork.read_bytes()], [before, before])

    test_https_duplicate = CompanySync.test_two_devices_see_one_invoice_and_stale_confirmation_is_held
    test_https_day = CompanySync.test_daily_work_from_phone_shared_with_tablet_then_locked_back_on_phone
    test_https_offline = CompanyBackups.test_offline_data_is_not_claimed_as_backed_up
    test_https_recovery = CompanyBackups.test_verified_copy_recovers_invoice_on_a_new_tablet
