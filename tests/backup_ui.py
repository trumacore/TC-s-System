"""Production backup UI, two isolated mobile profiles, only synthetic data."""
import estimate_ui
from playwright.sync_api import expect
from quantity_ui import BrowserCase, HTML, URL
from quote_ui import fixture

PASS = "一括テスト用ファイル-2026"


def upload(data):
    return {"name": "test.tcs", "mimeType": "application/octet-stream", "buffer": data}


class FullBackup(BrowserCase):
    output = estimate_ui.Estimates.output
    act = estimate_ui.Estimates.act
    fill = estimate_ui.Estimates.fill
    field_in = estimate_ui.Estimates.field_in
    preview = estimate_ui.Estimates.preview
    issue = estimate_ui.Estimates.issue
    party = estimate_ui.Estimates.party
    add_client = estimate_ui.Estimates.add_client
    company = estimate_ui.Estimates.company
    create = estimate_ui.Estimates.create

    def other_page(self, tablet=False):
        ctx = self.page.context
        if tablet:
            ctx = self.browser.new_context(viewport={"width": 820, "height": 1180},
                                           is_mobile=True, has_touch=True, locale="ja-JP")
            self.addCleanup(ctx.close)
            ctx.route("**/*", lambda r: r.fulfill(body=HTML, content_type="text/html; charset=utf-8")
                      if r.request.url == URL else r.abort())
        other = ctx.new_page()
        other.set_default_timeout(6000)
        other.on("pageerror", lambda e: self.errors.append(str(e)))
        other.on("dialog", self.confirm)
        other.goto(URL)
        other.wait_for_selector('#status[data-state=saved]')
        return other

    def raw(self, db="tcs-recovered"):
        return self.page.evaluate("""async name=>{
          const db=await new Promise((resolve,reject)=>{
            const r=indexedDB.open(name);
            r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
          });
          try {
            const tables=Array.from(db.objectStoreNames);
            const tx=db.transaction(tables);
            const rows=tables.map(k=>[k,tx.objectStore(k).getAll()]);
            return await new Promise((resolve,reject)=>{
              tx.oncomplete=()=>resolve(Object.fromEntries(rows.map(([k,r])=>[k,r.result])));
              tx.onabort=()=>reject(tx.error);
            });
          } finally {db.close();}
        }""", db)

    def start_safe(self, action):
        self.page.tap("#settings")
        self.page.tap(f"[data-backup={action}]")
        expect(self.page.locator("#safe-dialog")).to_be_visible()

    def safe(self, action):
        self.page.tap(f"[data-safe={action}]")
        self.wait_safe()

    def wait_safe(self):
        self.page.wait_for_function("() => !document.querySelector('#safe-dialog[aria-busy=true]')",
                                    timeout=15000)
        self.assertTrue(self.page.evaluate("""() => {
          const d=document.querySelector('#safe-dialog');
          return !d || (d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().bottom<=innerHeight);
        }"""))

    def save_file(self):
        with self.page.expect_download() as result:
            self.safe("download")
        self.assertTrue(result.value.suggested_filename.endswith(".tcs"))
        content = result.value.path().read_bytes()
        self.assertTrue(content.startswith(b"TCSB0001"))
        return content

    def check(self, data):
        self.page.set_input_files("#safe-check", upload(data))
        self.wait_safe()

    def pack(self):
        self.start_safe("create")
        self.page.fill("#safe-password", PASS)
        self.page.fill("#safe-repeat", PASS)
        self.safe("prepare")
        expect(self.page.locator("[data-safe=download]")).to_be_visible()
        self.assertEqual(self.page.locator("#safe-password").count(), 0)
        data = self.save_file()
        self.check(data)
        expect(self.page.locator("#safe-result")).to_contain_text("一致しました")
        self.safe("close")
        return data

    def unlock(self, data, password=PASS):
        self.page.set_input_files("#safe-file", upload(data))
        self.page.fill("#safe-password", password)
        self.safe("prepare")

    def inspect(self, data):
        self.start_safe("restore")
        self.unlock(data)
        expect(self.page.locator(".safe-list")).to_be_visible()

    def protect(self, data):
        self.inspect(data)
        apply = self.page.locator("[data-safe=apply]")
        expect(apply).to_be_disabled()
        copy = self.save_file()
        self.check(data)
        expect(apply).to_be_disabled()
        expect(self.page.locator("#safe-dialog")).to_contain_text("一致しません")
        self.check(copy)
        expect(apply).to_be_enabled()
        return copy

    def accept_restore(self):
        self.safe("apply")
        expect(self.page.locator("#safe-dialog")).to_have_count(0)
        self.assertIn("一括復元しました", self.dialogs[-1])
        self.page.reload()
        self.ready()

    def test_phone_to_fresh_tablet_resave_and_reprint_identical_original(self):
        seed = fixture()
        seed["masters"].append(dict(kind="item", id="joint", name="目地", archived=False, defaultMode="linear"))
        self.state(seed)
        self.page.reload()
        self.ready()
        self.click("#settings")
        seal = self.company()
        self.party("clients")
        self.add_client("見本商事", "試験A")
        self.add_client("見本産業", "試験B")
        self.party("close")
        self.output()
        self.act("new")
        self.fill(recipient="見本商事 御中", projectName="外壁", number="T-001")
        self.fill(0, name="施工 1式", unitPrice="28000", unit="")
        self.act("stamp")
        original = self.issue()
        self.assertIn(seal, original)
        self.act("copy")
        self.fill(number="T-002")
        self.act("save")
        data = self.pack()
        docs = self.raw("tcs-output")["documents"]
        self.assertEqual(len(docs), 4)
        self.assertEqual(self.raw()["meta"], [])
        for value in ("見本商事", "施工店", "private-material", "123456", seal, PASS):
            self.assertNotIn(value.encode(), data)
        phone = self.page
        self.page = self.other_page(tablet=True)
        self.assertIsNone(self.state())
        self.inspect(data)
        self.assertEqual(self.raw()["documents"], [])
        self.assertEqual(self.page.locator("#safe-check").count(), 0)
        self.accept_restore()
        target = self.raw()
        self.assertEqual(target["workspace"], [seed])
        self.assertEqual(target["documents"], docs)
        self.assertEqual(len(target["meta"]), 1)
        self.output()
        self.act("list")
        self.page.locator(".est-row").filter(has_text="T-001").tap()
        expect(self.page.locator("#est-state")).to_have_text("発行済み")
        self.assertEqual(self.preview(), original)
        estimate_ui.Estimates.close(self)
        self.click("#nav [data-view=takeoff]")
        self.click("[data-tk=plus]")
        self.page.wait_for_function("() => document.querySelector('#status').getAttribute('aria-busy')==='false'")
        self.assertEqual(self.raw()["workspace"][0]["generation"], 2)
        self.click("#settings")
        self.party("company")
        self.page.fill("#party-company [name=issuer]", "復元後の変更")
        self.party("save-company")
        expect(self.page.locator("#party-dialog")).to_have_count(0)
        self.assertNotEqual(self.raw()["documents"], docs)
        self.output()
        self.act("list")
        self.page.locator(".est-row").filter(has_text="T-001").tap()
        expect(self.page.locator("#est-state")).to_have_text("発行済み")
        self.assertEqual(self.preview(), original)
        estimate_ui.Estimates.close(self)
        self.pack()
        self.assertIsNone(self.state())
        self.page = phone
        self.assertEqual(self.raw("tcs-output")["documents"], docs)
        self.assertEqual(self.state(), seed)

    def test_password_integrity_and_cancel_are_read_only(self):
        self.start_safe("create")
        self.page.fill("#safe-password", PASS)
        self.page.fill("#safe-repeat", PASS+"0")
        self.safe("prepare")
        expect(self.page.locator("#safe-dialog")).to_contain_text("一致しません")
        self.safe("close")
        empty = self.pack()
        self.start_safe("restore")
        self.unlock(empty, PASS+"1")
        expect(self.page.locator("#safe-dialog")).to_contain_text("パスワードが一致しない")
        self.unlock(empty[:-1])
        expect(self.page.locator("#safe-dialog")).to_contain_text("破損")
        self.unlock(b'{"version":1}')
        expect(self.page.locator("#safe-dialog")).to_contain_text("一括バックアップ")
        self.assertEqual(self.page.locator("[data-safe=apply]").count(), 0)
        self.unlock(empty)
        expect(self.page.locator("#safe-dialog")).to_contain_text("復元は不要")
        self.safe("close")
        self.assertEqual(self.raw(), {"meta": [], "workspace": [], "documents": []})
        self.assertIsNone(self.state())

    def test_documents_without_project_verified_replacement_and_rollback(self):
        empty = self.pack()
        self.output()
        self.create()
        self.act("save")
        prior = self.raw("tcs-output")
        self.assertIsNone(self.state())
        copy = self.protect(empty)
        expect(self.page.locator(".safe-list")).to_contain_text("削除 1件")
        self.accept = False
        self.safe("apply")
        self.assertEqual(self.raw("tcs-output"), prior)
        self.assertEqual(self.raw()["meta"], [])
        self.accept = True
        self.accept_restore()
        cleared = self.raw()
        self.assertEqual(cleared["documents"], [])
        self.inspect(copy)
        self.accept_restore()
        self.assertEqual(self.raw()["documents"], prior["documents"])
        self.assertNotEqual(cleared["meta"], self.raw()["meta"])
        self.assertEqual(self.raw("tcs-output"), prior)

    def test_changed_document_after_preview_blocks_commit(self):
        empty = self.pack()
        self.output()
        self.create()
        self.act("save")
        self.protect(empty)
        other = self.other_page()
        other.tap("#nav [data-view=output]")
        self.act("list", other)
        self.act("open", other)
        other.fill("#estimate-form [name=projectName]", "別画面で変更")
        self.act("save", other)
        self.safe("apply")
        expect(self.page.locator("#safe-dialog")).to_contain_text("データが変わりました")
        self.assertEqual(self.raw()["meta"], [])
        self.assertEqual(self.raw("tcs-output")["documents"][0]["inputs"]["projectName"], "別画面で変更")

    def blocked_estimate(self, data, reason, difference):
        self.inspect(data)
        expect(self.page.locator("#safe-blocked")).to_contain_text("復元できません")
        expect(self.page.locator("#safe-estimates summary")).to_contain_text("差額 " + difference)
        item = self.page.locator("#safe-estimates li")
        expect(item).to_be_visible()
        expect(item).to_contain_text(reason)
        expect(item).to_contain_text("A-101")
        expect(self.page.locator("[data-safe=apply], [data-safe=download], #safe-check")).to_have_count(0)
        return item

    def test_older_file_cannot_remove_or_unissue_original(self):
        empty = self.pack()
        self.output()
        self.create()
        self.act("save")
        draft = self.pack()
        estimate_ui.Estimates.reopen(self)
        original = self.issue()
        prior = self.raw("tcs-output")
        for data, reason in [(empty, "原本の欠落"), (draft, "下書きに戻る")]:
            self.blocked_estimate(data, reason, "−¥33,000")
            self.safe("close")
            self.assertEqual(self.raw("tcs-output"), prior)
            self.assertEqual(self.raw()["meta"], [])
        estimate_ui.Estimates.reopen(self)
        self.assertEqual(self.preview(), original)

    def test_divergent_original_on_another_device_shows_amounts_and_safe_text(self):
        self.output()
        self.create()
        self.fill(0, quantity="1", unitPrice="200", discount="")
        self.act("save")
        draft = self.pack()
        estimate_ui.Estimates.reopen(self)
        original = self.issue()
        prior = self.raw("tcs-output")
        phone = self.page
        self.page = self.other_page(tablet=True)
        self.inspect(draft)
        self.accept_restore()
        self.output()
        self.act("list")
        self.act("open")
        recipient = '<img src="test">別の宛先'
        self.fill(recipient=recipient, date="2026-12-02")
        self.fill(0, unitPrice="100")
        self.issue()
        altered = self.pack()
        self.page = phone
        self.page.set_viewport_size({"width": 320, "height": 720})
        item = self.blocked_estimate(altered, "原本の変更", "−¥110")
        expect(self.page.locator("#safe-estimates summary")).to_contain_text("端末 ¥220 → ファイル ¥110")
        for text in ("見本工業 御中", recipient, "明細", "2026-12-01", "2026-12-02", "税込 ¥220", "税込 ¥110"):
            expect(item).to_contain_text(text)
        expect(self.page.locator("#safe-estimates img")).to_have_count(0)
        self.safe("close")
        self.assertEqual(self.raw("tcs-output"), prior)
        self.assertEqual(self.raw()["meta"], [])
        estimate_ui.Estimates.reopen(self)
        self.assertEqual(self.preview(), original)

    def test_new_number_for_identical_work_survives_verified_restore(self):
        self.output()
        self.create()
        self.issue()
        first = self.pack()
        estimate_ui.Estimates.reopen(self)
        self.act("copy")
        self.fill(number="A-102", date="2026-12-01")
        self.issue()
        both = self.pack()
        originals = self.raw("tcs-output")["documents"]
        self.page = self.other_page(tablet=True)
        self.inspect(first)
        self.accept_restore()
        self.protect(both)
        expect(self.page.locator("#safe-blocked")).to_have_count(0)
        expect(self.page.locator("#safe-estimates summary")).to_contain_text("差額 ＋¥33,000")
        self.accept_restore()
        self.assertEqual(self.raw()["documents"], originals)

    def test_issuing_in_other_tab_after_control_copy_blocks_restore(self):
        empty = self.pack()
        self.output()
        self.create()
        self.act("save")
        self.protect(empty)
        original_tab = self.page
        self.page = self.other_page()
        self.output()
        self.act("list")
        self.act("open")
        self.issue()
        issued = self.raw("tcs-output")
        self.page = original_tab
        self.safe("apply")
        expect(self.page.locator("#safe-dialog")).to_contain_text("データが変わりました")
        self.assertEqual(self.raw()["meta"], [])
        self.assertEqual(self.raw("tcs-output"), issued)

    def test_unreadable_file_or_control_copy_never_enables_replacement(self):
        empty = self.pack()
        self.output(fixture())
        self.create()
        self.act("save")
        prior = self.raw("tcs-output")
        self.start_safe("restore")

        def unavailable():
            self.page.evaluate("""() => {
              const read=File.prototype.arrayBuffer;
              File.prototype.arrayBuffer=async function(...args){
                if(this.name==='test.tcs'){
                  File.prototype.arrayBuffer=read;
                  throw new DOMException('unavailable','NotReadableError');
                }
                return read.apply(this,args);
              };
            }""")

        unavailable()
        self.unlock(empty)
        warning = self.page.locator("#safe-dialog [role=status]")
        expect(warning).to_contain_text("ファイルを読み取れません")
        apply = self.page.locator("[data-safe=apply]")
        expect(apply).to_have_count(0)
        self.unlock(empty)
        copy = self.save_file()
        self.check(copy)
        expect(apply).to_be_enabled()
        unavailable()
        self.check(empty)
        expect(warning).to_contain_text("ファイルを読み取れません")
        expect(apply).to_be_disabled()
        self.check(copy)
        expect(apply).to_be_enabled()
        self.safe("close")
        self.assertEqual(self.raw("tcs-output"), prior)
        self.assertEqual(self.state(), fixture())
        self.assertEqual(self.raw()["meta"], [])

    def test_abort_after_clear_and_workspace_put_rolls_back_both_stores(self):
        self.output(fixture())
        self.create()
        self.act("save")
        data = self.pack()
        self.page = self.other_page(tablet=True)
        self.inspect(data)
        self.accept_restore()
        self.output()
        self.act("list")
        self.act("open")
        self.fill(projectName="復元前の現場")
        self.act("save")
        self.click("#nav [data-view=takeoff]")
        self.click("[data-tk=plus]")
        self.page.wait_for_function("() => document.querySelector('#status').getAttribute('aria-busy')==='false'")
        prior = self.raw()
        self.assertEqual(prior["workspace"][0]["generation"], 2)
        self.protect(data)
        self.page.evaluate("""() => {
          const add=IDBObjectStore.prototype.add;
          IDBObjectStore.prototype.add=function(...args){
            if(this.name==='documents' && this.transaction.db.name==='tcs-recovered'){
              IDBObjectStore.prototype.add=add;
              throw new DOMException('test','QuotaExceededError');
            }
            return add.apply(this,args);
          };
        }""")
        self.safe("apply")
        expect(self.page.locator("#safe-dialog")).to_contain_text("空き容量")
        self.assertEqual(self.raw(), prior)
        self.accept_restore()
        self.assertEqual(self.raw()["workspace"][0]["generation"], 3)
        self.assertEqual(self.raw()["documents"][0]["inputs"]["projectName"], "外壁改修工事")

    def test_stale_tab_cannot_save_after_restore_even_on_equal_revision(self):
        self.output(fixture())
        self.create()
        self.act("save")
        data = self.pack()
        other = self.other_page()
        other.tap("#nav [data-view=output]")
        self.act("list", other)
        self.act("open", other)
        other.fill("#estimate-form [name=projectName]", "古いタブ")
        self.click("#settings")
        self.party("clients")
        self.add_client("新規の試験先", "試験")
        self.party("close")
        self.protect(data)
        self.accept_restore()
        prior = self.raw()
        self.act("save", other)
        expect(other.locator("#estimates")).to_contain_text("開き直し")
        self.assertEqual(self.raw(), prior)

    def test_invalid_original_is_not_silently_omitted(self):
        self.output()
        self.create()
        self.issue()
        self.page.evaluate("""async () => {
          const db=await new Promise(resolve=>{
            const r=indexedDB.open('tcs-output');r.onsuccess=()=>resolve(r.result);
          });
          const tx=db.transaction('documents','readwrite'),s=tx.objectStore('documents');
          const r=s.getAll();
          r.onsuccess=()=>{const row=r.result[0];row.original.summary.gross++;s.put(row);};
          await new Promise(resolve=>tx.oncomplete=resolve);
          db.close();
        }""")
        self.start_safe("create")
        self.page.fill("#safe-password", PASS)
        self.page.fill("#safe-repeat", PASS)
        self.safe("prepare")
        expect(self.page.locator("#safe-dialog")).to_contain_text("再計算")
        self.assertEqual(self.page.locator("[data-safe=download]").count(), 0)
        self.assertEqual(self.raw()["meta"], [])

    def test_changed_workspace_same_generation_blocks_restore_and_escapes_display(self):
        data = self.pack()
        seed = fixture()
        project = seed["projects"][0]["current"]["project"]
        project["name"] = '<img src="test">試験現場'
        self.state(seed)
        self.page.reload()
        self.ready()
        self.protect(data)
        self.page.locator(".safe-list summary").first.tap()
        expect(self.page.locator(".safe-list")).to_contain_text(project["name"])
        self.assertEqual(self.page.locator(".safe-list img").count(), 0)
        project["name"] = "別の変更"
        self.state(seed)
        self.safe("apply")
        expect(self.page.locator("#safe-dialog")).to_contain_text("データが変わりました")
        self.assertEqual(self.raw()["meta"], [])
        self.assertEqual(self.state(), seed)

    def test_first_restore_abort_leaves_legacy_storage_and_route_unchanged(self):
        empty = self.pack()
        seed = fixture()
        self.output(seed)
        self.create()
        self.act("save")
        docs = self.raw("tcs-output")
        self.protect(empty)
        self.page.evaluate("""() => {
          const put=IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put=function(...args){
            const request=put.apply(this,args);
            if(this.name==='meta'){
              const tx=this.transaction;
              request.addEventListener('success',()=>tx.abort());
            }
            return request;
          };
        }""")
        self.safe("apply")
        expect(self.page.locator("#safe-dialog [role=status]")).to_be_visible()
        self.page.reload()
        self.ready()
        self.assertEqual(self.raw(), {"meta": [], "workspace": [], "documents": []})
        self.assertEqual(self.raw("tcs-output"), docs)
        self.assertEqual(self.state(), seed)
        self.output()
        self.act("list")
        expect(self.page.locator(".est-row")).to_have_count(1)

    def test_older_workspace_history_and_legacy_json_after_full_restore(self):
        import count_ui
        import json
        seed = count_ui.fixture(20, 201)
        self.output(seed)
        self.create()
        self.act("save")
        data = self.pack()
        self.page = self.other_page(tablet=True)
        self.inspect(data)
        expect(self.page.locator(".safe-list")).to_contain_text("201版")
        self.accept_restore()
        target = self.raw()
        self.inspect(data)
        expect(self.page.locator("#safe-dialog")).to_contain_text("復元は不要")
        self.safe("close")
        with self.page.expect_download() as result:
            self.click("[data-action=backup]")
        old = json.loads(result.value.path().read_bytes())
        self.assertEqual(old["format"], "fortress-core-backup")
        self.assertNotIn("documents", old)
        self.assertEqual(old["workspace"]["projects"], seed["projects"])
        self.page.set_input_files("#restore-file", estimate_ui.backup_file(fixture("manual")))
        self.page.wait_for_selector("#restore-preview")
        with self.page.expect_download():
            self.click("[data-action=protect]")
        self.page.check("#saved-copy")
        self.click("[data-action=import]")
        self.assertEqual(self.raw()["documents"], target["documents"])
        self.assertEqual(self.raw()["workspace"][0]["projects"], fixture("manual")["projects"])

    def test_unsupported_environment_and_trial_offer_no_plaintext_substitute(self):
        self.page.add_init_script("Object.defineProperty(navigator,'locks',{value:undefined})")
        self.page.reload()
        self.ready()
        self.click("#settings")
        self.assertEqual(self.page.locator("[data-backup]").count(), 0)
        expect(self.page.locator(".safe-panel")).to_contain_text("使えません")
        self.output()
        self.create()
        self.act("save")
        prior = self.raw("tcs-output")
        self.assertEqual(len(prior["documents"]), 1)
        self.page.route(URL+"?demo", lambda r: r.fulfill(body=HTML, content_type="text/html; charset=utf-8"))
        self.page.goto(URL+"?demo")
        self.page.wait_for_selector("#status[data-state=demo]")
        self.page.tap("#settings")
        self.assertEqual(self.page.locator(".safe-panel").count(), 0)
        self.assertEqual(self.raw("tcs-output"), prior)

    def test_share_only_on_tap_sends_same_encrypted_file_to_mock(self):
        self.page.evaluate("""() => {
          window.sent=[];
          Object.defineProperty(navigator,'canShare',{value: ({files})=>files.length===1});
          Object.defineProperty(navigator,'share',{value: async ({files})=>{
            const bytes=new Uint8Array(await files[0].arrayBuffer());
            sent.push([files[0].name,Array.from(bytes)]);
          }});
        }""")
        self.start_safe("create")
        self.page.fill("#safe-password", PASS)
        self.page.fill("#safe-repeat", PASS)
        self.safe("prepare")
        data = self.save_file()
        self.assertEqual(self.page.evaluate("sent"), [])
        self.safe("share")
        name, contents = self.page.evaluate("sent[0]")
        self.assertTrue(name.endswith(".tcs"))
        self.assertEqual(bytes(contents), data)
