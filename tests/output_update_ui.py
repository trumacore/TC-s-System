"""F-006A. Exercise real navigation and update responses on an isolated origin."""
import hashlib
import os
import re
import subprocess
import unittest
from pathlib import Path

from playwright.sync_api import expect

from quantity_ui import BrowserCase, HTML, URL
from quote_ui import fixture


UPDATE_URL = URL + "?_tc_update=*"
HTML_TYPE = "text/html; charset=utf-8"


def historical_html(version, commit, blob):
    # Full checkouts can use their local history. Verify externally staged files too.
    if "F006_BASELINES" in os.environ:
        data = (Path(os.environ["F006_BASELINES"]) / (version + ".html")).read_bytes()
    else:
        data = subprocess.check_output(
            ["git", "show", commit + ":index.html"], cwd=Path(__file__).resolve().parent.parent)
    digest = hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()
    if digest != blob:
        raise ValueError(f"{version} index.html blob mismatch: {digest}")
    return data.decode("utf-8")


def with_version(version):
    """Only the response for a simulated publication is altered."""
    body, matches = re.subn(r"APP \d+\.\d+\.\d+</span>", f"APP {version}</span>", HTML)
    if matches != 1:
        raise ValueError("Expected one APP label in the distribution footer")
    return body


class Upgrade(BrowserCase):
    def check_upgrade(self, old):
        seed = fixture(taxes=("standard10", "reduced8"))
        seed["masters"] = [dict(id="item1", kind="item", name="直線",
                                defaultMode="linear", archived=False)]
        self.state(seed)
        self.page.route(URL, lambda route: route.fulfill(body=old, content_type=HTML_TYPE))
        self.page.reload()
        self.ready()
        expect(self.page.locator("footer")).to_contain_text("APP 0.9.8")
        self.page.route(UPDATE_URL, lambda route: route.fulfill(body=HTML, content_type=HTML_TYPE))
        self.page.locator("#app-update").click()
        expect(self.page).to_have_url(re.compile(r"^https://audit\.invalid/\?_tc_update=\d+$"))
        self.ready()
        self.assertNotIn("APP 0.9.8", self.page.inner_text("footer"))
        self.assertNotIn("F-004", self.page.title())
        self.assertNotIn("F-004", self.page.inner_text("footer"))
        self.assertEqual(self.dialogs, [])
        self.click("#settings")
        self.assertEqual(self.page.locator("#restore-file").count(), 1)
        self.assertEqual(self.state(), seed)

    def test_from_f004(self):
        self.check_upgrade(historical_html(
            "f004", "b7a7608724667ea12c0c47e2e78b9d456773dce7",
            "8d42afc42ba3b9c3974320d45e13e87c63808323"))

    def test_from_f005(self):
        self.check_upgrade(historical_html(
            "f005", "b35bc9e973f3d37fb8e7a0490e94ca49f43bb72f",
            "0caca2dbcdd49429dc49960c96a5ee087a6e0608"))


