"""F-005. Public recovery UI, blocked writes, and restoration of F-004 evidence."""
import copy
import json
import os
from pathlib import Path
import unittest

from playwright.sync_api import expect

import count_ui
import field_e2e
from quantity_ui import BrowserCase, URL, HTML


def file(data):
    if not isinstance(data, bytes):
        data = json.dumps(dict(format="fortress-core-backup", version=1, workspace=data)).encode()
    return dict(name="test.json", mimeType="application/json", buffer=data)


def shot(page, name):
    if folder := os.getenv("PROOF"):
        assert not page.evaluate("document.documentElement.scrollWidth > innerWidth")
        page.screenshot(path=Path(folder) / (name + ".jpg"), quality=86,
                        full_page=True, style="#nav {position:static!important}")


class Recovery(BrowserCase):
    def load(self, seed=None):
        if seed:
            self.state(seed)
            self.page.reload()
            self.ready()
        self.click("#settings")

    def select(self, data):
        self.assertEqual(self.page.locator("#restore-file").count(), 1)
        self.page.set_input_files("#restore-file", file(data))
        self.page.wait_for_selector("#restore-preview, #restore-error")

    def backup(self):
        with self.page.expect_download() as d:
            self.click("[data-action=protect]")
        return json.loads(d.value.path().read_text())

    def replace(self):
        self.load(count_ui.fixture())
        self.select(count_ui.fixture(7, 3))
        self.backup()
        self.page.check("#saved-copy")

    def test_history_project_name_wraps_inside_settings(self):
        seed = count_ui.fixture()
        record = seed["projects"][0]
        name = "PROJECT" + "A" * 96
        record["current"]["project"]["name"] = name
        record["history"][-1]["data"]["project"]["name"] = name
        self.load(seed)
        panel = self.page.locator(".panel").filter(has=self.page.locator("[data-action=history]"))
        expect(panel.locator("p")).to_have_text(name)
        for width in (320, 393, 820):
            self.page.set_viewport_size(dict(width=width, height=844))
            self.assertTrue(panel.evaluate("""el => el.scrollWidth <= el.clientWidth + 1 &&
                document.documentElement.scrollWidth <= innerWidth + 1"""), width)

    def test_empty_preview_cancel_confirm_double_click(self):
        self.load()
        data = count_ui.fixture(9, 3)
        self.select(data)
        self.assertIsNone(self.state())
        self.assertIn("3 版", self.page.inner_text("#restore-preview"))
        self.click("[data-action=cancel-import]")
        self.assertIsNone(self.state())
        self.select(data)
        self.accept = False
        self.click("[data-action=import]")
        self.assertIsNone(self.state())
        self.accept = True
        self.page.evaluate("""()=>{const b=document.querySelector('[data-action=import]');b.click();b.click()}""")
        self.ready()
        self.assertEqual(self.state(), dict(data, generation=1))
        self.page.reload()
        self.ready()
        self.assertEqual(self.saved()["count"], 9)

    def test_replacement_requires_download_and_human_confirmation(self):
        original = count_ui.fixture()
        self.load(original)
        data = count_ui.fixture(9, 3)
        self.select(data)
        button = self.page.locator("[data-action=import]")
        self.assertTrue(button.is_disabled())
        self.assertTrue(self.page.is_disabled("#saved-copy"))
        self.assertEqual(self.backup()["workspace"], original)
        self.assertTrue(button.is_disabled())
        shot(self.page, "replacement")
        self.page.check("#saved-copy")
        self.accept = False
        self.click("[data-action=import]")
        self.assertIn("全置換", self.dialogs[-1])
        self.assertEqual(self.state(), original)
        self.select(data)
        self.assertTrue(button.is_disabled())
        self.backup()
        self.page.check("#saved-copy")
        self.accept = True
        self.click("[data-action=import]")
        self.assertEqual(self.state(), dict(data, generation=2))

    def test_reject_invalid_and_clear_prior_preview(self):
        original = count_ui.fixture()
        self.load(original)
        bad = copy.deepcopy(original)
        bad["projects"][0]["history"][0]["revision"] = 4
        for data in (b'{', b'{"format":"other"}', b'\xff', bad,
                     dict(original, deletedProjects=original["projects"]),
                     json.dumps(dict(format="fortress-core-backup", version=2, workspace=original)).encode()):
            self.select(original)
            self.select(data)
            self.assertTrue(self.page.is_visible("#restore-error"))
            self.assertEqual(self.page.locator("[data-action=import]").count(), 0)
            self.assertEqual(self.state(), original)

    def test_file_read_failure(self):
        self.load()
        self.page.evaluate("()=>{File.prototype.arrayBuffer=async()=>{throw Error('injected')}}")
        self.select(count_ui.fixture())
        self.assertTrue(self.page.is_visible("#restore-error"))
        self.assertIsNone(self.state())

    def test_backup_failure_blocks_replacement(self):
        original = count_ui.fixture()
        self.load(original)
        self.select(count_ui.fixture(8))
        self.page.evaluate("()=>{URL.createObjectURL=()=>{throw Error('injected')}}")
        self.page.click("[data-action=protect]")
        expect(self.page.locator("#restore-error")).to_be_visible()
        self.assertFalse(self.page.is_enabled("#saved-copy"))
        self.assertTrue(self.page.is_disabled("[data-action=import]"))
        self.assertEqual(self.state(), original)

    def test_replacement_conflict(self):
        self.replace()
        count_ui.Counts.concurrent(self, "plus")
        other = self.state()
        self.page.click("[data-action=import]")
        expect(self.page.locator("#error")).to_contain_text("別の画面")
        self.assertEqual(self.state(), other)
        self.assertEqual(self.page.locator("[data-action=import]").count(), 0)

    def test_quota_and_abort(self):
        for failure in ("QuotaExceededError", "AbortError"):
            self.replace()
            before = self.state()
            count_ui.Counts.fault(self, failure)
            self.page.click("[data-action=import]")
            expect(self.page.locator("#error")).to_be_visible()
            self.assertEqual(self.state(), before)
            self.assertEqual(self.page.locator("[data-action=import]").count(), 0)

    def test_invalid_history_freezes_and_allows_raw_copy(self):
        bad = count_ui.fixture()
        bad["projects"][0]["history"].clear()
        self.state(bad)
        self.page.reload()
        expect(self.page.locator("#error")).to_be_visible()
        self.assertIn("通常のバックアップ", self.page.inner_text("main"))
        self.assertTrue(self.page.is_disabled("#settings"))
        with self.page.expect_download() as d:
            self.page.click("[data-action=raw-copy]")
        raw = json.loads(d.value.path().read_text())
        self.assertEqual(raw["raw"], bad)
        self.assertNotEqual(raw["format"], "fortress-core-backup")
        self.assertEqual(self.state(), bad)
        shot(self.page, "damaged")

    def test_read_failure_stops_stale_screen(self):
        self.load(count_ui.fixture())
        self.page.evaluate("""() => {
          const get=IDBObjectStore.prototype.get;
          IDBObjectStore.prototype.get=function(...args){
            IDBObjectStore.prototype.get=get;
            throw new DOMException('injected','UnknownError');
          }
        }""")
        self.page.click("[data-action=reload]")
        expect(self.page.locator("#error")).to_be_visible()
        self.assertTrue(self.page.is_disabled("#settings"))
        self.assertEqual(self.page.locator("#restore-file").count(), 0)
        self.click("#error [data-action=reload]")
        self.assertEqual(self.saved()["count"], 2)

    def test_pending_counts_memo_cannot_reapply(self):
        self.load(count_ui.fixture())
        self.click("#nav [data-view=takeoff]")
        count_ui.Counts.fault(self, "AbortError")
        count_ui.Counts.burst(self, "a+ b+ a-", "#settings")
        count_ui.Counts.unsaved(self, 3)
        shot(self.page, "unsaved")
        with self.page.expect_download() as d:
            self.page.click("[data-action=count-note]")
        memo = d.value.path().read_bytes()
        self.assertIn("再適用", memo.decode("utf-8-sig"))
        self.assertEqual(self.saved()["count"], 2)
        self.click("[data-action=count-retry]")
        self.assertEqual([c["count"] for c in self.state()["projects"][0]["current"]["counters"]], [2, 1])
        self.load()
        self.select(memo)
        self.assertTrue(self.page.is_visible("#restore-error"))

    def test_history_cancel_conflict_and_deleted(self):
        self.load(count_ui.fixture(2, 3))
        self.assertEqual(self.page.locator("[data-action=history]").count(), 1)
        self.click("[data-action=history]")
        self.assertTrue(self.page.is_disabled("[data-action=revision]"))
        self.page.select_option("#revision", "0")
        self.accept = False
        self.click("[data-action=revision]")
        self.assertEqual(self.state()["generation"], 3)
        self.accept = True
        count_ui.Counts.concurrent(self, "plus")
        self.page.click("[data-action=revision]")
        expect(self.page.locator("#error")).to_contain_text("別の画面")
        self.click("#error [data-action=reload]")
        self.click("#nav [data-view=home]")
        self.click("[data-view=projects]")
        self.click("[data-action=delete-project]")
        self.assertEqual(len(self.state()["deletedProjects"][0]["history"]), 4)
        self.click(".project-trash summary")
        self.click("[data-action=restore-project]")
        self.assertEqual(len(self.state()["projects"][0]["history"]), 4)

    def test_indexeddb_read_avoids_extra_workspace_copy(self):
        self.state(count_ui.fixture(2, 201))
        self.page.add_init_script("""const copy=window.structuredClone;window.extraCopies=0;
          window.structuredClone=(v,...args)=>{
            if(v?.projects)window.extraCopies++;
            return copy(v,...args);
          };""")
        self.page.reload()
        self.ready()
        self.assertEqual(self.page.evaluate("window.extraCopies"), 0)
        self.assertEqual(self.saved()["count"], 2)

    def test_unsaved_edit_cannot_open_import(self):
        self.load(count_ui.fixture())
        self.click("#nav [data-view=takeoff]")
        self.click("[data-tk=edit]")
        self.field("itemName").fill("未保存")
        self.click("#settings")
        self.assertEqual(self.page.locator("#restore-file").count(), 0)
        self.assertEqual(self.field("itemName").input_value(), "未保存")

    def test_undefined_record_is_not_an_empty_store(self):
        self.page.evaluate("""async()=>{
          const db=await new Promise(resolve=>{
            const req=indexedDB.open('fortress-core');req.onsuccess=()=>resolve(req.result);
          });
          const tx=db.transaction('workspace','readwrite');
          tx.objectStore('workspace').put(undefined,'state');
          await new Promise(resolve=>tx.oncomplete=resolve);
          db.close();
        }""")
        self.page.reload()
        self.page.wait_for_selector('#status[data-state=error], #status[data-state=saved]')
        self.assertTrue(self.page.is_disabled("#settings"))

    def test_preview_same_totals_changed_contents_and_literal_name(self):
        original = count_ui.fixture()
        self.load(original)
        other = count_ui.fixture(8)
        for p in [other["projects"][0]["current"], other["projects"][0]["history"][0]["data"]]:
            p["project"]["name"] = "<b>確認</b>"
        self.select(other)
        self.assertIn("内容が変わる現場 1 件", self.page.inner_text("#restore-preview"))
        self.assertIn("<b>確認</b>", self.page.inner_text("#restore-preview"))
        self.assertEqual(self.state(), original)

    def master_fixture(self):
        data = count_ui.fixture()
        defaults = copy.deepcopy(data["projects"][0]["current"]["calc"]["defaults"]["material"])
        self.assertEqual(defaults["purchasePrice"], 900)
        data["masters"] = [dict(id="m1", name="検証用材料", kind="material",
                                archived=False, defaults=defaults)]
        return data

    def check_master_preview(self, original, incoming, expected, name):
        self.load(original)
        self.select(incoming)
        text = self.page.inner_text("#restore-preview")
        self.assertIn("マスター差分", text)
        self.assertIn(expected, text)
        self.assertIn("内容が変わる現場 0 件", text)
        self.assertTrue(self.page.is_disabled("[data-action=import]"))
        self.assertEqual(self.state(), original)
        shot(self.page, name)
        self.click("[data-action=cancel-import]")
        self.assertEqual(self.state(), original)

    def test_master_price_only(self):
        original = self.master_fixture()
        incoming = copy.deepcopy(original)
        incoming["masters"][0]["defaults"]["purchasePrice"] = 1200
        self.check_master_preview(original, incoming, "追加0件 / 変更1件 / 削除0件", "master-price")

    def test_master_identical(self):
        original = self.master_fixture()
        self.check_master_preview(original, original, "追加0件 / 変更0件 / 削除0件", "master-same")

    def test_master_mixed_ids_and_reordering(self):
        original = self.master_fixture()
        item = dict(kind="item", name="同名品目", defaultMode="linear", archived=False)
        original["masters"].extend(dict(item, id=k) for k in ("a", "b", "c"))
        incoming = copy.deepcopy(original)
        material, a = incoming["masters"][:2]
        material["defaults"] = dict(reversed(list(material["defaults"].items())))
        a["archived"] = True
        incoming["masters"] = [dict(item, id="new"), a, material]
        self.check_master_preview(original, incoming, "追加1件 / 変更1件 / 削除2件", "master-mixed")

    def test_edited_output_requires_consent_before_settings(self):
        import quote_ui
        self.load(quote_ui.fixture())
        self.click("#nav [data-view=output]")
        self.field("out-tax").select_option("exempt")
        self.accept = False
        self.click("#settings")
        self.assertEqual(self.page.locator("#restore-file").count(), 0)
        self.assertEqual(self.field("out-tax").input_value(), "exempt")

    def test_ordinary_backup_failure_no_change(self):
        original = count_ui.fixture()
        self.load(original)
        self.page.evaluate("()=>{URL.createObjectURL=()=>{throw Error('injected')}}")
        self.page.click("[data-action=backup]")
        expect(self.page.locator("#error")).to_be_visible()
        self.assertEqual(self.state(), original)

    def test_preview_abandoned_while_reading(self):
        self.load()
        self.page.evaluate("""()=>{
          const read=File.prototype.arrayBuffer;
          File.prototype.arrayBuffer=function(){
            return new Promise(resolve=>window.finishRead=()=>resolve(read.call(this)));
          }
        }""")
        self.page.set_input_files("#restore-file", file(count_ui.fixture()))
        self.nav_home_and_reopen()
        self.page.evaluate("()=>window.finishRead()")
        self.assertEqual(self.page.locator("#restore-preview").count(), 0)
        self.assertIsNone(self.state())

    def nav_home_and_reopen(self):
        self.click("#nav [data-view=home]")
        self.click("#settings")

    def test_no_trial_import(self):
        self.page.route(URL+"?demo", lambda r: r.fulfill(body=HTML, content_type="text/html; charset=utf-8"))
        self.page.goto(URL+"?demo")
        self.page.wait_for_selector("#settings:enabled")
        self.page.click("#settings")
        self.assertNotIn("端末内保存済み", self.page.inner_text("body"))
        self.assertEqual(self.page.locator("#restore-file").count(), 0)
        self.assertIsNone(self.state())


