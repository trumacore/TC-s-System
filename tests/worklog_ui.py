"""Same input form. Only this isolated build can write into the Phase 2 pair."""
import json
import subprocess

from playwright.sync_api import expect

from phase2_browser import LabCase, ROOT, URL, bundle

HARNESS = bundle(("worklog-store",),
                 "window.openWorklog=load('integration/worklog-store.cjs').openWorklog;")
WORKLOG = subprocess.check_output(["node", "-e", """
const {render}=require('./labs/billing/_source/build.js');
const store=require('node:fs').readFileSync('integration/worklog-view.js','utf8');
process.stdout.write(render(store));
"""], cwd=ROOT).decode("utf-8")


def model(view):
    return json.loads(view["files"]["billing"])["model"]


class Worklog(LabCase):
    def setUp(self):
        super().setUp()
        data = json.loads(self.files["billing"])
        data["model"]["clients"][0].update(rate="18000", cutoff="20")
        self.files["billing"] = json.dumps(data)
        self.original = self.load()

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def editor(self):
        p = self.ctx.new_page()
        p.set_default_timeout(6000)
        p.on("pageerror", lambda err: self.errors.append(str(err)))
        p.goto(URL)
        p.evaluate(HARNESS)
        p.evaluate("""async () => {
          Object.defineProperty(window,'localStorage',{get(){throw Error('wrong storage')}});
          window.worklogSession=await openWorklog();
        }""")
        p.set_content(WORKLOG)
        expect(p.locator("#storage-note")).to_contain_text("共通保存の試験中")
        return p

    def enter(self, p, date="2026-12-15", client="架空宛先"):
        p.fill("[name=workDate]", date)
        p.fill("#entry [name=client]", client)
        p.locator("#entry [name=client]").blur()

    def test_save_selected_days_correct_one_and_restore(self):
        p = self.editor()
        self.enter(p)
        p.once("dialog", lambda dialog: dialog.accept())
        p.click("#multi")
        for day in ("15", "16"):
            p.click(f'[data-date="2026-12-{day}"]')
        p.fill("#entry [name=client]", "架空宛先")
        p.locator("#entry [name=client]").blur()
        self.assertEqual(p.input_value("[name=unitRateYen]"), "18000")
        p.click("#confirm")
        expect(p.locator("#entry-note")).to_contain_text("日報を確定")
        view = self.page.evaluate("lab.read()")
        self.assertEqual(view["token"]["billing"], 1)
        rows = model(view)["entries"][-2:]
        self.assertEqual([r["workDate"] for r in rows], ["2026-12-15", "2026-12-16"])
        p.click('[data-date="2026-12-16"]')
        p.fill("[name=quantity]", "0.5")
        p.select_option("[name=toll]", "one")
        p.fill("[name=tollYen]", "880")
        p.fill("[name=rule]", "片道")
        p.check("[name=verified]")
        p.click("#confirm")
        expect(p.locator("#entry-note")).to_contain_text("日報を確定")
        p.close()
        saved = self.page.evaluate("lab.read()")
        self.assertEqual(saved["files"]["core"], self.files["core"])
        self.assertEqual(saved["token"]["billing"], 2)
        self.assertEqual(model(saved)["ledger"], model(self.original)["ledger"])
        first, second = model(saved)["entries"][-2:]
        self.assertEqual(first, rows[0])
        self.assertEqual((second["id"], second["revision"], second["quantity"], second["travel"]["tollYen"]),
                         (rows[1]["id"], 2, "0.5", "880"))
        self.page.evaluate("""async () => {
          const file = await lab.backup();
          const plan=await lab.previewFiles([new File([file.json],file.name)]);
          await plan.commit({replaceConfirmed:true});
        }""")
        self.assertEqual(self.page.evaluate("lab.read()")["files"], saved["files"])
        self.assertEqual(self.editor().evaluate("worklogSession.read()"), model(saved))
        self.assertEqual(self.page.evaluate("legacy(false)")["core"], self.files["core"])

    def test_stale_tab_keeps_input_and_cannot_add_a_client(self):
        first, other = self.editor(), self.editor()
        self.enter(first)
        self.enter(other, client="追加しない会社")
        other.fill("[name=unitRateYen]", "20000")
        first.click("#plan")
        expect(first.locator("#entry-note")).to_contain_text("予定を保存")
        before = self.page.evaluate("lab.read()")
        self.assertTrue(model(before)["entries"][-1]["planned"])
        other.click("#confirm")
        expect(other.locator("#entry-note")).to_contain_text("読み直し")
        self.assertEqual(other.input_value("#entry [name=client]"), "追加しない会社")
        self.assertEqual(self.page.evaluate("lab.read()"), before)

    def test_restore_same_version_still_rejects_old_edit(self):
        p = self.editor()
        self.enter(p)
        self.page.evaluate("async v => (await lab.prepare(v.files,v.token)).commit()", self.original)
        restored = self.page.evaluate("lab.read()")
        self.assertNotEqual(restored["token"]["epoch"], self.original["token"]["epoch"])
        p.click("#confirm")
        expect(p.locator("#entry-note")).to_contain_text("読み直し")
        self.assertEqual(self.page.evaluate("lab.read()"), restored)

    def test_abort_keeps_old_pair_and_allows_retry_after_project_change(self):
        p = self.editor()
        self.enter(p, client="架空新規")
        self.page.evaluate("async () => edit(await lab.read(),'現場の変更')")
        updated = self.page.evaluate("lab.read()")
        p.evaluate("""() => {
          const put=IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put=function(...args){
            const req=put.apply(this,args);
            if(this.name==='billing'){
              IDBObjectStore.prototype.put=put;
              req.onsuccess=()=>this.transaction.abort();
            }
            return req;
          };
        }""")
        p.click("#save-draft")
        expect(p.locator("#entry-note")).to_contain_text("保存できません")
        self.assertEqual(self.page.evaluate("lab.read()"), updated)
        self.assertEqual(p.evaluate("worklogSession.read()"), model(self.original))
        p.click("#save-draft")
        expect(p.locator("#entry-note")).to_contain_text("下書きを保存")
        saved = self.page.evaluate("lab.read()")
        self.assertEqual(saved["files"]["core"], updated["files"]["core"])
        data = model(saved)
        self.assertEqual(data["clients"][-1]["label"], "架空新規")
        self.assertEqual(data["entries"][-1]["clientId"], data["clients"][-1]["id"])
        self.assertEqual(data["entries"][-1]["status"], "draft")

    def test_issued_day_and_failed_batch_are_unchanged(self):
        p = self.editor()
        outcomes = p.evaluate("""async () => {
          const s=worklogSession, [locked,open]=s.read().entries;
          const change=(days,editId=null)=>outcome(()=>s.save({days,editId}));
          const day={...open, id:"new", projectId:undefined};
          return [await change([{...locked, revision:2, unitRateYen:'0'}], locked.id),
                  await change([{...open,revision:2,projectId:'other'}], open.id),
                  await change([day,{...day,id:'bad',unitRateYen:'18001'}]),
                  await change([day,day]),
                  await change([{...open,revision:3}],open.id)];
        }""")
        self.assertNotIn("saved", outcomes)
        self.assertIn("検算", outcomes[2])
        self.assertEqual(outcomes[-1], "conflict")
        self.assertEqual(self.page.evaluate("lab.read()"), self.original)