class ExportRevision(BrowserCase):
    def setup_output(self, mode="linked"):
        self.seed = fixture(mode)
        self.page.add_init_script("""
            window.attempts = 0;
            document.addEventListener('click', e => {
                if (e.target.matches('a[download]')) window.attempts++;
            }, true);
        """)
        self.state(self.seed)
        self.page.reload()
        self.ready()
        self.click("#nav [data-view=output]")
        self.downloads = []
        self.page.on("download", lambda file: self.downloads.append(file.suggested_filename))

    def check_stopped(self):
        expect(self.page.locator("#out-check")).to_be_visible()
        self.assertEqual(self.page.evaluate("window.attempts"), 0)
        self.assertEqual(self.downloads, [])

    def test_another_tab_commits_before_export(self):
        self.setup_output()
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("架空宛先")
        other = self.page.context.new_page()
        other.goto(URL)
        other.wait_for_selector('#status[data-state=saved]')
        other.click("#nav [data-view=takeoff]")
        other.click('[data-tk-card="a"] [data-tk=plus]')
        other.wait_for_selector('#status[data-state=saved]')
        other.close()
        self.click("[data-out=html]")
        self.check_stopped()
        self.assertTrue(self.page.is_disabled("[data-out=quote]"))
        self.assertTrue(self.page.is_hidden("#out-preview"))
        self.accept = False
        self.click("[data-action=out-reload]")
        self.assertEqual(self.field("out-recipient").input_value(), "架空宛先")
        self.field("out-recipient").fill("新しい宛先")
        self.assertTrue(self.page.is_disabled("[data-out=html]"))
        self.accept = True
        self.click("[data-action=out-reload]")
        self.assertEqual(len(self.dialogs), 2)
        self.assertIn("¥115,500", self.page.inner_text("#out-preview"))
        with self.page.expect_download() as received:
            self.click("[data-out=html]")
            self.click("[data-file=save]")
        self.assertIn("¥115,500", received.value.path().read_text(encoding="utf-8"))

    def test_replaced_backup_can_reuse_revision_number(self):
        self.setup_output()
        record = self.seed["projects"][0]
        record["current"]["sales"]["lines"][0]["unitPrice"] = 800
        self.seed["generation"] += 1
        self.state(self.seed)
        self.click("[data-out=quote]")
        self.check_stopped()
        self.assertEqual(self.state(), self.seed)
        self.click("[data-action=out-reload]")
        self.assertIn("¥71,500", self.page.inner_text("#out-preview"))

    def test_deleted_project_blocks_quantity_even_without_sales(self):
        self.setup_output("manual")
        for kind in ("takeoff", "quantity"):
            seed = fixture("manual")
            del seed["projects"][0]["current"]["sales"]
            self.state(seed)
            self.page.reload()
            self.ready()
            self.click("#nav [data-view=output]")
            seed["deletedProjects"] = seed["projects"]
            seed["projects"] = []
            seed["generation"] += 1
            self.state(seed)
            self.click(f"[data-out={kind}]")
            self.check_stopped()
            self.click("[data-action=out-reload]")
            self.assertIn("削除済み", self.page.inner_text("#main"))
            self.assertEqual(self.state(), seed)

    def test_share_is_blocked_after_source_change(self):
        self.setup_output()
        self.page.evaluate("""() => {
            window.shared = 0;
            Object.defineProperty(navigator,'canShare',{value:()=>true});
            Object.defineProperty(navigator,'share',{value:async()=>{window.shared++}});
        }""")
        self.click("[data-out=html]")
        self.assertTrue(self.page.is_visible("[data-file=share]"))
        self.assertEqual(self.downloads, [])
        self.seed["generation"] += 1
        self.seed["projects"][0]["current"]["counters"][0]["count"] = 7
        self.state(self.seed)
        self.click("[data-file=share]")
        self.assertTrue(self.page.is_visible("#out-check"))
        self.assertTrue(self.page.is_hidden("#out-file"))
        self.assertEqual(self.page.evaluate("window.shared"), 0)

    def test_unrelated_workspace_changes_allow_output(self):
        self.setup_output()
        self.seed["generation"] += 1
        self.seed["masters"].append(dict(id="test", name="架空", kind="item",
                                         archived=False, defaultMode="linear"))
        self.state(self.seed)
        with self.page.expect_download() as received:
            self.click("[data-out=quote]")
        self.assertIn("52000", received.value.path().read_text(encoding="utf-8-sig"))
        self.assertEqual(self.state(), self.seed)

    def test_unreadable_database_preserves_unsaved_input(self):
        self.setup_output()
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("入力中")
        self.page.evaluate("""() => {
            const get = IDBObjectStore.prototype.get;
            IDBObjectStore.prototype.get = function(...a) {
                IDBObjectStore.prototype.get = get;
                throw Error("read failed");
            };
        }""")
        self.click("[data-out=quote]")
        self.check_stopped()
        self.assertEqual(self.field("out-recipient").input_value(), "入力中")
        with self.page.expect_download():
            self.click("[data-out=quote]")
        self.assertTrue(self.page.is_hidden("#out-check"))
        self.assertEqual(self.state(), self.seed)