class OwnerBackup(field_e2e.FieldE2E):
    test_three_sites = None  # reuse the independent checks, not the F-004 setup

    def test_normal_ui_and_revisions(self):
        path = Path(os.environ["F004_BACKUP"])
        projects = json.loads(path.read_bytes())["workspace"]["projects"]
        self.assertEqual(sum(len(r["history"]) for r in projects), 112)
        self.recording = False
        self.click("#settings")
        self.assertEqual(self.page.locator("#restore-file").count(), 1)
        self.page.set_input_files("#restore-file", path)
        self.page.wait_for_selector("#restore-preview")
        shot(self.page, "three")
        self.click("[data-action=import]")
        self.revisit(projects)
        self.nav("home")
        self.click("[data-view=projects]")
        self.page.locator(".project-row").filter(has_text="QA-02").click()
        self.click("#settings")
        self.click("[data-action=history]")
        self.page.select_option("#revision", "76")
        shot(self.page, "revision")
        self.click("[data-action=revision]")
        self.assertEqual(self.page.inner_text("#profit"), "¥131,600")
        self.nav("output")
        self.field("out-tax").select_option("standard10")
        self.assertTrue(self.page.is_disabled("[data-out=html]"))
        for rev in (77, 78, 79):
            self.click("#settings")
            self.click("[data-action=history]")
            self.page.select_option("#revision", str(rev))
            self.click("[data-action=revision]")
            if rev == 78:
                self.assertEqual(self.page.inner_text("#profit"), "¥131,600")
                continue
            self.code = "QA-02"
            self.check_home(field_e2e.SITES[1])
            self.quote(field_e2e.SITES[1], False)
        self.page.reload()
        self.ready()
        after = self.state()["projects"]
        self.assertEqual([after[0], after[2]], [projects[0], projects[2]])
        self.assertEqual(after[1]["history"][:78], projects[1]["history"])
        self.assertEqual([h["restoredFrom"] for h in after[1]["history"][78:]], [76, 77, 78, 79])
        expected = projects[1]["current"]
        expected["project"]["revision"] = 81
        self.assertEqual(after[1]["current"], expected)


if __name__ == "__main__":
    unittest.main(verbosity=2)
