"""Offline device-sized tests of the bundled app and actual IndexedDB."""
import copy
import csv
import io
import json

from playwright.sync_api import expect
from quantity_ui import BrowserCase, HTML, URL
from quote_ui import fixture
from recovery_ui import file as backup_file


class Estimates(BrowserCase):
    def output(self, seed=None):
        if seed:
            self.state(seed)
            self.page.reload()
            self.ready()
        self.page.tap("#nav [data-view=output]")
        expect(self.page.locator("[data-doc=new]")).to_be_visible()

    def act(self, key, page=None):
        p = page or self.page
        p.locator(f'[data-doc="{key}"]:visible').first.tap()
        expect(p.locator("#estimates")).not_to_have_attribute("aria-busy", "true")

    def field_in(self, key, row=None):
        parent = "#estimate-form" if row is None else f'[data-row="{row}"]'
        return self.page.locator(f'{parent} [name="{key}"]')

    def fill(self, row=None, **values):
        for k, v in values.items():
            control = self.field_in(k, row)
            if control.evaluate("el=>el.tagName==='SELECT'"):
                control.select_option(v)
            else:
                control.fill(v)

    def create(self):
        self.act("new")
        self.fill(projectName="外壁改修工事", recipient="見本工業 御中", issuer="施工店\n見本営業所",
                  number="A-101", date="2026-12-01", validity="30日間", notes="材料支給\n既存撤去済み")
        self.fill(0, name="打ち手間", specification="変成 10×10mm", quantity="120.5",
                  unit="m", unitPrice="250", discount="125")

    def test_saved_project_never_labels_a_changed_estimate_as_saved(self):
        p = self.page
        self.output(fixture())
        self.create()
        status = p.locator("#status")
        expect(status).not_to_contain_text("保存済み")
        expect(p.locator("#est-state")).to_have_text("未保存")
        self.act("save")
        expect(p.locator("#est-state")).to_have_text("保存済み")
        self.fill(0, unitPrice="300")
        expect(status).not_to_contain_text("保存済み")
        expect(p.locator("#est-state")).to_have_text("未保存")
        self.accept = False
        self.act("back")
        expect(self.field_in("unitPrice", 0)).to_have_value("300")
        self.accept = True
        p.tap("#nav [data-view=home]")
        expect(status).to_contain_text("端末内保存済み")

    def preview(self, page=None):
        p = page or self.page
        # Capture the raw input to the draft viewer and compare its text
        # with the interactive surface as well as the downloaded file.
        p.evaluate("""() => {
          window.draftHTML = null;
          if (window.originalParse) return;
          window.originalParse = DOMParser.prototype.parseFromString;
          DOMParser.prototype.parseFromString = function(source, type) {
            if (type === "text/html") window.draftHTML = source;
            return window.originalParse.call(this, source, type);
          };
        }""")
        self.act("preview", p)
        if p.locator("#est-document .est-paper").count():
            doc = p.locator("#est-document .est-paper")
            expect(doc.locator(".sum")).to_be_visible()
            self.assertTrue(doc.evaluate("""e=>e.shadowRoot.querySelector('main').textContent ===
                originalParse.call(new DOMParser(),draftHTML,'text/html').querySelector('main').textContent"""))
            return p.evaluate("draftHTML")
        expect(p.frame_locator("#est-document iframe").locator(".sum")).to_be_visible()
        return p.get_attribute("#est-document iframe", "srcdoc")

    def close(self):
        self.page.tap("#est-document .out-view-bar > button:first-child")
        expect(self.page.locator("#est-document")).to_be_hidden()

    def issue(self):
        html = self.preview()
        self.act("issue")
        expect(self.page.locator("#est-state")).to_have_text("発行済み")
        return html

    def download(self, key):
        with self.page.expect_download() as file:
            self.act(key)
        return file.value.path().read_text(encoding="utf-8-sig")

    def reopen(self):
        self.page.reload()
        self.ready()
        self.output()
        self.act("list")
        self.act("open")

    def test_standalone_draft_reopen_edit_issue_copy_and_reprint(self):
        self.output()
        self.create()
        self.act("save")
        self.reopen()
        self.assertEqual(self.field_in("issuer").input_value(), "施工店\n見本営業所")
        self.assertEqual(self.field_in("notes").input_value(), "材料支給\n既存撤去済み")
        self.assertIn("33,000", self.page.inner_text("#est-gross"))
        self.fill(0, quantity="121")
        self.act("save")
        self.reopen()
        self.assertEqual(self.field_in("quantity", 0).input_value(), "121")
        original = self.issue()
        for text in ["A-101", "2026-12-01", "30日間", "見本工業 御中", "変成 10×10mm", "33,137", "既存撤去済み"]:
            self.assertIn(text, original)
        self.assertTrue(self.field_in("unitPrice", 0).is_disabled())
        self.reopen()
        self.assertEqual(self.preview(), original)
        self.assertEqual(self.page.locator("[data-doc=issue]").count(), 0)
        self.assertEqual(self.download("html"), original)
        self.act("copy")
        self.assertNotEqual(self.field_in("number").input_value(), "A-101")
        self.fill(projectName="追加工事")
        self.fill(0, quantity="3")
        self.act("save")
        self.act("back")
        self.assertEqual(self.page.locator(".est-row").count(), 2)
        self.page.locator(".est-row", has_text="発行済み").tap()
        self.assertEqual(self.preview(), original)
        self.close()
        self.assertIsNone(self.state())

    def test_partial_draft_validation_navigation_and_no_automatic_issue(self):
        self.output()
        self.act("new")
        self.fill(0, name="空欄テスト", unitPrice="0")
        self.assertIn("¥0", self.page.inner_text(".est-amount"))
        self.act("save")
        self.reopen()
        self.act("preview")
        self.assertIn("工事名", self.page.inner_text("#est-message"))
        self.fill(projectName="確認用")
        self.fill(0, discount="1")
        self.act("preview")
        self.assertIn("値引き", self.page.inner_text("#est-message"))
        self.fill(0, discount="")
        self.accept = False
        self.page.tap("#nav [data-view=home]")
        self.assertIn("未保存", self.dialogs[-1])
        self.assertEqual(self.field_in("projectName").input_value(), "確認用")
        self.preview()
        self.act("issue")
        self.assertIn("発行", self.dialogs[-1])
        self.assertTrue(self.page.is_visible("#est-document"))
        self.download("html")
        self.assertIn("未保存", self.page.inner_text("#est-state"))
        self.act("save")
        self.reopen()
        self.assertIn("保存済み", self.page.inner_text("#est-state"))
        self.assertEqual(self.field_in("unitPrice", 0).input_value(), "0")

    def test_reorder_delete_mixed_tax_csv_and_inclusive(self):
        self.output()
        self.create()
        self.act("add")
        self.fill(1, name="養生費", unit="式", unitPrice="101", taxCategory="reduced8")
        self.act("add")
        self.fill(2, name="不要な行", unitPrice="500")
        self.page.tap('[data-row="2"] [data-doc=remove]')
        self.page.tap('[data-row="1"] [data-doc=up]')
        self.assertEqual(self.field_in("name", 0).input_value(), "養生費")
        self.assertEqual(self.field_in("discount", 1).input_value(), "125")
        self.assertIn("33,109", self.page.inner_text("#est-gross"))
        self.fill(priceBasis="inclusive", taxRounding="ceil")
        self.assertIn("30,101", self.page.inner_text("#est-gross"))
        self.assertIn("消費税 ¥2,736", self.page.inner_text("#est-summary"))
        self.act("save")
        self.reopen()
        exported = list(csv.reader(io.StringIO(self.download("csv"))))
        self.assertEqual(exported[1][1:], ["養生費", "", "1", "式", "101", "0", "101", "8%", "税込"])
        self.assertEqual(exported[2][1:], ["打ち手間", "変成 10×10mm", "120.5", "m", "250", "125", "30000", "10%", "税込"])
        self.assertEqual(len(exported), 3)
        self.page.tap('[data-row="0"] summary')
        self.page.tap('[data-row="0"] [data-doc=down]')
        self.assertEqual(self.field_in("name", 0).input_value(), "打ち手間")

    def test_calc_copy_is_detached_even_after_source_and_master_change(self):
        seed = fixture()
        defaults = copy.deepcopy(seed["projects"][0]["current"]["calc"]["defaults"]["material"])
        seed["masters"] = [dict(id="m1", name="検証用材料", kind="material", archived=False, defaults=defaults)]
        self.output(seed)
        self.page.tap("#out-form details:not([data-out-lines]) summary")
        self.field("out-recipient").fill("見本先")
        self.field("out-issuer").fill("試験用の発行者")
        self.page.tap("[data-out=edit]")
        expect(self.page.locator("#est-gross")).to_contain_text("58,300")
        self.assertEqual(self.field_in("recipient").input_value(), "見本先")
        self.assertEqual(self.field_in("specification", 0).input_value(), "5×10mm")
        self.page.tap('[data-row="0"] summary')
        self.fill(0, name="訂正項目", quantity="82", unitPrice="600")
        self.fill(recipient="変更後の宛先", date="2026-12-02")
        self.act("save")
        original = self.issue()
        exported = self.download("csv")
        self.assertEqual(self.state(), seed)
        self.assertEqual(len(self.dialogs), 1)
        self.page.tap("#nav [data-view=home]")
        self.assertEqual(len(self.dialogs), 1, "a copied and saved form must not ask twice")
        for file in [original, exported]:
            self.assertIn("訂正項目", file)
            for token in ("123456", "123,456", "検証用材料", "private-material", "sourceKeys",
                          "sourceRevision", "purchasePrice", "projectProfit", "原価", "粗利"):
                self.assertNotIn(token, file)
        changed = fixture()
        changed["generation"] += 1
        changed["projects"][0]["current"]["counters"][0]["lengthMm"] = 150000
        changed["projects"][0]["current"]["sales"]["lines"][0]["unitPrice"] = 700
        changed["masters"] = copy.deepcopy(seed["masters"])
        changed["masters"][0]["defaults"]["purchasePrice"] = 56789
        self.state(changed)
        self.reopen()
        self.assertEqual(self.preview(), original)
        self.close()
        self.assertEqual(self.download("csv"), exported)
        self.assertEqual(self.state(), changed)

    def test_blank_issuer_and_custom_validity_survive_price_repair_and_issue(self):
        seed = fixture(taxes=("unspecified", "unspecified"))
        seed["projects"][0]["current"]["sales"]["lines"][1]["unitPrice"] = None
        self.output(seed)
        self.click("#settings")
        self.company()
        self.output()
        self.field("out-tax").select_option("standard10")
        self.page.tap("#out-form details:not([data-out-lines]) summary")
        expect(self.field("out-validity")).to_have_value("60日間")
        self.field("out-recipient").fill("架空宛先")
        self.field("out-issuer").fill("")
        self.field("out-validity").fill("45日間")
        self.click("#out-help [data-check=sales]")
        self.field("ca-sale-1").fill("200")
        self.click("#ca-sales-form [type=submit]")
        expect(self.field("out-tax")).to_have_value("standard10")
        self.page.tap("[data-out=start]")
        expect(self.field_in("issuer")).to_have_value("")
        expect(self.field_in("recipient")).to_have_value("架空宛先")
        expect(self.field_in("validity")).to_have_value("45日間")
        self.assertEqual(self.dialogs, [])
        original = self.issue()
        self.assertIn("見積明細", self.dialogs[-1])
        self.assertIn("58,300", self.dialogs[-1])
        self.assertNotIn("試験施工店", original)
        self.reopen()
        self.assertEqual(self.preview(), original)

    def test_file_only_path_leaves_no_history_and_quick_start_needs_confirmation(self):
        seed = fixture()
        self.output(seed)
        p = self.page
        expect(p.locator("[data-out=html]")).to_contain_text("HTMLのみ")
        expect(p.locator(".out-export")).to_contain_text("発行履歴には残りません")
        p.tap("[data-out=html]")
        expect(p.locator("#out-file")).to_contain_text("発行履歴には残りません")
        with p.expect_download() as file:
            p.tap("[data-file=save]")
        self.assertIn("58,300", file.value.path().read_text(encoding="utf-8-sig"))
        p.tap("[data-file=confirm]")
        expect(p.locator("#out-file")).to_contain_text("発行履歴には残りません")
        self.act("list")
        expect(p.locator("[data-doc=open]")).to_have_count(0)
        self.act("back")
        p.tap("[data-out=start]")
        self.fill(issuer="試験施工店", recipient="架空宛先")
        self.accept = False
        self.preview()
        self.act("issue")
        self.assertIn("御見積書", self.dialogs[-1])
        self.close()
        self.act("back")
        expect(p.locator("#est-state")).to_contain_text("未保存")
        self.accept = True
        original = self.issue()
        self.reopen()
        self.assertEqual(self.preview(), original)
        self.assertEqual(self.state(), seed)

    def test_copy_respects_existing_stale_project_check(self):
        seed = fixture("manual")
        self.output(seed)
        changed = fixture("manual")
        changed["projects"][0]["current"]["sales"]["lines"][0]["unitPrice"] = 999
        self.state(changed)
        self.page.tap("[data-out=edit]")
        expect(self.page.locator("#out-check")).to_contain_text("別の画面")
        self.assertFalse(self.page.is_visible("#estimate-form"))
        self.page.tap("[data-action=out-reload]")
        expect(self.page.locator("[data-out=edit]")).to_be_enabled()
        self.page.tap("[data-out=edit]")
        expect(self.field_in("unitPrice", 0)).to_have_value("999")

    def test_stale_tab_cannot_issue_overwrite_or_download(self):
        self.output()
        self.create()
        self.act("save")
        other = self.page.context.new_page()
        other.on("dialog", lambda dialog: dialog.accept())
        other.on("pageerror", lambda e: self.errors.append(str(e)))
        other.goto(URL)
        other.tap("#nav [data-view=output]")
        self.act("list", other)
        self.act("open", other)
        self.preview(other)
        self.fill(0, unitPrice="400")
        self.act("save")
        downloads = []
        other.on("download", lambda f: downloads.append(f.suggested_filename))
        self.act("issue", other)
        expect(other.locator("#est-message")).to_contain_text("別の画面")
        for action in ("save", "preview", "csv"):
            self.act(action, other)
            expect(other.locator("#est-message")).to_contain_text("別の画面")
        self.assertEqual(downloads, [])
        self.reopen()
        self.assertEqual(self.field_in("unitPrice", 0).input_value(), "400")

    def test_duplicate_number_and_invalid_storage_do_not_replace_original(self):
        self.output()
        self.create()
        original = self.issue()
        self.act("copy")
        self.fill(number="A-101")
        self.preview()
        self.act("issue")
        expect(self.page.locator("#est-message")).to_contain_text("発行済み")
        self.act("back")
        self.assertEqual(self.page.locator(".est-row").count(), 1)
        self.act("open")
        self.assertEqual(self.preview(), original)
        self.close()
        self.page.evaluate("""() => new Promise((resolve,reject)=>{
          const db=indexedDB.open("tcs-output");
          db.onsuccess=()=>{
            const tx=db.result.transaction("documents","readwrite");
            const store=tx.objectStore("documents"), req=store.getAll();
            req.onsuccess=()=>{const bad=req.result[0];bad.original.summary.gross++;store.put(bad)};
            tx.oncomplete=()=>{db.result.close();resolve()};
            tx.onabort=()=>reject(tx.error);
          }
        })""")
        self.act("preview")
        self.assertIn("再計算", self.page.inner_text("#est-message"))
        self.act("back")
        self.assertEqual(self.page.locator(".est-row").count(), 0)
        self.assertIn("検証できない", self.page.inner_text("#est-message"))

    def test_storage_failure_preserves_user_input_and_does_not_report_saved(self):
        self.output()
        self.create()
        self.page.evaluate("""() => {
            window.saveAdd = IDBObjectStore.prototype.add;
            IDBObjectStore.prototype.add = function(){
                throw new DOMException("simulated","QuotaExceededError")
            };
        }""")
        self.act("save")
        self.assertIn("空き容量", self.page.inner_text("#est-message"))
        self.assertEqual(self.field_in("projectName").input_value(), "外壁改修工事")
        self.assertEqual(self.page.inner_text("#est-state"), "未保存")
        self.page.evaluate("() => {IDBObjectStore.prototype.add = window.saveAdd;}")
        self.act("save")
        self.reopen()
        self.assertIn("33,000", self.page.inner_text("#est-gross"))

    def test_phone_tablet_editor_preview_scroll_share_then_back(self):
        self.output()
        self.create()
        self.page.evaluate("""() => {
            window.shared=[];
            Object.defineProperty(navigator, 'canShare', {value: () => true});
            Object.defineProperty(navigator, 'share', {value: async ({files}) => shared.push(await files[0].text())});
        }""")
        self.fill(notes="備考<>&" * 99)
        self.fill(0, discount="114")
        self.act("add")
        self.fill(1, name="調整", unitPrice="4500000000000000", discount="1200000000000000")
        for width, height in ((320, 690), (375, 812), (393, 852), (680, 850), (820, 1100)):
            self.page.set_viewport_size(dict(width=width, height=height))
            self.page.evaluate("window.scrollTo(0,document.body.scrollHeight)")
            self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth<=innerWidth"))
            preview = self.preview()
            self.assertEqual(self.page.evaluate("shared"), [])
            paper = self.page.locator("#est-document .est-paper")
            amounts = paper.locator('.items td[data-label="値引後金額"]')
            self.assertIn("3,300,000,000,000,000", amounts.last.text_content())
            self.assertIn("値引き 1,200,000,000,000,000円", amounts.last.text_content())
            self.assertTrue(amounts.evaluate_all("cells=>cells.every(c=>c.scrollWidth<=c.clientWidth+1)"))
            paper.locator("footer").scroll_into_view_if_needed()
            self.assertTrue(paper.evaluate("e=>e.scrollWidth<=e.clientWidth"))
            self.assertTrue(self.page.locator(".out-view-bar").evaluate("e=>e.scrollWidth<=e.clientWidth"))
            self.close()
            self.assertTrue(self.page.locator("#nav").evaluate("e=>Math.abs(e.getBoundingClientRect().bottom-innerHeight)<2"))
        self.preview()
        self.act("share")
        self.page.wait_for_function("shared.length===1")
        self.assertEqual(self.page.evaluate("shared[0]"), preview)
        self.assertIn("未保存", self.page.inner_text("#est-state"))

    def test_existing_backup_and_restore_leave_estimates_alone(self):
        seed = fixture()
        self.output(seed)
        self.create()
        original = self.issue()
        self.click("#settings")
        self.assertIn("発行原本は含まれません", self.page.inner_text("#main"))
        self.page.set_input_files("#restore-file", backup_file(fixture("manual")))
        self.page.wait_for_selector("#restore-preview")
        with self.page.expect_download() as file:
            self.click("[data-action=protect]")
        self.assertEqual(json.loads(file.value.path().read_text())["workspace"], seed)
        self.page.check("#saved-copy")
        self.click("[data-action=import]")
        self.assertEqual(self.state()["projects"][0]["current"]["calc"]["mode"], "manual")
        self.reopen()
        self.assertEqual(self.preview(), original)

    def test_trial_mode_never_reads_or_writes_live_estimates(self):
        self.output()
        self.create()
        self.register()
        self.act("save")
        self.page.route(URL+"?demo", lambda route: route.fulfill(body=HTML, content_type="text/html; charset=utf-8"))
        self.page.goto(URL+"?demo")
        self.page.wait_for_selector("#status[data-state=demo]")
        self.page.tap("#nav [data-view=output]")
        self.act("list")
        self.assertEqual(self.page.locator(".est-row").count(), 0)
        self.act("new")
        self.assertEqual(self.field_in("issuer").input_value(), "")
        self.fill(projectName="試用専用", issuer="試用者")
        self.register()
        self.act("save")
        self.assertIn("試用", self.page.inner_text("#est-state"))
        self.page.goto(URL)
        self.ready()
        self.output()
        self.act("list")
        self.assertEqual(self.page.locator(".est-row").count(), 1)
        self.assertNotIn("試用専用", self.page.inner_text("#estimates"))
        self.act("new")
        self.assertEqual(self.field_in("issuer").input_value(), "施工店\n見本営業所")

    def register(self, page=None, key="defaults"):
        p = page or self.page
        if not p.locator(".est-defaults[open]").count():
            p.tap(".est-defaults summary")
        self.act(key, p)

    def test_explicit_defaults_only_for_fresh_estimates_never_for_duplicates_or_issued(self):
        self.output()
        self.create()
        self.register()
        expect(self.page.locator("#est-state")).to_have_text("未保存")
        self.fill(issuer="", validity="例外の期限")
        self.act("save")
        self.reopen()
        self.assertEqual(self.field_in("issuer").input_value(), "")
        original = self.issue()
        self.assertNotIn("見本営業所", original)
        self.assertFalse(self.page.locator(".est-defaults").count())
        self.act("copy")
        self.assertEqual(self.field_in("issuer").input_value(), "")
        self.assertEqual(self.field_in("validity").input_value(), "例外の期限")
        self.act("back")
        self.assertEqual(self.page.locator(".est-row").count(), 1)
        self.act("new")
        self.assertEqual(self.field_in("issuer").input_value(), "施工店\n見本営業所")
        self.assertEqual(self.field_in("validity").input_value(), "30日間")
        for k in ("recipient", "projectName", "notes"):
            self.assertEqual(self.field_in(k).input_value(), "")
        self.assertEqual(self.field_in("unitPrice", 0).input_value(), "")
        self.assertNotEqual(self.field_in("number").input_value(), "A-101")
        self.fill(issuer="新社名", validity="20日間")
        self.register()
        self.reopen()
        self.assertEqual(self.preview(), original)
        self.close()
        self.act("back")
        self.act("new")
        self.assertEqual(self.field_in("issuer").input_value(), "新社名")
        self.register(key="clear-defaults")
        self.assertEqual(self.field_in("issuer").input_value(), "新社名")
        self.act("back")
        self.act("new")
        self.assertEqual(self.field_in("issuer").input_value(), "")
        self.assertEqual(self.field_in("validity").input_value(), "")

    def test_calc_explicit_values_win_and_header_edits_are_local(self):
        seed = fixture()
        self.output(seed)
        self.create()
        self.register()
        self.act("back")
        self.page.tap("#out-form details:not([data-out-lines]) summary")
        self.field("out-validity").fill("別途協議")
        self.page.tap("[data-out=edit]")
        expect(self.field_in("issuer")).to_have_value("施工店\n見本営業所")
        self.assertEqual(self.field_in("validity").input_value(), "別途協議")
        self.fill(issuer="今回限り")
        self.act("save")
        self.act("back")
        self.act("new")
        self.assertEqual(self.field_in("issuer").input_value(), "施工店\n見本営業所")
        self.assertEqual(self.field_in("validity").input_value(), "30日間")
        self.assertEqual(self.state(), seed)

    def test_concurrent_defaults_and_cancel_do_not_replace_another_setting(self):
        self.output()
        self.create()
        self.accept = False
        self.register()
        self.accept = True
        other = self.page.context.new_page()
        other.on("dialog", lambda dialog: dialog.accept())
        other.on("pageerror", lambda e: self.errors.append(str(e)))
        other.goto(URL)
        other.tap("#nav [data-view=output]")
        self.act("new", other)
        other_issuer = other.locator("#estimate-form [name=issuer]")
        expect(other_issuer).to_have_value("")
        other_issuer.fill("競合する社名")
        self.register()
        self.register(page=other)
        expect(other.locator("#est-message")).to_contain_text("別の画面")
        expect(other_issuer).to_have_value("競合する社名")
        self.act("back")
        self.act("new")
        self.assertEqual(self.field_in("issuer").input_value(), "施工店\n見本営業所")
        other.close()

    def test_preview_taps_return_to_exact_input_without_editing_amount_or_export(self):
        self.output()
        self.create()
        self.act("add")
        self.fill(1, name="追加工事", unitPrice="1000")
        self.act("save")
        self.reopen()
        p = self.page
        paper = p.locator("#est-document .est-paper")
        html = self.preview()
        self.assertNotIn("を編集", html)
        self.assertNotIn("tabindex", html)
        self.assertFalse(paper.locator("script, iframe").count())
        cells = paper.locator(".items tbody tr").nth(1).locator("td")
        expect(cells.nth(2)).to_have_attribute("role", "button")
        self.assertIsNone(cells.nth(5).get_attribute("role"))
        cells.nth(2).tap()
        expect(self.field_in("quantity", 1)).to_be_focused()
        self.fill(1, quantity="2")
        expect(p.locator("#est-gross")).to_contain_text("35,200")
        for selector, key in [(".top>div>div>strong", "recipient"), (".meta strong", "issuer"),
                              (".meta small span:last-child", "validity"), (".summary+h2+div", "notes")]:
            updated = self.preview()
            paper.locator(selector).tap()
            expect(self.field_in(key)).to_be_focused()
        self.assertEqual(self.preview(), updated)
        self.assertEqual(self.download("html"), updated)
        self.assertEqual(self.issue(), updated)
        self.assertEqual(self.preview(), updated)
        self.assertEqual(p.get_attribute("#est-document iframe", "sandbox"), "")
        frame = p.frame_locator("#est-document iframe")
        self.assertFalse(frame.locator('[role="button"]').count())
        self.close()
        expect(p.locator("[data-doc=preview]").first).to_be_focused()

    def test_unreadable_defaults_do_not_block_or_contaminate_manual_estimates(self):
        self.output()
        self.create()
        self.register()
        self.act("back")
        self.page.evaluate("""() => new Promise((resolve,reject)=>{
          const db=indexedDB.open("tcs-output");
          db.onsuccess=()=>{
            const tx=db.result.transaction("documents","readwrite");
            const store=tx.objectStore("documents"), req=store.get("defaults:estimate");
            req.onsuccess=()=>store.put({...req.result,recipient:"不要な宛先"});
            tx.oncomplete=()=>{db.result.close();resolve()};
            tx.onabort=()=>reject(tx.error);
          }
        })""")
        self.act("new")
        expect(self.page.locator("#est-message")).to_contain_text("読み込めません")
        self.assertFalse(self.page.locator(".est-defaults").count())
        self.assertEqual(self.field_in("issuer").input_value(), "")
        self.assertEqual(self.field_in("recipient").input_value(), "")
        self.fill(issuer="手入力")
        self.act("save")
        self.reopen()
        self.assertEqual(self.field_in("issuer").input_value(), "手入力")
        expect(self.page.locator("#est-message")).to_contain_text("読み込めません")

    def party(self, key, page=None):
        p = page or self.page
        p.locator(f'[data-party="{key}"]:visible').first.tap()
        p.wait_for_function("() => !document.querySelector('#party-dialog[aria-busy=true]')")

    def add_client(self, name, label, address="", page=None):
        p = page or self.page
        self.party("add", p)
        p.fill("#party-client [name=formal]", name)
        p.fill("#party-client [name=label]", label)
        p.fill("#party-client [name=address]", address)
        self.party("save-client", p)
        expect(p.locator("#party-list")).to_contain_text(name)

    def company(self, name="試験施工店\n見本営業所\n連絡先見本"):
        self.party("company")
        self.page.fill("#party-company [name=issuer]", name)
        self.page.fill("#party-company [name=validity]", "60日間")
        # Synthetic, transparent PNG generated on the test device.
        import base64
        data = self.page.evaluate("""() => {
          const c=document.createElement('canvas');
          c.width=800;c.height=400;
          const ctx=c.getContext('2d');ctx.fillStyle='#cc1010';
          ctx.fillRect(0,0,400,400);return c.toDataURL();
        }""")
        self.page.set_input_files("#party-png", {"name": "dummy.png", "mimeType": "image/png",
                                                "buffer": base64.b64decode(data.split(",")[1])})
        img = self.page.locator("#party-stamp img")
        expect(img).to_be_visible()
        self.assertEqual(img.evaluate("""async e=>{
            await e.decode();
            const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
            ctx.drawImage(e,0,0);
            return [e.naturalWidth,e.naturalHeight,ctx.getImageData(0,0,1,1).data[3],
                    ctx.getImageData(280,0,1,1).data[3]];
        }"""), [320, 160, 255, 0])
        result = img.get_attribute("src")
        self.party("save-company")
        expect(self.page.locator("#party-dialog")).to_have_count(0)
        return result

    def test_masters_select_multiple_customers_search_archive_and_snapshot(self):
        self.click("#settings")
        self.party("clients")
        self.add_client("架空建設", "略称北", "見本北支社")
        self.add_client("架空建設", "略称南", "見本南支社")
        expect(self.page.locator(".party-row")).to_have_count(2)
        self.party("edit")
        self.party("archive")
        expect(self.page.locator(".party-row")).to_have_count(1)
        self.party("archive-list")
        self.party("restore")
        expect(self.page.locator(".party-row")).to_have_count(2)
        self.party("close")
        self.page.reload()
        self.ready()
        self.output()
        self.create()
        self.party("pick")
        self.page.fill("#party-search", "略称南")
        expect(self.page.locator("[data-party=use]")).to_have_count(1)
        self.party("use")
        expect(self.field_in("recipient")).to_have_value("架空建設 御中\n見本南支社")
        self.party("pick")
        self.accept = False
        self.party("use")
        self.assertIn("南支社", self.field_in("recipient").input_value())
        self.accept = True
        self.party("use")
        self.assertIn("北支社", self.field_in("recipient").input_value())
        html = self.issue()
        self.assertIn("架空建設 御中<br>見本北支社", html)
        self.assertNotIn("略称", html)
        self.assertNotIn("南支社", html)
        self.click("#settings")
        self.party("clients")
        self.party("edit")
        self.page.fill("#party-client [name=formal]", "変更後商事")
        self.party("save-client")
        self.party("close")
        self.reopen()
        self.assertEqual(self.preview(), html)

    def test_stamp_opt_in_preview_issue_reopen_after_removal_and_copy(self):
        self.click("#settings")
        seal = self.company()
        self.output()
        self.act("new")
        expect(self.field_in("issuer")).to_have_value("試験施工店\n見本営業所\n連絡先見本")
        expect(self.field_in("validity")).to_have_value("60日間")
        self.fill(recipient="見本商事 御中", projectName="外壁", number="M-013")
        self.fill(0, name="施工", unitPrice="12000")
        html = self.preview()
        self.assertNotIn("data:image", html)
        self.close()
        self.act("stamp")
        self.assertIn(seal, self.preview())
        expect(self.page.locator(".est-paper .stamp img")).to_be_visible()
        self.close()
        self.act("save")
        self.reopen()
        expect(self.page.locator("#est-stamp img")).to_have_attribute("src", seal)
        self.assertNotIn("data:image", self.download("csv"))
        original = self.issue()
        self.assertIn(seal, original)
        self.assertNotIn("端数処理", original)
        self.assertNotIn("dummy.png", original)
        self.click("#settings")
        self.party("company")
        self.party("remove-seal")
        self.page.fill("#party-company [name=issuer]", "別屋号")
        self.party("save-company")
        self.reopen()
        self.assertEqual(self.preview(), original)
        expect(self.page.frame_locator("#est-document iframe").locator(".stamp img")).to_be_visible()
        self.assertEqual(self.download("html"), original)
        self.act("copy")
        self.assertNotIn("data:image", self.preview())
        self.close()
        self.assertIn("試験施工店", self.field_in("issuer").input_value())
        expect(self.page.locator("#est-stamp img")).to_have_count(0)

    def test_stamp_cancel_invalid_image_and_issuer_change(self):
        self.page.set_viewport_size({"width": 320, "height": 650})
        self.click("#settings")
        self.company()
        self.party("company")
        self.page.set_input_files("#party-png", {"name": "bad.png", "mimeType": "image/png",
                                                "buffer": b"<svg></svg>"})
        expect(self.page.locator("#party-message")).to_contain_text("PNG")
        expect(self.page.locator("#party-stamp img")).to_be_visible()
        self.assertTrue(self.page.locator("#party-dialog").evaluate("d=>d.scrollWidth<=d.clientWidth"))
        self.page.fill("#party-company [name=issuer]", "変更中")
        self.accept = False
        self.party("close")
        expect(self.page.locator("#party-dialog")).to_be_visible()
        self.accept = True
        self.party("close")
        self.output()
        self.act("new")
        self.assertIn("試験施工店", self.field_in("issuer").input_value())
        self.act("stamp")
        self.fill(issuer="変更後")
        expect(self.page.locator("#est-stamp img")).to_have_count(0)
        self.accept = False
        self.act("stamp")
        expect(self.page.locator("#est-stamp img")).to_have_count(0)
        self.accept = True
        self.act("stamp")
        expect(self.page.locator("#est-stamp img")).to_be_visible()
        self.act("stamp")
        expect(self.page.locator("#est-stamp img")).to_have_count(0)

    def test_directory_conflicts_block_stale_updates_and_selection(self):
        self.click("#settings")
        self.party("clients")
        self.add_client("見本取引先", "北")
        other = self.page.context.new_page()
        other.on("pageerror", lambda e: self.errors.append(str(e)))
        other.goto(URL)
        other.tap("#settings")
        self.party("clients", other)
        self.party("edit")
        self.add_client("見本2社目", "南", page=other)
        self.page.fill("#party-client [name=formal]", "競合")
        self.party("save-client")
        expect(self.page.locator("#party-message")).to_contain_text("別の画面")
        self.party("close")
        self.output()
        self.act("new")
        self.party("pick")
        expect(self.page.locator(".party-row")).to_have_count(2)
        self.add_client("見本3社目", "西", page=other)
        self.party("use")
        expect(self.page.locator("#party-message")).to_contain_text("選び直して")
        self.party("close")
        expect(self.field_in("recipient")).to_have_value("")
        other.close()

    def test_calc_master_lookup_manual_override_and_explicit_blank(self):
        seed = fixture()
        self.output(seed)
        self.click("#settings")
        self.company()
        self.output()
        self.page.tap("#out-form details:not([data-out-lines]) summary")
        expect(self.field("out-issuer")).to_have_value("試験施工店\n見本営業所\n連絡先見本")
        self.party("pick")
        self.add_client("取引先A", "略称")
        self.party("use")
        self.assertEqual(self.field("out-recipient").input_value(), "取引先A 御中")
        self.field("out-recipient").fill("単発 御中")
        self.field("out-issuer").fill("")
        self.page.tap("[data-out=edit]")
        expect(self.field_in("recipient")).to_have_value("単発 御中")
        expect(self.field_in("issuer")).to_have_value("")
        self.assertNotIn("data:image", self.preview())
        self.close()
        self.act("save")
        self.act("back")
        self.act("new")
        self.assertIn("試験施工店", self.field_in("issuer").input_value())
        self.assertEqual(self.state(), seed)

    def test_unit_is_optional_and_blank_survives_copy_html_and_csv(self):
        self.output()
        self.act("new")
        expect(self.field_in("quantity", 0)).to_have_value("1")
        expect(self.field_in("unit", 0)).to_have_value("")
        self.fill(projectName="改修")
        self.fill(0, name="シーリング工事 1式", unitPrice="28000")
        self.assertIn("30,800", self.page.inner_text("#est-gross"))
        self.act("add")
        self.fill(1, name="追加", unit="m", quantity="2", unitPrice="500")
        self.act("save")
        self.reopen()
        expect(self.field_in("unit", 0)).to_have_value("")
        expect(self.field_in("unit", 1)).to_have_value("m")
        html = self.issue()
        self.assertIn("31,900", html)
        self.assertIn("シーリング工事 1式", html)
        self.assertIn('<td data-label="単位"></td>', html)
        self.reopen()
        rows = list(csv.reader(io.StringIO(self.download("csv"))))
        self.assertEqual(rows[1][3:7], ["1", "", "28000", "28000"])
        self.assertEqual(rows[2][3:7], ["2", "m", "500", "1000"])
        self.assertEqual(self.preview(), html)
        self.close()
        self.act("copy")
        expect(self.field_in("unit", 0)).to_have_value("")
        self.page.tap('[data-row="0"] summary')
        self.fill(0, unit="式")
        self.assertIn('<td data-label="単位">式</td>', self.preview())
