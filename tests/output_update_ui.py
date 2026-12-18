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

    def test_reselect_and_download(self):
        self.open_output()
        self.edit()
        self.click("#nav [data-view=output]")
        self.assert_preserved()
        for kind in ("html", "quote", "quantity"):
            with self.page.expect_download() as download:
                self.click(f"[data-out={kind}]")
            self.assertIsNone(download.value.failure())
            self.assert_preserved()
        self.assertEqual(self.dialogs, [])
        self.accept = False
        self.click("#nav [data-view=home]")
        self.assertEqual(len(self.dialogs), 1)
        self.assert_preserved()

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
