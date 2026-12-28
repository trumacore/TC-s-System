"""Phase 2B. Offline, synthetic restoration with the published Core and trial validators."""
import json
import os
import tempfile
import unittest
from pathlib import Path

from playwright.sync_api import sync_playwright

from quantity_ui import BrowserCase, HTML

ROOT = Path(__file__).resolve().parents[1]
URL = "https://phase2.invalid/"


def bundle(extra=(), bootstrap=""):
    # Use the same CommonJS loader as the shipped HTML, without starting a UI.
    js = HTML[HTML.index("const modules={"):HTML.rindex("load('web/app.js')")]
    js += 'modules["_src/dist/store.js"] = (_,m) => {m.exports = load("dist/store.js")};\n'
    js += 'modules["_src/dist/storage-validation.js"] = (_,m) => {m.exports = load("dist/storage-validation.js")};\n'
    integration = ("restore-lab", "browser-restore", "unified-backup", "backup-panel", *extra)
    for name in ("worklog", "adapter", "invoice", "records", *integration):
        if name in integration:
            key = path = "integration/" + name + ".cjs"
        else:
            key = "labs/billing/_source/" + name
            path = key + ".js"
            if name == "records":
                key = path
        js += f"modules[{json.dumps(key)}] = function(require,module,exports){{\n"
        js += (ROOT / path).read_text(encoding="utf-8") + "\n};\n"
    fixture = Path(__file__).with_name("phase2_fixture.js").read_text(encoding="utf-8")
    return "async () => { 'use strict';" + js + fixture + bootstrap + "}"


SCRIPT = bundle()


def offline(context):
    context.route("**/*", lambda r: r.fulfill(body="<!doctype html>", content_type="text/html")
                  if r.request.url == URL else r.abort())


class LabCase(BrowserCase):
    def setUp(self):
        self.errors = []
        self.ctx = self.browser.new_context(viewport={"width": 390, "height": 844})
        self.addCleanup(self.ctx.close)
        offline(self.ctx)
        self.page = self.tab()
        self.files = self.page.evaluate("legacy(true)")

    def tab(self):
        page = self.ctx.new_page()
        page.set_default_timeout(7000)
        page.on("pageerror", lambda e: self.errors.append(str(e)))
        page.goto(URL)
        page.evaluate(SCRIPT)
        return page

    def load(self):
        self.page.evaluate("async f => (await lab.prepare(f,null)).commit()", self.files)
        return self.page.evaluate("lab.read()")