class OutputProtection(BrowserCase):
    def open_output(self, mode="linked"):
        self.seed = fixture(mode, ("standard10", "reduced8"))
        self.state(self.seed)
        self.page.reload()
        self.ready()
        self.click("#nav [data-view=output]")
        self.assertIn("¥58,280", self.page.inner_text("#out-preview"))

    def edit(self):
        self.field("out-tax").select_option("keep")
        self.field("out-tax-0").select_option("exempt")
        self.field("out-name-0").fill("試験明細")
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("試験用宛先")
        self.field("out-issuer").fill("試験発行元")
        self.field("out-validity").fill("30日間")
        self.field("out-line-round").select_option("halfUp")
        self.field("out-tax-round").select_option("ceil")
        self.assertIn("¥53,080", self.page.inner_text("#out-preview"))
        self.edited = self.values()

    def values(self):
        return self.page.locator("#out-form").evaluate(
            "form => [Array.from(new FormData(form)), form.querySelector('#out-preview').innerText]")

    def assert_preserved(self):
        self.assertEqual(self.values(), self.edited)
        self.assertEqual(self.state(), self.seed)
        self.assertTrue(self.field("out-recipient").is_editable())
        self.assertTrue(self.page.is_enabled("[data-out=html]"))

    def check_leave(self, mode):
        self.open_output(mode)
        self.edit()
        self.accept = False
        targets = ["#nav [data-view=home]", "#nav [data-view=takeoff]",
                   "#main [data-view=calc]", "#nav [data-view=calc]", "#settings"]
        for i, target in enumerate(targets, 1):
            self.click(target)
            self.assertEqual(len(self.dialogs), i, target)
            self.assert_preserved()
        self.accept = True
        self.click("#nav [data-view=home]")
        self.assertEqual(len(self.dialogs), len(targets) + 1)
        self.assertEqual(self.page.locator("#out-form").count(), 0)
        self.click("#nav [data-view=output]")
        self.assertEqual(self.field("out-recipient").input_value(), "")
        self.assertEqual(self.field("out-tax").input_value(), "original")
        self.assertIn("¥58,280", self.page.inner_text("#out-preview"))
        self.assertEqual(self.state(), self.seed)

    def test_linked_leave(self):
        self.check_leave("linked")

    def test_manual_leave(self):
        self.check_leave("manual")

    def download(self, kind):
        with self.page.expect_download() as download:
            self.page.locator(f"[data-out={kind}]").tap()
            if kind == "html":
                self.page.locator("[data-file=save]").tap()
        self.assertIsNone(download.value.failure())
        return download.value.path().read_text(encoding="utf-8-sig")

    def reuse(self):
        self.assertEqual(self.field("out-recipient").input_value(), "")
        self.assertEqual(self.field("out-tax").input_value(), "original")
        self.page.get_by_role("button", name="前回の見積設定を使う").tap()

    def test_reselect_and_download(self):
        self.open_output()
        self.edit()
        self.click("#nav [data-view=output]")
        self.assert_preserved()
        for kind in ("html", "quote", "quantity"):
            self.download(kind)
            self.assert_preserved()
        self.assertEqual(self.dialogs, [])
        self.accept = False
        self.click("#nav [data-view=home]")
        self.assertEqual(self.dialogs, [])
        self.assertEqual(self.page.locator("#out-form").count(), 0)
        self.click("#nav [data-view=output]")
        self.reuse()
        self.assert_preserved()

    def test_html_navigation_and_reopen(self):
        self.open_output()
        self.edit()
        self.assertIn("試験用宛先", self.download("html"))
        self.accept = False
        for target in ("#nav [data-view=takeoff]", "#main [data-view=calc]", "#settings"):
            self.click(target)
            self.assertEqual(self.dialogs, [], target)
            self.assertEqual(self.page.locator("#out-form").count(), 0)
            self.click("#nav [data-view=output]")
            self.reuse()
            self.assert_preserved()
            self.assertTrue(self.field("out-tax-0").is_visible())
        self.assertIn("試験明細", self.download("quote"))

    def test_quote_csv_alone_is_temporary(self):
        self.open_output("manual")
        self.edit()
        csv = self.download("quote")
        self.assertIn("試験明細", csv)
        self.assertNotIn("試験用宛先", csv)
        self.click("#nav [data-view=home]")
        self.assertEqual(self.dialogs, [])
        self.click("#nav [data-view=output]")
        self.reuse()
        self.assert_preserved()
        self.page.reload()
        self.ready()
        self.click("#nav [data-view=output]")
        self.assertEqual(self.page.locator("[data-out=reuse]").count(), 0)
        self.assertEqual(self.field("out-recipient").input_value(), "")
        self.assertEqual(self.field("out-tax").input_value(), "original")
        self.assertEqual(self.state(), self.seed)

    def test_changes_after_export_and_reexport(self):
        self.open_output()
        tax = self.field("out-tax")
        tax.select_option("standard10")
        self.download("html")
        self.accept = False
        tax.select_option("original")
        self.click("#nav [data-view=home]")
        self.assertEqual(len(self.dialogs), 1)
        self.assertEqual(tax.input_value(), "original")
        tax.select_option("standard10")
        self.click("#nav [data-view=home]")
        self.assertEqual(len(self.dialogs), 1)
        self.click("#nav [data-view=output]")
        self.reuse()
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("変更後の宛先")
        self.click("#settings")
        self.assertEqual(len(self.dialogs), 2)
        self.assertIn("変更後の宛先", self.download("html"))
        self.click("#settings")
        self.assertEqual(len(self.dialogs), 2)
        self.click("#nav [data-view=output]")
        self.reuse()
        self.assertEqual(self.field("out-recipient").input_value(), "変更後の宛先")
        self.assertEqual(self.state(), self.seed)

    def test_no_silent_reuse_or_overwriting_new_edits(self):
        self.open_output()
        self.edit()
        self.download("html")
        self.click("#nav [data-view=home]")
        self.click("#nav [data-view=output]")
        self.assertEqual(self.dialogs, [])
        self.assertIn("¥58,280", self.page.inner_text("#out-preview"))
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("別の宛先")
        self.assertTrue(self.page.locator("[data-out=reuse]").is_disabled())
        self.accept = False
        self.click("#nav [data-view=home]")
        self.assertEqual(len(self.dialogs), 1)
        self.assertEqual(self.field("out-recipient").input_value(), "別の宛先")
        self.field("out-recipient").fill("")
        self.reuse()
        self.assert_preserved()

    def test_quantity_files_do_not_release_quote(self):
        self.open_output("manual")
        self.edit()
        self.accept = False
        for i, kind in enumerate(("quantity", "takeoff"), 1):
            self.download(kind)
            self.click("#nav [data-view=home]")
            self.assertEqual(len(self.dialogs), i)
            self.assert_preserved()

    def test_interrupted_export_does_not_release_changes(self):
        self.open_output()
        self.edit()
        self.download("html")
        self.field("out-recipient").fill("再出力前")
        self.edited = self.values()
        self.accept = False
        for i, script in enumerate((
            """() => document.addEventListener("click", function stopFile(e) {
                if (!e.target.matches("a[download]")) return;
                e.preventDefault();
                document.removeEventListener("click", stopFile);
            })""",
            """() => { HTMLAnchorElement.prototype.click = () => {throw Error("download failed")}; }"""
        ), 1):
            self.page.evaluate(script)
            self.click("[data-out=quote]")
            self.assertTrue(self.page.locator("#out-status").is_visible())
            self.assertEqual(self.page.locator("a[download]").count(), 0)
            self.click("#nav [data-view=home]")
            self.assertEqual(len(self.dialogs), i)
            self.assert_preserved()

    def test_project_change_drops_export_settings(self):
        self.open_output()
        self.edit()
        self.download("html")
        self.click("#nav [data-view=home]")
        self.click("[data-action=create]")
        self.page.fill("#project-name", "別現場")
        self.click("#project-form button[type=submit]")
        self.click("[data-view=projects]")
        self.click('[data-project="p"]')
        self.click("#nav [data-view=output]")
        self.assertEqual(self.dialogs, [])
        self.assertEqual(self.page.locator("[data-out=reuse]").count(), 0)
        self.assertEqual(self.field("out-recipient").input_value(), "")
        self.assertEqual(self.field("out-tax").input_value(), "original")

    def test_quantity_change_drops_export_settings(self):
        self.open_output()
        self.edit()
        self.download("html")
        self.click("#nav [data-view=takeoff]")
        self.click("[data-tk=plus]")
        self.click("#nav [data-view=output]")
        self.assertEqual(self.dialogs, [])
        self.assertEqual(self.page.locator("[data-out=reuse]").count(), 0)
        self.assertEqual(self.field("out-recipient").input_value(), "")
        self.assertEqual(self.field("out-tax").input_value(), "original")
        self.assertNotIn("試験明細", self.page.inner_text("#out-preview"))
        self.assertIn("¥115,480", self.page.inner_text("#out-preview"))

    def test_app_upgrade_still_protects_temporary_fields(self):
        self.open_output()
        self.edit()
        self.download("html")
        self.accept = False
        self.page.route(UPDATE_URL, lambda route: route.fulfill(
            body=with_version("99.0.0"), content_type=HTML_TYPE))
        self.page.locator("#app-update").click()
        expect(self.page.locator("#app-update")).to_be_enabled()
        self.assertEqual(len(self.dialogs), 1)
        self.assert_preserved()

    def test_capture_listener_cannot_hide_a_real_download(self):
        self.open_output()
        self.edit()
        # The host can consume the click before the link listener runs,
        # while still permitting the browser's default file action.
        self.page.evaluate("""() => document.addEventListener("click", e => {
            if (e.target.matches("a[download]")) e.stopPropagation();
        }, true)""")
        self.assertIn("試験用宛先", self.download("html"))
        self.accept = False
        self.click("#nav [data-view=home]")
        self.assertEqual(self.dialogs, [])
        self.assertEqual(self.page.locator("#out-form").count(), 0)

    def test_manual_confirmation_is_optional_and_only_for_current_export(self):
        self.open_output()
        self.edit()
        panel = self.page.locator("#out-file")
        self.assertFalse(panel.is_visible())
        self.download("html")
        self.assertTrue(panel.is_visible())
        self.assertIn("見積書 HTML", panel.inner_text())
        self.assertNotIn("保存を確認済み", panel.inner_text())
        self.page.get_by_role("button", name="端末に保存できた").tap()
        self.ready()
        self.assertIn("保存を確認済み", panel.inner_text())
        self.assert_preserved()
        self.download("quote")
        self.assertIn("見積明細 CSV", panel.inner_text())
        self.assertNotIn("保存を確認済み", panel.inner_text())
        self.click("#nav [data-view=home]")
        self.assertEqual(self.dialogs, [])
        self.click("#nav [data-view=output]")
        self.reuse()
        self.assert_preserved()

    def test_intercepted_handoff_can_be_confirmed_then_reedited(self):
        self.open_output("manual")
        self.edit()
        self.accept = False
        self.page.evaluate("""() => document.addEventListener("click", e => {
            if (e.target.matches("a[download]")) e.preventDefault();
        })""")
        self.click("[data-out=html]")
        self.assertTrue(self.page.is_hidden("[data-file=confirm]"))
        self.click("[data-file=save]")
        self.assertTrue(self.page.locator("#out-status").is_visible())
        self.click("#nav [data-view=home]")
        self.assertEqual(len(self.dialogs), 1)
        self.assertTrue(self.page.locator("[data-file=confirm]").is_visible())
        self.click("[data-file=confirm]")
        self.click("#nav [data-view=home]")
        self.assertEqual(len(self.dialogs), 1)
        self.click("#nav [data-view=output]")
        self.assertIn("見積書 HTML は保存を確認済み", self.page.inner_text("#out-previous"))
        self.reuse()
        self.assert_preserved()
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("変更後")
        self.assertFalse(self.page.locator("#out-file").is_visible())
        self.click("#nav [data-view=calc]")
        self.assertEqual(len(self.dialogs), 2)
        self.assertEqual(self.field("out-recipient").input_value(), "変更後")
        self.assertEqual(self.state(), self.seed)

    def test_silent_host_shows_safe_local_html_and_csv(self):
        self.open_output()
        self.edit()
        self.field("out-recipient").fill('<b>テスト</b>')
        self.page.evaluate("""() => {
            Object.defineProperty(navigator, 'canShare', {value: undefined});
            document.addEventListener('click', e => {
                if (e.target.matches("a[download]")) e.target.removeAttribute('href');
            });
        }""")
        self.click("[data-out=html]")
        self.assertTrue(self.page.locator("#out-file").is_visible())
        self.assertFalse(self.page.locator("[data-file=share]").is_visible())
        self.click("[data-file=save]")
        self.assertNotIn("保存を確認済み", self.page.inner_text("#out-file"))
        self.click("[data-file=show]")
        frame = self.page.locator("#out-file iframe")
        self.assertEqual(frame.get_attribute("sandbox"), "")
        content = frame.get_attribute("srcdoc")
        self.assertIn("&lt;b&gt;テスト&lt;/b&gt;", content)
        self.assertNotIn("private-material", content)
        self.assertNotIn("123456", content)
        self.assertNotIn("123,456", content)
        self.assertIn("53,080", content)
        self.click(".out-view-bar button:first-child")
        expect(frame).to_be_hidden()
        self.click("[data-out=quote]")
        self.assertFalse(frame.is_visible())
        self.click("[data-file=show]")
        csv = self.page.locator("#out-file textarea")
        self.assertTrue(csv.is_visible())
        self.assertTrue(csv.evaluate("el => el.readOnly"))
        self.assertIn("試験明細", csv.input_value())
        self.assertNotIn("テスト", csv.input_value())
        self.assertNotIn("123456", csv.input_value())
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        self.click("#nav [data-view=home]")
        self.assertEqual(self.dialogs, [])
        self.assertEqual(self.state(), self.seed)

    def test_share_reuses_identical_file_only_on_explicit_tap(self):
        self.open_output()
        self.edit()
        self.page.evaluate("""() => {
            window.filesSent = [];
            Object.defineProperty(navigator, 'canShare', {value: o => o.files.length===1});
            Object.defineProperty(navigator, 'share', {value: async o => {
              const file = o.files[0];
              if (window.failShare) throw new Error('sharing blocked');
              window.filesSent.push([file.name, Array.from(new Uint8Array(await file.arrayBuffer()))]);
            }});
        }""")
        for n, kind, ext in [(0, "html", "html"), (1, "quote", "csv")]:
            if kind == "html":
                self.click("[data-out=html]")
                self.assertEqual(self.page.evaluate("window.filesSent.length"), 0)
                self.assertTrue(self.page.is_hidden("[data-file=save]"))
                self.page.evaluate("window.failShare = true")
                self.click("[data-file=share]")
                expect(self.page.locator("#out-status")).to_contain_text("共有できません")
                self.page.evaluate("window.failShare = false")
            with self.page.expect_download() as download:
                self.page.locator("[data-file=save]" if kind == "html" else "[data-out=quote]").tap()
            self.assertIsNone(download.value.failure())
            contents = list(download.value.path().read_bytes())
            self.assertEqual(self.page.evaluate("window.filesSent.length"), n)
            self.assertTrue(self.page.locator("[data-file=share]").is_visible())
            self.click("[data-file=share]")
            self.page.wait_for_function("n => window.filesSent.length===n", arg=n+1)
            self.assertEqual(self.page.evaluate("window.filesSent.at(-1)"),
                             ["tc-quote."+ext, contents])
            self.assertNotIn("保存を確認済み", self.page.inner_text("#out-file"))
        self.page.evaluate("window.failShare = true")
        self.click("[data-file=share]")
        expect(self.page.locator("#out-status")).to_contain_text("共有できません")
        self.assertNotIn("保存を確認済み", self.page.inner_text("#out-file"))
        self.assert_preserved()

    def test_stale_receipt_cannot_confirm_other_inputs_or_project(self):
        self.open_output()
        self.edit()
        self.download("html")
        self.assertTrue(self.page.locator("[data-file=confirm]").is_visible())
        self.field("out-recipient").evaluate("el => el.value='別の宛先'")
        self.click("[data-file=confirm]")
        self.accept = False
        self.click("#nav [data-view=home]")
        self.assertEqual(len(self.dialogs), 1)
        self.assertEqual(self.field("out-recipient").input_value(), "別の宛先")
        self.accept = True
        self.click("#nav [data-view=home]")
        self.click("#nav [data-view=output]")
        self.assertFalse(self.page.locator("#out-file").is_visible())
        self.reuse()
        self.assertEqual(self.field("out-recipient").input_value(), "試験用宛先")
        self.page.reload()
        self.ready()
        self.click("#nav [data-view=output]")
        self.assertFalse(self.page.locator("#out-file").is_visible())
        self.assertEqual(self.state(), self.seed)

    def test_recipient_alone(self):
        self.open_output()
        self.click("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("宛先のみ")
        self.accept = False
        self.click("#nav [data-view=home]")
        self.assertEqual(len(self.dialogs), 1)
        self.assertEqual(self.field("out-recipient").input_value(), "宛先のみ")

    def test_clean_and_reverted(self):
        self.open_output()
        self.click("#nav [data-view=home]")
        self.click("#nav [data-view=output]")
        self.field("out-tax").select_option("exempt")
        self.field("out-tax").select_option("original")
        self.click("#settings")
        self.assertEqual(self.dialogs, [])
        self.assertEqual(self.page.locator("#restore-file").count(), 1)

    def test_no_upgrade(self):
        self.open_output()
        self.edit()
        for body, status, message in [
            (HTML, 200, "一致"),
            (with_version("0.0.1"), 200, "古い"),
            ("<html></html>", 200, "確認できませんでした"),
            (HTML, 503, "確認できませんでした"),
            (None, None, "確認できませんでした"),
        ]:
            def respond(route):
                if body is None:
                    route.abort("internetdisconnected")
                else:
                    route.fulfill(body=body, content_type=HTML_TYPE, status=status)
            self.page.route(UPDATE_URL, respond, times=1)
            self.page.locator("#app-update").click()
            expect(self.page.locator("#app-update")).to_be_enabled()
            self.assertIn(message, self.page.inner_text("#app-update-message"))
            self.assertEqual(self.page.url, URL)
            self.assertEqual(self.dialogs, [])
            self.assert_preserved()

    def test_timeout(self):
        self.open_output()
        self.edit()
        self.page.clock.install()
        self.page.evaluate("""() => {
          window.fetch = (_, {signal}) => new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), {once: true});
          });
        }""")
        self.page.locator("#app-update").click()
        self.assertTrue(self.page.is_disabled("#app-update"))
        self.page.evaluate("window.dispatchEvent(new Event('offline'))")
        self.page.clock.fast_forward(13000)
        expect(self.page.locator("#app-update")).to_be_enabled()
        self.assertIn("確認できませんでした", self.page.inner_text("#app-update-message"))
        self.assertEqual(self.page.get_attribute("#status", "data-state"), "saved")
        self.assertEqual(self.dialogs, [])
        self.assert_preserved()

    def test_edit_while_checking_then_cancel(self):
        self.open_output()
        self.accept = False
        pending = []
        self.page.route(UPDATE_URL, lambda route: route.fulfill(
            body=with_version("99.0.0"), content_type=HTML_TYPE))
        self.page.route(UPDATE_URL, lambda route: pending.append(route), times=1)
        with self.page.expect_request(UPDATE_URL):
            self.page.locator("#app-update").click()
        self.assertTrue(self.page.is_disabled("#app-update"))
        self.field("out-tax").select_option("exempt")
        pending[0].fulfill(body=with_version("99.0.0"), content_type=HTML_TYPE)
        expect(self.page.locator("#app-update")).to_be_enabled()
        self.assertEqual(len(self.dialogs), 1)
        self.assertEqual(self.page.url, URL)
        self.assertEqual(self.field("out-tax").input_value(), "exempt")
        self.assertEqual(self.state(), self.seed)

    def test_upgrade_cancel_then_accept(self):
        self.open_output("manual")
        self.edit()
        self.page.route(UPDATE_URL, lambda route: route.fulfill(
            body=with_version("99.0.0"), content_type=HTML_TYPE))
        self.accept = False
        self.page.locator("#app-update").click()
        expect(self.page.locator("#app-update")).to_be_enabled()
        self.assertEqual(len(self.dialogs), 1)
        self.assertEqual(self.page.url, URL)
        self.assert_preserved()
        self.accept = True
        self.page.locator("#app-update").click()
        self.page.wait_for_url(UPDATE_URL)
        self.ready()
        self.assertEqual(len(self.dialogs), 2)
        self.assertIn("APP 99.0.0", self.page.inner_text("footer"))
        self.assertEqual(self.state(), self.seed)


if __name__ == "__main__":
    unittest.main(verbosity=2)