class Restore(LabCase):
    def test_copy_close_reopen_and_compare_legacy(self):
        self.assertIsNone(self.page.evaluate("lab.read()"))
        first = self.load()
        self.page.close()
        p = self.tab()
        self.assertEqual(p.evaluate("lab.read()"), first)
        self.assertEqual(first["files"], self.files)
        self.assertEqual(p.evaluate("legacy(false)"), self.files)
        self.assertEqual([x["reason"] for x in first["links"]], ["verify_restored_link", "project_not_found"])
        self.assertEqual(json.loads(first["files"]["billing"])["model"]["ledger"][0]["total"], "9900")

    def test_preview_only_and_closed_tab_leave_no_import(self):
        p = self.page
        p.evaluate("async files => {window.preview = await lab.prepare(files,null)}", self.files)
        p.close()
        self.page = self.tab()
        self.assertIsNone(self.page.evaluate("lab.read()"))
        self.assertEqual(self.page.evaluate("legacy(false)"), self.files)
        self.assertEqual(self.load()["files"], self.files)

    def test_f004_history_roundtrip(self):
        self.files["core"] = Path(os.environ["F004_BACKUP"]).read_text(encoding="utf-8")
        self.load()
        restored = self.tab().evaluate("lab.read()")["files"]
        self.assertEqual(restored, self.files)
        projects = json.loads(restored["core"])["workspace"]["projects"]
        self.assertEqual([len(p["history"]) for p in projects], [23, 78, 11])

    def test_rollback_discoverable_after_reopen(self):
        p = self.page
        first = self.load()
        p.evaluate("""async () => {
          const v = await lab.read();
          await edit(v,'改訂');
          await lab.reviseRate(v.token,'free',1,'22000');
        }""")
        changed = p.evaluate("lab.read()")
        self.assertNotEqual(changed["files"]["core"], self.files["core"])
        self.assertNotEqual(changed["files"]["billing"], self.files["billing"])
        p.evaluate("async v => (await lab.prepare(v.files,(await lab.read()).token)).commit()", first)
        p.close()
        q = self.tab()
        self.assertEqual(q.evaluate("lab.archiveIds()"), [changed["token"]["epoch"]])
        self.assertEqual(q.evaluate("lab.read()")["files"], self.files)
        saved = q.evaluate("async () => lab.archived((await lab.archiveIds())[0])")
        self.assertEqual(saved, changed)
        q.evaluate("async v => (await lab.prepare(v.files,(await lab.read()).token)).commit()", saved)
        self.assertEqual(q.evaluate("lab.read()")["files"], changed["files"])
        self.assertEqual(len(q.evaluate("lab.archiveIds()")), 2)
        self.assertEqual(q.evaluate("legacy(false)"), self.files)

    def test_abort_after_successful_put_never_reports_success(self):
        p = self.page
        p.evaluate("""() => {
          const original = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function (...args) {
            const req = original.apply(this,args);
            if (this.name === 'billing') req.onsuccess = () => {
              window.wrote = true;
              this.transaction.abort();
            };
            return req;
          };
        }""")
        self.assertEqual(p.evaluate("f => outcome(async () => (await lab.prepare(f,null)).commit())",
                                    self.files), "transaction aborted")
        self.assertTrue(p.evaluate("window.wrote"))
        self.assertIsNone(self.tab().evaluate("lab.read()"))
        q = self.tab()
        q.evaluate("async f => (await lab.prepare(f,null)).commit()", self.files)
        q.evaluate("async () => lab.reviseRate((await lab.read()).token,'free',1,'22000')")
        before = q.evaluate("lab.read()")
        self.assertEqual(p.evaluate("""f => outcome(async () =>
          (await lab.prepare(f,(await lab.read()).token)).commit())""", self.files), "transaction aborted")
        self.assertEqual(q.evaluate("lab.read()"), before)
        self.assertEqual(q.evaluate("lab.archiveIds()"), [])
        self.assertEqual(q.evaluate("legacy(false)"), self.files)

    def test_close_tab_with_writes_in_flight(self):
        p = self.page
        first = self.load()
        p.evaluate("""async () => {
          const v = await lab.read();
          await edit(v,'中断前');
          await lab.reviseRate(v.token,'free',1,'22000');
        }""")
        before = p.evaluate("lab.read()")
        # Keep the transaction open after the final put succeeds. The test
        # closes this tab without calling abort() or resolving the commit.
        p.evaluate("""async f => {
          const plan = await lab.prepare(f,(await lab.read()).token);
          const original = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function (...args) {
            const req = original.apply(this,args);
            if (this.name === 'billing') req.onsuccess = () => {
              const hold = () => { this.get('pending').onsuccess = hold; };
              hold();
              window.pendingWrite = true;
            };
            return req;
          };
          window.write = outcome(plan.commit).then(v => { window.done = v; });
        }""", first["files"])
        p.wait_for_function("() => window.pendingWrite === true")
        self.assertIsNone(p.evaluate("window.done"))
        p.close()
        q = self.tab()
        self.assertEqual(q.evaluate("lab.read()"), before)
        self.assertEqual(q.evaluate("lab.archiveIds()"), [])
        self.assertEqual(q.evaluate("legacy(false)"), self.files)

    def test_restore_does_not_replace_unreadable_data(self):
        self.load()
        p = self.page
        # Simulate an existing unreadable value, distinct from a missing key.
        p.evaluate("""() => new Promise((resolve,reject) => {
          const open = indexedDB.open('phase2-recovery-lab');
          open.onsuccess = () => {
            const tx = open.result.transaction('billing','readwrite');
            tx.objectStore('billing').put(undefined,'current');
            tx.oncomplete = () => {open.result.close();resolve()};
            tx.onabort = () => reject(tx.error);
          };
        })""")
        self.assertEqual(p.evaluate("outcome(lab.read)"), "unreadable record")
        self.assertEqual(p.evaluate("f => outcome(async () => (await lab.prepare(f,null)).commit())",
                                    self.files), "unreadable record")
        self.assertEqual(self.tab().evaluate("outcome(lab.read)"), "unreadable record")
        self.assertEqual(p.evaluate("lab.archiveIds()"), [])

    def test_invalid_backups_fail_before_commit(self):
        first = self.load()
        p = self.page
        failed = p.evaluate("""async () => {
          const {files,token} = await lab.read();
          const rejected = [];
          for (const change of [
            (w,m) => {w.workspace.projects[0].current.project.name='不一致'},
            (w,m) => {m.ledger[0].total='1'},
            (w,m) => {m.ledger[0].tax='0'},
            (w,m) => {m.entries[0].invoiceNo='MISSING'},
            (w,m) => {m.ledger[0].issuer.seal='data:image/png;base64,eA=='},
            (w,m) => {m.company={seal:seal(241)}},
          ]) {
            const core=JSON.parse(files.core), billing=JSON.parse(files.billing);
            change(core,billing.model);
            rejected.push(await outcome(() =>
              lab.prepare({core:JSON.stringify(core),billing:JSON.stringify(billing)},token)));
          }
          return rejected;
        }""")
        self.assertIn("current differs", failed[0])
        self.assertTrue(all("不一致" in msg for msg in failed[1:3]), failed)
        self.assertNotIn("saved", failed)
        self.assertEqual(failed[-1], "oversized seal")
        self.assertEqual(p.evaluate("lab.read()"), first)
        self.assertEqual(p.evaluate("lab.archiveIds()"), [])

    def test_locked_invoice_and_fractional_yen_no_writes(self):
        before = self.load()
        result = self.page.evaluate("""async () => {
          const {token} = await lab.read();
          return [await outcome(() => lab.reviseRate(token,'day',1,'0')),
                  await outcome(() => lab.reviseRate(token,'free',1,'18001'))];
        }""")
        self.assertEqual(result[0], "locked entry")
        self.assertIn("検算", result[1])
        self.assertEqual(self.tab().evaluate("lab.read()"), before)

    def race(self, a, b):
        other = self.tab()
        for tab, action in ((self.page, a), (other, b)):
            tab.evaluate("async () => { const v=await lab.read(); arm(() => " + action + "); }")
        self.page.evaluate("""() => {
          const start = new BroadcastChannel('phase2-start');
          start.postMessage('go');
          start.close();
        }""")
        for tab in (self.page, other):
            tab.wait_for_function("() => window.finished.then(() => true)", polling=50)
        return [tab.evaluate("window.finished") for tab in (self.page, other)]

    def test_two_tabs_revise_same_day(self):
        first = self.load()
        result = self.race("lab.reviseRate(v.token,'free',1,'21000')",
                           "lab.reviseRate(v.token,'free',1,'23000')")
        self.assertCountEqual(result, ["saved", "conflict"])
        final = self.tab().evaluate("lab.read()")
        model = json.loads(final["files"]["billing"])["model"]
        self.assertEqual(model["entries"][1]["unitRateYen"], ["21000", "23000"][result.index("saved")])
        self.assertEqual(model["entries"][1]["revision"], 2)
        self.assertEqual(model["ledger"], json.loads(first["files"]["billing"])["model"]["ledger"])
        self.assertEqual(final["files"]["core"], first["files"]["core"])

    def test_two_tabs_edit_same_project(self):
        first = self.load()
        result = self.race("edit(v,'編集A')", "edit(v,'編集B')")
        self.assertCountEqual(result, ["saved", "conflict"])
        final = self.tab().evaluate("lab.read()")
        record = json.loads(final["files"]["core"])["workspace"]["projects"][0]
        self.assertEqual(record["current"]["project"]["name"], ["編集A", "編集B"][result.index("saved")])
        self.assertEqual(len(record["history"]), 2)
        self.assertEqual(final["files"]["billing"], first["files"]["billing"])

    def test_two_tabs_independent_edits_both_survive(self):
        first = self.load()
        result = self.race("edit(v,'改訂')", "lab.reviseRate(v.token,'free',1,'0')")
        self.assertEqual(result, ["saved", "saved"])
        final = self.tab().evaluate("lab.read()")
        self.assertEqual(final["token"]["core"], first["token"]["core"] + 1)
        self.assertEqual(final["token"]["billing"], 1)
        self.assertEqual(json.loads(final["files"]["billing"])["model"]["entries"][1]["unitRateYen"], "0")
        self.assertEqual(json.loads(final["files"]["core"])["workspace"]["projects"][0]
                         ["current"]["project"]["name"], "改訂")

    def test_same_versions_after_restore_reject_old_tab(self):
        first = self.load()
        q = self.tab()
        q.evaluate("async v => (await lab.prepare(v.files,v.token)).commit()", first)
        after = q.evaluate("lab.read()")
        self.assertEqual(first["files"], after["files"])
        self.assertNotEqual(first["token"]["epoch"], after["token"]["epoch"])
        self.assertEqual(self.page.evaluate("v => outcome(() => edit(v,'古い画面'))", first), "conflict")
        self.assertEqual(self.page.evaluate("v => outcome(() => lab.reviseRate(v.token,'free',1,'0'))",
                                            first), "conflict")
        self.assertEqual(q.evaluate("lab.read()"), after)

    def test_stale_preview_after_either_edit(self):
        self.load()
        p, q = self.page, self.tab()
        for action in ("edit(v,'変更')", "lab.reviseRate(v.token,'free',1,'0')"):
            p.evaluate("""async () => {
              const v = await lab.read();
              window.plan = await lab.prepare(v.files,v.token);
            }""")
            q.evaluate("async () => { const v = await lab.read(); await " + action + " }")
            latest = q.evaluate("lab.read()")
            self.assertEqual(p.evaluate("outcome(plan.commit)"), "conflict")
            self.assertEqual(q.evaluate("lab.read()"), latest)
            self.assertEqual(p.evaluate("lab.archiveIds()"), [])

    def test_two_tabs_replace_pair(self):
        first = self.load()
        # Same generation and entry revisions, two different incoming pairs.
        def replacement(name, rate):
            return """(async () => {
                const core = JSON.parse(v.files.core), billing = JSON.parse(v.files.billing);
                const p = core.workspace.projects[0];
                p.current.project.name = p.history[0].data.project.name = '%s';
                billing.model.entries[1].unitRateYen = '%s';
                const files = {core:JSON.stringify(core),billing:JSON.stringify(billing)};
                return (await lab.prepare(files,v.token)).commit();
            })()""" % (name, rate)

        result = self.race(replacement("甲", "21000"), replacement("乙", "22000"))
        self.assertCountEqual(result, ["saved", "conflict"])
        final = self.tab().evaluate("lab.read()")["files"]
        name = json.loads(final["core"])["workspace"]["projects"][0]["current"]["project"]["name"]
        rate = json.loads(final["billing"])["model"]["entries"][1]["unitRateYen"]
        self.assertEqual((name, rate), [("甲", "21000"), ("乙", "22000")][result.index("saved")])
        self.assertEqual(self.page.evaluate("lab.archiveIds()"), [first["token"]["epoch"]])
        self.assertEqual(self.page.evaluate("key => lab.archived(key)", first["token"]["epoch"]), first)

    def test_no_replacement_if_archive_cannot_be_written(self):
        first = self.load()
        p = self.page
        p.evaluate("v => edit(v,'復元前')", first)
        before = p.evaluate("lab.read()")
        # Injection, not a measurement of a device's storage quota.
        failure = p.evaluate("""async files => {
          const old = IDBObjectStore.prototype.add;
          IDBObjectStore.prototype.add = function (...args) {
            if (this.name === 'archive') throw new DOMException('archive full','QuotaExceededError');
            return old.apply(this,args);
          };
          return outcome(async () => (await lab.prepare(files,(await lab.read()).token)).commit());
        }""", self.files)
        self.assertEqual(failure, "archive full")
        self.assertEqual(self.tab().evaluate("lab.read()"), before)
        self.assertEqual(p.evaluate("lab.archiveIds()"), [])


class Restart(unittest.TestCase):
    def test_restart_with_current_and_archived_records(self):
        name = BrowserCase.browser_name
        with tempfile.TemporaryDirectory() as profile, sync_playwright() as pw:
            def launch():
                ctx = getattr(pw, name).launch_persistent_context(
                    profile, executable_path=os.getenv(name.upper() + "_PATH"))
                offline(ctx)
                tab = ctx.new_page()
                tab.goto(URL)
                tab.evaluate(SCRIPT)
                return tab

            p = launch()
            try:
                files = p.evaluate("legacy(true)")
                p.evaluate("async f => (await lab.prepare(f,null)).commit()", files)
                p.evaluate("async () => lab.reviseRate((await lab.read()).token,'free',1,'0')")
                changed = p.evaluate("lab.read()")
                p.evaluate("async f => (await lab.prepare(f,(await lab.read()).token)).commit()", files)
                current = p.evaluate("lab.read()")
            finally:
                p.context.close()
            q = launch()
            try:
                self.assertEqual(q.evaluate("lab.read()"), current)
                self.assertEqual(q.evaluate("legacy(false)"), files)
                self.assertEqual(q.evaluate("async () => lab.archived((await lab.archiveIds())[0])"), changed)
            finally:
                q.context.close()
