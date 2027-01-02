"""Exercise native issuance on isolated synthetic IndexedDB profiles."""
import days_ui
import invoice_check_ui
import estimate_ui
from quantity_ui import BrowserCase
from playwright.sync_api import expect


class NativeInvoice(BrowserCase):
    for method in ("log", "width", "do", "form", "save", "other_page", "raw", "party", "add_client",
                   "seed", "bill", "output"):
        locals()[method] = getattr(invoice_check_ui.CheckInvoice, method)
    for method in ("start_safe", "safe", "wait_safe", "save_file", "check", "pack", "unlock",
                   "inspect", "accept_restore", "record"):
        locals()[method] = getattr(days_ui.MainWorklog, method)
    del method
    company = estimate_ui.Estimates.company

    def inv(self, key, page=None):
        (page or self.page).tap("[data-inv="+key+"]")

    def fill_header(self, p=None, number="INV-1"):
        p = p or self.page
        p.fill("#invoice-desk [name=number]", number)
        p.fill("#invoice-desk [name=issuer]", "見本施工店")
        p.fill("#invoice-desk [name=reg]", "T1111111111111")
        p.fill("#invoice-desk [name=bank]", "架空銀行　見本支店")

    def manual(self, p=None, number="INV-1"):
        p = p or self.page
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-new]")
        self.fill_header(p, number)
        p.fill("#invoice-desk [name=to]", "見本商事 御中")
        p.select_option("#invoice-desk [name=basis]", "out")
        p.select_option("#invoice-desk [name=rounding]", "floor")
        p.fill(".inv-line [name=date]", "2026-12-19")
        p.fill(".inv-line [name=name]", "施工 <見本> 1式")
        p.fill(".inv-line [name=price]", "28000")
        self.inv("preview", p)
        p.check("#invoice-desk [name=checked]")

    def linked(self, with_stamp=False):
        self.seed()
        self.do("review")
        self.bill()
        self.page.tap("[data-bill=create]")
        if with_stamp:
            stamp = self.page.locator("#invoice-desk [name=seal]")
            expect(stamp).to_be_visible()
            expect(stamp).not_to_be_checked()
            stamp.check()
            self.fill_header()
            expect(stamp).not_to_be_checked()
            stamp.check()
            expect(stamp).to_be_checked()
        else:
            self.fill_header()
        self.inv("preview")
        self.page.check("#invoice-desk [name=checked]")

    def issue_invoice(self):
        self.inv("issue")
        expect(self.page.locator("#inv-title")).to_contain_text("発行済み")
        expect(self.page.locator("[data-inv=print]")).to_be_visible()

    def file(self):
        with self.page.expect_download() as result:
            self.inv("save")
        return result.value.path().read_bytes().decode("utf-8")

    def test_manual_blank_unit_edit_print_target_and_stable_reissue(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 670})
        self.manual()
        self.inv("edit")
        expect(p.locator(".inv-line [name=unit]")).to_have_value("")
        self.assertTrue(p.locator("#invoice-desk").evaluate("""d => [...d.querySelectorAll(
            '.wl-body, input, button, select, textarea')].filter(x=>x.getClientRects().length)
            .every(x=>x.getBoundingClientRect().right<=innerWidth+1)"""))
        self.inv("add")
        last = p.locator(".inv-line").last
        last.locator("[name=date]").fill("2026-12-20")
        last.locator("[name=name]").fill("架空軽減品")
        last.locator("[name=category]").select_option("reduced")
        last.locator("[name=price]").fill("100")
        expect(p.locator("#inv-sum")).to_contain_text("30,908")
        self.inv("preview")
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("チェック")
        self.assertEqual(self.raw("tcs-output")["documents"], [])
        p.check("#invoice-desk [name=checked]")
        self.accept = False
        self.inv("issue")
        self.assertEqual(self.raw("tcs-output")["documents"], [])
        self.accept = True
        self.issue_invoice()
        html = self.file()
        self.assertIn("30,908", html)
        self.assertIn("8% 軽減", html)
        self.assertIn("施工 &lt;見本&gt; 1式", html)
        self.assertNotIn("<script", html)
        frame = p.frame_locator("#invoice-desk iframe")
        expect(frame.locator(".tax tbody tr")).to_have_count(2)
        self.assertTrue(frame.locator("body").evaluate("b=>b.scrollWidth<=b.ownerDocument.documentElement.clientWidth+1"))
        p.evaluate("""() => {
            const w=document.querySelector('#invoice-desk iframe').contentWindow;
            w.print=()=>window.printTitle=w.document.title;
        }""")
        self.inv("print")
        p.wait_for_function("window.printTitle==='請求書 INV-1'")
        p.reload()
        self.ready()
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-list]")
        self.inv("original")
        self.assertEqual(html, self.file())
        self.assertIsNone(self.state())
        paper = p.context.new_page()
        paper.set_content(html)
        paper.set_viewport_size({"width": 695, "height": 1000})
        paper.emulate_media(media="print")
        self.assertTrue(paper.locator("body").evaluate("""d=>d.scrollWidth<=innerWidth+1 &&
            [...d.querySelectorAll('td,th')].every(c=>c.getBoundingClientRect().right<=innerWidth+1)"""))
        paper.close()

    def test_separate_tabs_and_same_number_blocked(self):
        self.manual()
        b = self.other_page()
        self.manual(b, "inv-1")
        self.issue_invoice()
        self.inv("issue", b)
        expect(b.locator("#invoice-desk [role=alert]")).to_contain_text("更新")
        self.assertEqual(len(self.raw("tcs-output")["documents"][0]["events"]), 1)
        self.inv("close")
        self.manual_no_submit()

    def manual_no_submit(self):
        self.page.tap("[data-action=invoice-new]")
        self.fill_header(number="inv-1")
        p = self.page
        p.fill("#invoice-desk [name=to]", "別会社")
        p.select_option("#invoice-desk [name=basis]", "in")
        p.select_option("#invoice-desk [name=rounding]", "ceil")
        p.fill(".inv-line [name=date]", "2026-12-18")
        p.fill(".inv-line [name=name]", "補修")
        p.fill(".inv-line [name=price]", "88")
        self.inv("preview")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("使用済み")

    def test_linked_toll_locked_void_and_return_to_closing(self):
        self.linked()
        self.issue_invoice()
        p = self.page
        html = self.file()
        for s in ("20,774", "ETC（片道）", "見本&lt;会社&gt; 御中", "2026/12/20"):
            self.assertIn(s, html)
        for s in ("PRIVATE", "sourceId", "worklog", "粗利", "取消", "確認"):
            self.assertNotIn(s, html)
        self.assertEqual(self.record()["billed"][0]["number"], "INV-1")
        self.inv("close")
        expect(p.locator("#wl-summary")).to_contain_text("集計 0件")
        expect(p.locator("[data-wl=invoice]")).to_have_count(0)
        expect(p.locator("#wl-lines")).to_contain_text("INV-1")
        self.do("open")
        expect(p.locator("#worklog [role=alert]")).to_contain_text("請求済み")
        expect(p.locator("[data-locked]")).to_contain_text("PRIVATE-MEMO")
        self.do("close")
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-list]")
        self.inv("original")
        p.tap("#invoice-desk summary")
        self.inv("void")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("理由")
        p.fill("#invoice-desk [name=reason]", "日付訂正")
        self.inv("void")
        expect(p.locator("#invoice-desk")).to_contain_text("取消済み")
        self.assertEqual(self.record()["billed"], [])
        self.inv("original")
        expect(p.locator("[data-inv=save]")).to_have_count(0)
        expect(p.locator("#invoice-desk")).to_contain_text("ETC（片道）")
        self.inv("close")
        self.output()
        self.bill()

    def test_travel_unconfirmed_block_batch_none_persists_edit_resets(self):
        self.log()
        self.form()
        self.save()
        p = self.page
        p.tap('[data-date="2026-12-19"]')
        self.do("add")
        self.save()
        self.do("review")
        expect(p.locator("#wl-summary")).to_contain_text("交通費が未確認です（2件）")
        self.do("invoice")
        p.select_option("#bill-review [name=category]", "normal")
        p.select_option("#bill-review [name=rounding]", "floor")
        expect(p.locator("#bill-total")).to_contain_text("交通費未確認")
        expect(p.locator("[data-bill=create]")).to_have_count(0)
        p.tap("[data-bill=back]")
        self.do("none")
        expect(p.locator("#worklog [role=status]")).to_contain_text("交通費なし")
        self.assertEqual(len(self.record()["noTravel"]), 2)
        p.reload()
        self.ready()
        self.output()
        expect(p.locator("[data-wl=none]")).to_have_count(0)
        self.do("open")
        p.fill("#wl-form [name=rate]", "20000")
        self.save()
        expect(p.locator("#wl-summary")).to_contain_text("交通費が未確認です（1件）")

    def test_direct_daily_invoice_equivalent_to_detail_route_before_confirmation(self):
        p = self.page
        self.seed()
        self.do("review")
        before = self.record()
        self.do("invoice")
        expect(p.locator("#bill-total strong")).to_have_text("¥20,773")
        p.tap("[data-bill=create]")
        expect(p.locator("#inv-sum")).to_contain_text("20,773")
        rows = p.locator("#inv-linked summary").all_inner_texts()
        self.inv("close")
        self.do("create-invoice")
        expect(p.locator("#bill-review")).to_have_count(0)
        expect(p.locator("#inv-sum")).to_contain_text("20,773")
        self.assertEqual(p.locator("#inv-linked summary").all_inner_texts(), rows)
        expect(p.locator("#invoice-desk [name=rounding]")).to_have_value("floor")
        p.select_option("#invoice-desk [name=rounding]", "nearest")
        self.fill_header()
        self.inv("preview")
        expect(p.locator(".inv-paper .grand")).to_contain_text("20,774")
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("チェック")
        self.assertEqual(self.record(), before)
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        self.assertEqual(self.record()["entries"], before["entries"])
        self.assertEqual(len(self.record()["billed"]), 1)
        self.inv("close")
        expect(p.locator("#wl-summary")).to_contain_text("除外 1件")
        expect(p.locator("[data-wl=create-invoice]")).to_have_count(0)

    def test_direct_daily_invoice_rechecks_saved_snapshot_and_rejects_stale(self):
        self.seed()
        self.do("review")
        b = self.other_page()
        b.tap("#settings")
        self.party("clients", b)
        self.add_client("別の宛先", "試験先", page=b)
        self.do("create-invoice")
        expect(self.page.locator("#invoice-desk [role=alert]")).to_contain_text("更新")
        expect(self.page.locator("#inv-lines,[data-inv=issue]")).to_have_count(0)
        self.assertNotIn("billed", self.record())
        self.inv("close")
        expect(self.page.locator("#worklog [role=status]")).to_contain_text("反映")

    def test_changed_day_after_preview_cannot_issue(self):
        self.linked()
        b = self.other_page()
        self.log(b)
        self.do("review", b)
        b.fill("#worklog [name=month]", "2026-12")
        self.do("open", b)
        b.fill("#wl-form [name=rate]", "20000")
        b.check("#wl-form [name=verified]")
        self.save(b)
        self.inv("issue")
        expect(self.page.locator("#invoice-desk [role=alert]")).to_contain_text("更新")
        self.assertNotIn("billed", self.record())

    def test_abort_rolls_back_both_writes_and_retry_succeeds(self):
        self.linked()
        before = self.raw("tcs-output")
        self.page.evaluate("""() => {
          const put=IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put=function(row,...args){
            const req=put.call(this,row,...args);
            if(row.id==='worklog:days'){
              IDBObjectStore.prototype.put=put;
              this.transaction.abort();
            }
            return req;
          };
        }""")
        self.inv("issue")
        expect(self.page.locator("#invoice-desk [role=alert]")).to_be_visible()
        self.assertEqual(before, self.raw("tcs-output"))
        self.issue_invoice()

    def test_encrypted_restore_on_fresh_tablet_original_and_lock(self):
        p = self.page
        p.tap("#settings")
        seal = self.company()
        p.tap("#nav [data-view=home]")
        self.linked(with_stamp=True)
        self.issue_invoice()
        html = self.file()
        self.assertIn(seal, html)
        self.inv("close")
        self.do("close")
        before = self.raw("tcs-output")["documents"]
        data = self.pack()
        self.assertNotIn("見本施工店".encode(), data)
        self.page = self.other_page(tablet=True)
        self.inspect(data)
        expect(self.page.locator(".safe-list")).to_contain_text("請求原本・取消履歴")
        self.accept_restore()
        self.assertEqual(before, self.raw()["documents"])
        self.page.tap("#nav [data-view=output]")
        self.page.tap("[data-action=invoice-list]")
        self.inv("original")
        self.assertEqual(self.file(), html)
        self.inv("close")
        self.output()
        expect(self.page.locator("#wl-summary")).to_contain_text("集計 0件")
        expect(self.page.locator("#wl-lines")).to_contain_text("請求済")

    def test_month_close_travel_lock_and_next_period(self):
        self.log()
        self.form()
        p = self.page
        p.locator("#wl-form summary").last.tap()
        p.select_option("#wl-form [name=toll]", "one")
        p.fill("#wl-form [name=tollYen]", "880")
        p.fill("#wl-form [name=rule]", "片道")
        p.check("#wl-form [name=verified]")
        self.save()
        self.do("batch")
        for day in ["19", "21"]:
            p.tap(f'[data-date="2026-12-{day}"]')
        self.do("add")
        self.save()
        self.do("review")
        p.fill("#worklog [name=month]", "2026-12")
        expect(p.locator("#wl-summary")).to_contain_text("¥36,880")
        expect(p.locator("#wl-summary")).to_contain_text("未確認です（1件）")
        self.do("none")
        expect(p.locator("#worklog [role=status]")).to_contain_text("交通費なし")
        self.do("invoice")
        p.select_option("#bill-review [name=category]", "normal")
        p.select_option("#bill-review [name=rounding]", "floor")
        p.tap("[data-bill=create]")
        self.fill_header()
        self.inv("preview")
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        html = self.file()
        self.assertIn("40,568", html)
        self.assertNotIn("2026/12/21</td>", html)
        self.inv("close")
        expect(p.locator("#wl-summary")).to_contain_text("集計 0件")
        p.fill("#worklog [name=month]", "2027-01")
        expect(p.locator("#wl-summary")).to_contain_text("¥18,000")
        expect(p.locator("#wl-summary")).to_contain_text("未確認です（1件）")

    def test_sixteen_short_lines_and_payment_details_fit_printable_a4(self):
        p = self.page
        self.manual()
        self.inv("edit")
        p.fill("#invoice-desk [name=bank]", "見本金庫　架空支店")
        p.fill("#invoice-desk [name=notes]", "作業分")
        p.fill("#invoice-desk [name=issued]", "2026-12-23")
        p.fill("#invoice-desk [name=due]", "2027-01-20")
        p.evaluate("""async () => {
          for(let i=2;i<=16;i++){
            document.querySelector("[data-inv=add]").click();
            await Promise.resolve();
            const row=document.querySelector(".inv-line:last-child");
            for(const [k,v] of Object.entries({date:"2026-12-"+String(i).padStart(2,"0"),
                                                name:"人工"+i,price:"18000",unit:"人工"})){
              row.querySelector("[name="+k+"]").value=v;
            }
          }
        }""")
        self.inv("preview")
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        paper = p.context.new_page()
        paper.set_content(self.file())
        paper.set_viewport_size({"width": 695, "height": 1016})
        paper.emulate_media(media="print")
        expect(paper.locator(".items tbody tr")).to_have_count(16)
        expect(paper.locator("body")).to_contain_text("2027/01/20")
        self.assertTrue(paper.locator("body").evaluate("""async b=>{
          await document.fonts.ready;
          return b.getBoundingClientRect().bottom<=1016 && b.scrollWidth<=696;
        }"""))
        paper.close()

    def test_invoice_dates_fit_and_worklog_preserves_open_form(self):
        p = self.page
        expect(p.locator("#main .workspace")).to_have_count(0)
        expect(p.locator("#nav button")).to_have_text(["ホーム", "数量拾い", "材料・費用", "出力", "日報"])
        p.tap("#nav [data-view=output]")
        self.log()
        self.do("close")
        p.tap("[data-action=invoice-new]")
        expect(p.locator(".inv-line [name=category]")).to_have_value("normal")
        expect(p.locator("#invoice-desk [name=rounding]")).to_have_value("floor")
        for width in [320, 375, 393, 430, 480, 820]:
            p.set_viewport_size({"width": width, "height": 784})
            self.assertTrue(p.locator("#invoice-desk").evaluate("""d => {
                const rect=x=>x.getBoundingClientRect();
                return d.scrollWidth<=d.clientWidth+1 &&
                    [...d.querySelectorAll('.wl-pair:has(input[type=date])')].every(pair=>{
                        const [a,b]=[...pair.querySelectorAll('input,select')].map(rect);
                        return a.left>=rect(pair).left-1 && b.right<=rect(pair).right+1 &&
                               (a.right+6<=b.left || a.bottom+6<=b.top);
                    });
            }"""), width)

    def test_company_registration_manual_and_daily(self):
        p = self.page
        p.tap("#settings")
        self.party("company")
        p.fill("#party-company [name=issuer]", "見本施工店")
        p.fill("#party-company [name=reg]", "T1111111111111")
        p.fill("#party-company [name=bank]", "見本金庫\n試験口座")
        self.party("save-company")
        p.reload()
        self.ready()
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-new]")
        expect(p.locator("#invoice-desk [name=reg]")).to_have_value("T1111111111111")
        expect(p.locator("#invoice-desk [name=bank]")).to_have_value("見本金庫\n試験口座")
        p.fill("#invoice-desk [name=bank]", "請求書限定")
        p.fill("#invoice-desk [name=reg]", "T2222222222222")
        self.inv("close")
        p.tap("#nav [data-view=home]")
        self.seed()
        self.do("review")
        self.do("invoice")
        p.tap("[data-bill=create]")
        expect(p.locator("#invoice-desk [name=reg]")).to_have_value("T1111111111111")
        expect(p.locator("#invoice-desk [name=bank]")).to_have_value("見本金庫\n試験口座")
        expect(p.locator("#invoice-desk [name=rounding]")).to_have_value("floor")

    def test_incomplete_draft_resume_preview_tap_and_commit(self):
        p = self.page
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-new]")
        self.fill_header()
        p.fill(".inv-line [name=name]", "外壁")
        self.inv("keep")
        expect(p.locator("#inv-save-state")).to_have_text("下書き保存済み")
        self.inv("close")
        self.assertEqual([r["kind"] for r in self.raw("tcs-output")["documents"]], ["invoice-draft"])
        p.reload()
        self.ready()
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-drafts]")
        self.inv("resume")
        expect(p.locator(".inv-line [name=name]")).to_have_value("外壁")
        p.fill("#invoice-desk [name=to]", "試験会社")
        p.select_option("#invoice-desk [name=basis]", "out")
        p.fill(".inv-line [name=date]", "2026-12-19")
        p.fill(".inv-line [name=price]", "28000")
        self.inv("keep")
        expect(p.locator("#inv-save-state")).to_have_text("下書き保存済み")
        self.inv("preview")
        frame = p.locator("#invoice-desk .inv-paper")
        frame.locator(".items tbody td").nth(3).tap()
        expect(p.locator(".inv-line [name=price]")).to_be_focused()
        p.fill(".inv-line [name=price]", "28500")
        self.inv("preview")
        expect(frame.locator(".grand")).to_contain_text("31,350")
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        self.assertEqual([r["kind"] for r in self.raw("tcs-output")["documents"]], ["invoice-ledger"])
        self.assertIn("31,350", self.file())

    def test_saved_day_draft_reopen_detects_changed_day(self):
        self.linked()
        self.inv("edit")
        self.inv("keep")
        expect(self.page.locator("#inv-save-state")).to_have_text("下書き保存済み")
        self.assertNotIn("billed", self.record())
        self.inv("close")
        self.do("close")
        p = self.page
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-drafts]")
        self.inv("resume")
        expect(p.locator("#inv-sum")).to_contain_text("20,774")
        self.inv("close")
        b = self.other_page()
        self.log(b)
        self.do("review", b)
        b.fill("#worklog [name=month]", "2026-12")
        self.do("open", b)
        b.fill("#wl-form [name=rate]", "20000")
        b.check("#wl-form [name=verified]")
        self.save(b)
        p.tap("[data-action=invoice-drafts]")
        self.inv("resume")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("作り直し")
        self.inv("discard")
        expect(p.locator("[data-inv=resume]")).to_have_count(0)
        self.assertNotIn("billed", self.record())

    def test_stale_draft_cannot_save_or_issue_after_second_tab(self):
        self.manual()
        self.inv("edit")
        self.inv("keep")
        expect(self.page.locator("#inv-save-state")).to_have_text("下書き保存済み")
        b = self.other_page()
        b.tap("#nav [data-view=output]")
        b.tap("[data-action=invoice-drafts]")
        self.inv("resume", b)
        b.fill(".inv-line [name=name]", "訂正")
        self.inv("keep", b)
        expect(b.locator("#inv-save-state")).to_have_text("下書き保存済み")
        self.inv("keep")
        expect(self.page.locator("#invoice-desk [role=alert]")).to_contain_text("別の画面")
        self.inv("preview")
        self.page.check("#invoice-desk [name=checked]")
        self.inv("issue")
        expect(self.page.locator("#invoice-desk [role=alert]")).to_contain_text("別の画面")
        rows = self.raw("tcs-output")["documents"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["input"]["extra"][0]["name"], "訂正")

    def test_saved_day_draft_restore_and_atomic_issuance(self):
        self.linked()
        self.inv("edit")
        self.inv("keep")
        expect(self.page.locator("#inv-save-state")).to_have_text("下書き保存済み")
        self.inv("close")
        self.do("close")
        before = self.raw("tcs-output")["documents"]
        data = self.pack()
        self.page = p = self.other_page(tablet=True)
        self.inspect(data)
        expect(p.locator(".safe-list")).to_contain_text("請求下書き")
        self.accept_restore()
        self.assertEqual(self.raw()["documents"], before)
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-drafts]")
        self.inv("resume")
        self.inv("preview")
        p.check("#invoice-desk [name=checked]")
        p.evaluate("""() => {
          const del=IDBObjectStore.prototype.delete;
          IDBObjectStore.prototype.delete=function(id){
            const req=del.call(this,id);
            if(String(id).startsWith("invoice-draft:")){
              IDBObjectStore.prototype.delete=del;
              this.transaction.abort();
            }
            return req;
          };
        }""")
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_be_visible()
        self.assertEqual(before, self.raw()["documents"])
        self.issue_invoice()
        rows = self.raw()["documents"]
        self.assertFalse(any(r["kind"] == "invoice-draft" for r in rows))
        self.assertEqual(len(next(r for r in rows if r["id"] == "worklog:days")["billed"]), 1)

    for method in ("act", "field_in", "fill", "create", "issue", "preview", "reopen"):
        locals()[method] = getattr(estimate_ui.Estimates, method)
    del method

    def test_calc_to_draft_and_issue_without_cost_or_source_mutation(self):
        p = self.page
        seed = estimate_ui.fixture()
        estimate_ui.Estimates.output(self, seed)
        p.tap("[data-out=edit]")
        self.fill(issuer="見本施工店", recipient="見本先 御中")
        self.act("save")
        before = self.raw("tcs-output")["documents"][0]
        self.act("invoice")
        expect(p.locator("#inv-title")).to_have_text("見積から請求書")
        expect(p.locator(".inv-line")).to_have_count(2)
        expect(p.locator(".inv-line [name=date]").first).to_have_value("")
        expect(p.locator(".inv-line [name=name]").first).to_have_value("目地　5×10mm")
        self.fill_header()
        p.fill("[name=commonDate]", "2026-12-29")
        self.inv("preview")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("全明細に反映")
        self.inv("dates")
        expect(p.locator("#inv-sum")).to_contain_text("58,300")
        self.inv("keep")
        expect(p.locator("#inv-save-state")).to_have_text("下書き保存済み")
        self.inv("close")
        self.act("invoice")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("下書きがあります")
        self.inv("close")
        p.reload()
        self.ready()
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-drafts]")
        self.inv("resume")
        self.inv("preview")
        expect(p.locator("#invoice-desk [name=reconcile]")).to_have_count(0)
        # The embedded preview must keep the mobile tbody rule from the HTML.
        for width in (320, 393, 620, 820):
            p.set_viewport_size({"width": width, "height": 852})
            self.assertTrue(p.locator(".inv-paper .items").evaluate("""table => {
                const area = table.getBoundingClientRect();
                const rows = [...table.tBodies[0].rows];
                return area.width > 0 && rows.length === 2 && rows.every(row => {
                    const box = row.getBoundingClientRect();
                    return Math.abs(box.left - area.left) <= 1 && Math.abs(box.right - area.right) <= 1;
                }) && table.parentElement.scrollWidth <= table.parentElement.clientWidth + 1;
            }"""), width)
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        html = self.file()
        self.assertIn("58,300", html)
        for token in ("123456", "123,456", "private-material", "sourceRevision", "粗利", before["id"]):
            self.assertNotIn(token, html)
        after = self.raw("tcs-output")["documents"]
        self.assertIn(before, after)
        self.assertEqual(len(after), 2)
        self.assertEqual(self.state(), seed)
        self.inv("close")
        self.act("list")
        self.act("open")
        self.act("invoice")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("請求済み")

    def test_issued_estimate_discount_and_edit_require_reconciliation(self):
        p = self.page
        estimate_ui.Estimates.output(self)
        self.create()
        self.issue()
        original = self.raw("tcs-output")["documents"][0]
        self.act("invoice")
        expect(p.locator(".inv-line [name=unit]")).to_have_value("式")
        expect(p.locator(".inv-line [name=price]")).to_have_value("30000")
        expect(p.locator(".inv-line [name=name]")).to_have_value("打ち手間　変成 10×10mm（120.5m × 250円、値引 125円）")
        p.fill("#invoice-desk [name=reg]", "T1111111111111")
        p.fill("#invoice-desk [name=bank]", "架空銀行　見本支店")
        self.inv("preview")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("取引日")
        p.fill(".inv-line [name=date]", "2026-12-25")
        expect(p.locator("#inv-sum")).to_contain_text("33,000")
        p.fill(".inv-line [name=price]", "28000")
        p.fill(".inv-line [name=name]", "変更後の施工一式")
        self.inv("preview")
        expect(p.locator(".inv-paper .grand")).to_contain_text("30,800")
        p.check("#invoice-desk [name=checked]")
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("チェック")
        p.check("#invoice-desk [name=reconcile]")
        self.issue_invoice()
        self.assertIn(original, self.raw("tcs-output")["documents"])
        self.assertNotIn("既存撤去済み", self.file())
        self.inv("close")
        data = self.pack()
        self.page = self.other_page(tablet=True)
        self.inspect(data)
        self.accept_restore()
        self.page.tap("#nav [data-view=output]")
        self.page.tap("[data-action=invoice-list]")
        self.inv("original")
        expect(self.page.locator("#invoice-desk")).to_contain_text("元見積 A-101")
        self.assertIn("30,800", self.file())

    def test_stale_estimate_blocks_issue_after_review(self):
        p = self.page
        estimate_ui.Estimates.output(self)
        self.create()
        self.act("save")
        self.fill(0, quantity="150")
        self.act("invoice")
        expect(p.locator("#est-message")).to_contain_text("下書き保存")
        self.act("save")
        self.act("invoice")
        p.fill("#invoice-desk [name=reg]", "T1111111111111")
        p.fill("#invoice-desk [name=bank]", "架空銀行　見本支店")
        p.fill(".inv-line [name=date]", "2026-12-28")
        self.inv("preview")
        p.check("#invoice-desk [name=checked]")
        p.check("#invoice-desk [name=reconcile]")
        b = self.other_page()
        b.tap("#nav [data-view=output]")
        self.act("list", b)
        self.act("open", b)
        b.fill("#estimate-form [name=projectName]", "訂正工事")
        self.act("save", b)
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("見積が変更")
        self.assertEqual(len(self.raw("tcs-output")["documents"]), 1)

    def test_picker_boxes_fit_in_estimate_and_conversion_even_with_content_box(self):
        p = self.page
        estimate_ui.Estimates.output(self, estimate_ui.fixture())
        p.tap("[data-out=edit]")
        address = "見本施工店\n第一営業所\n仮設事務所\n<連絡先>\n工事部"
        self.fill(issuer=address, recipient="見本商事 御中", projectName="外壁の目地工事")
        self.act("save")

        def fits(selector, count):
            for width in (320, 375, 393, 430, 479, 480, 620, 820):
                p.set_viewport_size({"width": width, "height": 780})
                self.assertTrue(p.locator(selector).evaluate("""(root,count)=>{
                    const rect=x=>x.getBoundingClientRect();
                    const dates=[...root.querySelectorAll('input[type=date]')];
                    return dates.length===count && root.scrollWidth<=root.clientWidth+1 && dates.every(el=>{
                        const box=rect(el),label=el.closest('label'),frame=rect(label);
                        const group=label.parentNode;
                        const other=label.nextElementSibling;
                        if(other && (el.name==='commonDate'||el.name==='issued'||el.name==='date')){
                            const next=rect(other);
                            if(!(box.bottom+5<=next.top || box.right+5<=next.left))return false;
                            if(innerWidth<480 && box.bottom+5>next.top)return false;
                        }
                        return box.width>100 && box.height>=44 && box.left>=frame.left-1 &&
                            box.right<=frame.right+1 && box.right<=rect(group).right+1;
                    });
                }""", count), width)

        fits("#estimate-form", 1)
        # Stress native control sizing separately from the stock browser layout.
        p.add_style_tag(content="input[type=date]{box-sizing:content-box!important}")
        self.issue()
        fits("#estimate-form", 1)
        shown = p.locator(".est-read dd", has_text="第一営業所")
        self.assertEqual(shown.inner_text(), address)
        self.assertTrue(shown.evaluate("e=>e.scrollHeight<=e.clientHeight+1"))
        self.act("invoice")
        fits("#invoice-desk .wl-body", 5)
        expect(p.locator(".inv-ref b")).to_have_text("第2版")
        expect(p.locator(".inv-source strong")).to_contain_text("58,300")
        self.inv("dates")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("共通の取引日を選んで")
        expect(p.locator(".inv-line [name=date]").first).to_have_value("")
        p.fill("[name=commonDate]", "2026-12-28")
        expect(p.locator("#invoice-desk [role=alert]")).to_be_hidden()
        self.inv("dates")
        expect(p.locator(".inv-line [name=date]").last).to_have_value("2026-12-28")
        expect(p.locator("[name=commonDate]")).to_have_value("")
        expect(p.locator("#inv-dates-state")).to_have_text("2026/12/28 を全2件に反映済み")
        fits("#invoice-desk .wl-body", 5)
        p.locator(".inv-line [name=date]").last.fill("2026-12-29")
        expect(p.locator("#inv-dates-state")).to_be_empty()

    def test_converting_from_cost_warns_before_printing_site_and_keeps_memo_private(self):
        p = self.page
        self.log()
        self.form()
        p.select_option("#wl-form [name=kind]", "subcontract")
        p.fill("#wl-form [name=siteLabel]", "見本北棟")
        p.fill("#wl-form [name=vendor]", "PRIVATE-VENDOR")
        p.fill("#wl-form [name=costRate]", "16000")
        p.locator("#wl-form summary").first.tap()
        p.fill("#wl-form [name=memo]", "PRIVATE-MEMO")
        self.save()
        self.do("open")
        expect(p.locator("#wl-form")).not_to_contain_text("請求書に印字")
        p.select_option("#wl-form [name=kind]", "additionalLabor")
        expect(p.locator("#wl-form")).to_contain_text("請求書に印字")
        p.fill("#wl-form [name=qty]", "1")
        p.fill("#wl-form [name=rate]", "20000")
        self.accept = False
        p.tap("#wl-form [type=submit]")
        self.assertIn("現場名「見本北棟」は請求書に印字", self.dialogs[-1])
        self.assertEqual(self.record()["entries"][0]["kind"], "subcontract")
        self.accept = True
        p.fill("#wl-form [name=siteLabel]", "公開用北棟")
        self.save()
        self.assertIn("公開用北棟", self.dialogs[-1])
        self.do("review")
        p.select_option("#worklog [name=cutoff]", "20")
        self.do("none")
        expect(p.locator("[data-wl=none]")).to_have_count(0)
        self.do("invoice")
        p.tap("[data-bill=create]")
        self.fill_header()
        self.inv("preview")
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        html = self.file()
        self.assertIn("公開用北棟", html)
        for part in ("PRIVATE", "見本北棟", "16,000"):
            self.assertNotIn(part, html)

    def test_four_kinds_same_day_issue_and_fresh_restore(self):
        p = self.page
        p.set_viewport_size({"width": 375, "height": 812})
        self.log()
        self.form()
        self.save()
        for kind in ("contractWork", "subcontract", "additionalLabor"):
            self.do("add")
            p.select_option("#wl-form [name=kind]", kind)
            if kind == "subcontract":
                p.fill("#wl-form [name=vendor]", "PRIVATE-VENDOR")
                p.fill("#wl-form [name=costQty]", "2")
                p.fill("#wl-form [name=costRate]", "16000")
            if kind == "additionalLabor":
                expect(p.locator("#wl-form [name=rate]")).to_have_value("")
                p.fill("#wl-form [name=qty]", "0.5")
                p.fill("#wl-form [name=rate]", "20000")
            self.save()
        expect(p.locator('[data-date="2026-12-20"]')).to_contain_text("4件")
        expect(p.locator(".wl-kind")).to_have_text(["応援", "自社請負", "外注", "追加工事"])
        self.do("review")
        expect(p.locator("#wl-summary")).to_contain_text("要確認 2件")
        expect(p.locator("#wl-internal")).to_contain_text("自社請負　1日")
        expect(p.locator("#wl-internal")).to_contain_text("¥32,000")
        self.width(p)
        self.do("distinct")
        self.assertIn("追加工事", self.dialogs[-1])
        self.assertNotIn("PRIVATE", self.dialogs[-1])
        expect(p.locator("#wl-summary")).to_contain_text("¥28,000")
        self.do("none")
        expect(p.locator("[data-wl=none]")).to_have_count(0)
        self.assertEqual(len(self.record()["noTravel"]), 2)
        self.do("invoice")
        expect(p.locator("#bill-review")).not_to_contain_text("PRIVATE")
        expect(p.locator("#bill-total strong")).to_have_text("¥30,800")
        p.tap("[data-bill=create]")
        self.fill_header()
        self.inv("preview")
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        html = self.file()
        for text in ("応援人工", "追加工事（人工）", "30,800"):
            self.assertIn(text, html)
        for text in ("PRIVATE", "外注", "32,000", "16,000", "自社請負"):
            self.assertNotIn(text, html)
        self.inv("close")
        self.do("close")
        original = self.record()
        self.assertEqual(len(original["billed"]), 2)
        data = self.pack()
        self.assertNotIn(b"PRIVATE", data)
        self.page = self.other_page(tablet=True)
        self.inspect(data)
        self.accept_restore()
        self.assertEqual(self.record("tcs-recovered"), original)
        self.page.tap("#nav [data-view=output]")
        self.page.tap("[data-action=invoice-list]")
        self.inv("original")
        self.assertEqual(self.file(), html)
        self.inv("close")
        self.output()
        expect(self.page.locator("[data-wl=invoice]")).to_have_count(0)
        expect(self.page.locator("#wl-internal")).to_contain_text("¥32,000")
        expect(self.page.locator("#wl-summary")).to_contain_text("除外 2件")

    def test_preissue_scroll_reaches_last_charge_and_bank_without_issuing(self):
        p = self.page
        self.manual()
        self.inv("edit")
        for i in range(2, 6):
            self.inv("add")
            row = p.locator(".inv-line").last
            row.locator("[name=date]").fill("2026-12-20")
            row.locator("[name=name]").fill(f"追加施工{i}")
            row.locator("[name=price]").fill("100")
        self.inv("preview")
        body = p.locator("#invoice-desk .wl-body")
        sheet = p.locator(".inv-paper")
        expect(sheet.locator(".items tbody tr")).to_have_count(5)
        for width in [320, 393, 820]:
            p.set_viewport_size({"width": width, "height": 740})
            self.assertTrue(sheet.evaluate("""host=>{
                const scroller=host.parentElement;
                scroller.scrollTop=0;
                return scroller.scrollHeight>scroller.clientHeight &&
                    scroller.scrollWidth<=scroller.clientWidth+1 &&
                    host.scrollHeight<=host.clientHeight+1 &&
                    host.shadowRoot.querySelector('.sheet').getBoundingClientRect().bottom<=host.getBoundingClientRect().bottom+1;
            }"""), width)
            if self.browser_name == "chromium":
                session = p.context.new_cdp_session(p)
                try:
                    box = body.bounding_box()
                    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] - 32
                    for step in range(13):
                        session.send("Input.dispatchTouchEvent", {
                            "type": "touchMove" if step else "touchStart",
                            "touchPoints": [{"x": x, "y": y-step*16}]})
                    session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
                    p.wait_for_function("document.querySelector('#invoice-desk .wl-body').scrollTop>40")
                finally:
                    session.detach()
            body.evaluate("b=>b.scrollTop=b.scrollHeight")
            bank = sheet.locator(".note").filter(has_text="架空銀行")
            expect(bank).to_be_in_viewport()
            self.assertTrue(bank.evaluate("""el=>el.getBoundingClientRect().bottom <=
                document.querySelector('.inv-foot').getBoundingClientRect().top+1"""))
            expect(p.locator("[data-inv=issue]")).to_be_in_viewport()
            expect(p.locator("#inv-title")).to_have_text("発行前の確認")
        sheet.locator(".items tbody tr").last.locator("td").nth(1).tap()
        expect(p.locator(".inv-line [name=name]").last).to_be_focused()
        self.assertEqual(self.raw("tcs-output")["documents"], [])

    def test_missing_bank_allows_preview_and_draft_but_not_issuance_or_history_reuse(self):
        p = self.page
        self.manual()
        self.inv("edit")
        p.fill("#invoice-desk [name=bank]", "  ")
        self.inv("keep")
        expect(p.locator("#inv-save-state")).to_have_text("下書き保存済み")
        self.inv("preview")
        expect(p.locator("#invoice-desk [data-inv=issue]")).to_have_count(0)
        self.inv("bank")
        expect(p.locator("#invoice-desk [name=bank]")).to_be_focused()
        p.fill("#invoice-desk [name=bank]", "今回のみの架空口座")
        self.inv("preview")
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        self.assertIn("今回のみの架空口座", self.file())
        self.inv("close")
        p.tap("[data-action=invoice-new]")
        expect(p.locator("#invoice-desk [name=bank]")).to_have_value("")
        expect(p.locator("[data-inv=reuse]")).to_have_count(0)

    def test_company_bank_not_in_estimate_frozen_after_invoice_and_restore(self):
        p = self.page
        def company_bank(text):
            p.tap("#settings")
            self.party("company")
            p.fill("#party-company [name=issuer]", "見本施工店")
            p.fill("#party-company [name=reg]", "T1111111111111")
            p.fill("#party-company [name=bank]", text)
            self.party("save-company")
            expect(p.locator("#party-dialog")).to_have_count(0)
        company_bank("架空第一銀行\n架空名義")
        estimate_ui.Estimates.output(self)
        self.create()
        self.fill(issuer="見本施工店")
        original = self.issue()
        self.assertNotIn("架空第一銀行", original)
        self.assertNotIn("架空名義", original)
        self.act("invoice")
        expect(p.locator("#invoice-desk [name=bank]")).to_have_value("架空第一銀行\n架空名義")
        p.fill(".inv-line [name=date]", "2026-12-15")
        self.inv("preview")
        p.check("#invoice-desk [name=reconcile]")
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        printed = self.file()
        self.assertIn("架空第一銀行", printed)
        self.inv("close")
        company_bank("架空第二銀行")
        data = self.pack()
        self.assertNotIn("架空第二銀行".encode(), data)
        self.page = p = self.other_page(tablet=True)
        self.inspect(data)
        self.accept_restore()
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-list]")
        self.inv("original")
        self.assertEqual(self.file(), printed)
        self.inv("close")
        p.tap("[data-action=invoice-new]")
        expect(p.locator("#invoice-desk [name=bank]")).to_have_value("架空第二銀行")
        expect(p.locator("[data-inv=reuse]")).to_have_count(0)

    def travel_bill(self):
        self.log()
        self.form()
        p = self.page
        f = p.locator("#wl-form")
        f.locator("summary").last.tap()
        f.locator("[name=fuel]").select_option("yes")
        f.locator("[name=toll]").select_option("both")
        for key, val in [("origin", "PRIVATE-ORIGIN"), ("km", "100"), ("kmPerL", "10"), ("yenPerL", "170"),
                         ("tollYen", "880"), ("returnYen", "920"), ("rule", "PRIVATE-RULE")]:
            f.locator(f"[name={key}]").fill(val)
        f.locator("[name=verified]").check()
        self.save()
        self.do("review")
        self.do("invoice")
        p.tap("[data-bill=create]")
        self.fill_header()
        expect(p.locator("#inv-sum")).to_contain_text("23,650")
        expect(p.locator("details[data-daily]")).to_have_count(4)

    def error_target(self, control, message):
        self.inv("preview")
        expect(control).to_be_focused()
        expect(control).to_have_attribute("aria-invalid", "true")
        expect(control).to_be_in_viewport(ratio=0.9)
        alert = self.page.locator("#invoice-desk [role=alert]")
        expect(alert).to_contain_text(message)
        expect(alert).to_be_in_viewport()
        self.assertEqual(control.get_attribute("aria-describedby"), alert.get_attribute("id"))

    def test_preview_targets_header_and_clears_errors_on_row_removal(self):
        p = self.page
        self.manual()
        self.inv("edit")
        due = p.locator("#invoice-desk [name=due]")
        due.fill("2023-10-01")
        self.error_target(due, "支払期限")
        due.fill("")
        self.inv("add")
        self.error_target(p.locator(".inv-line [name=name]").last, "2行目")
        p.locator("[data-inv=remove]").last.tap()
        expect(p.locator("#invoice-desk [role=alert]")).to_be_hidden()
        self.inv("preview")
        expect(p.locator(".inv-paper .items tbody tr")).to_have_count(1)

    def test_preview_targets_exact_field_in_long_invoice(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 690})
        self.manual()
        self.inv("edit")
        lines = p.locator(".inv-line")
        for i in range(2, 11):
            self.inv("add")
            lines.last.locator("[name=date]").fill("2026-12-19")
            lines.last.locator("[name=name]").fill(f"追加施工{i}")
            lines.last.locator("[name=price]").fill("100")
        for field, value, valid in [("price", "", "100"), ("qty", "0", "1"),
                                    ("date", "", "2026-12-19"), ("name", "", "追加施工7")]:
            control = lines.nth(6).locator(f"[name={field}]")
            control.fill(value)
            self.error_target(control, "7行目")
            control.fill(valid)
            expect(p.locator("#invoice-desk [aria-invalid=true]")).to_have_count(0)
            expect(p.locator("#invoice-desk [role=alert]")).to_be_hidden()
        lines.nth(1).locator("[data-inv=remove]").tap()
        price = lines.nth(5).locator("[name=price]")
        price.fill("1.5")
        self.error_target(price, "6行目")
        price.fill("100")
        self.inv("preview")
        expect(p.locator(".inv-paper .items tbody tr")).to_have_count(9)

    def test_mixed_rows_reveal_closed_daily_error_and_skip_deleted(self):
        p = self.page
        self.travel_bill()
        rows = p.locator("details[data-daily]")
        rows.first.locator("summary").tap()
        rows.first.locator("[data-inv=omit-row]").tap()
        row = rows.nth(1)
        row.locator("summary").tap()
        date = row.locator("[name=date]")
        date.fill("2026-12-21")
        row.locator("summary").tap()
        self.inv("add")
        manual = p.locator(".inv-line").last
        manual.locator("[name=name]").fill("別工事")
        manual.locator("[name=date]").fill("2026-12-19")
        self.error_target(date, "締め期間")
        date.fill("2026-12-20")
        row.locator("[name=qty]").fill("0")
        row.locator("summary").tap()
        self.error_target(row.locator("[name=qty]"), "2行目")
        row.locator("[name=qty]").fill("1")
        self.error_target(manual.locator("[name=price]"), "4行目")
        manual.locator("[name=price]").fill("500")
        self.inv("preview")
        expect(p.locator(".inv-paper .items tbody tr")).to_have_count(4)

    def test_individual_travel_edits_resume_reconcile_issue_and_reprint(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 690})
        self.travel_bill()
        prior = self.record()["entries"]
        expect(p.locator("#inv-linked")).not_to_contain_text("交通費をまとめる")
        fuel = p.locator("details[data-daily]").filter(has_text="ガソリン代")
        fuel.locator("summary").tap()
        fuel.locator("[name=name]").fill("遠方交通費 <見本>")
        fuel.locator("[name=unit]").fill("式")
        fuel.locator("[name=price]").fill("3000")
        for label in ("ETC（往路）", "ETC（復路）"):
            toll = p.locator("details[data-daily]").filter(has_text=label)
            toll.locator("summary").tap()
            self.accept = False
            toll.locator("[data-inv=omit-row]").tap()
            expect(toll).to_have_count(1)
            self.accept = True
            toll.locator("[data-inv=omit-row]").tap()
        expect(p.locator("details[data-daily]")).to_have_count(2)
        expect(fuel.locator("[name=price]")).to_have_value("3000")
        expect(p.locator("#inv-sum")).to_contain_text("23,100")
        self.assertTrue(p.locator("#invoice-desk .wl-body").evaluate("e=>e.scrollWidth<=e.clientWidth+1"))
        self.inv("keep")
        expect(p.locator("#inv-save-state")).to_have_text("下書き保存済み")
        self.inv("close")
        self.do("close")
        p.reload()
        self.ready()
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-drafts]")
        self.inv("resume")
        self.inv("preview")
        expect(p.locator(".inv-paper .items tbody tr")).to_have_count(2)
        expect(p.locator(".inv-paper .grand")).to_contain_text("23,100")
        expect(p.locator("#inv-changes summary")).to_contain_text("¥21,500 → ¥21,000")
        p.check("#invoice-desk [name=checked]")
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("チェック")
        p.check("#invoice-desk [name=reconcile]")
        self.issue_invoice()
        html = self.file()
        self.assertIn("遠方交通費 &lt;見本&gt;", html)
        for token in ("ガソリン代", "ETC", "PRIVATE", "originalLines", "adjustments", "21,500"):
            self.assertNotIn(token, html)
        self.assertEqual(self.record()["entries"], prior)
        self.assertEqual(len(self.record()["billed"]), 1)
        self.inv("close")
        data = self.pack()
        self.page = p = self.other_page(tablet=True)
        self.inspect(data)
        self.accept_restore()
        p.tap("#nav [data-view=output]")
        p.tap("[data-action=invoice-list]")
        self.inv("original")
        self.assertEqual(self.file(), html)
        self.assertEqual(len(self.record("tcs-recovered")["billed"]), 1)

    def test_tap_daily_line_edit_delete_restore_and_issue(self):
        p = self.page
        self.linked()
        self.page.locator(".inv-paper .items tbody tr").first.locator("td").nth(3).tap()
        labor = p.locator("details[data-daily]").first
        expect(labor.locator("[name=price]")).to_be_focused()
        labor.locator("[name=price]").fill("20000")
        labor.locator("[name=name]").fill("変更後の作業")
        travel = p.locator("details[data-daily]").last
        travel.locator("summary").tap()
        travel.locator("[data-inv=omit-row]").tap()
        expect(p.locator(".inv-omitted")).to_contain_text("ETC")
        expect(p.locator("#inv-sum")).to_contain_text("22,000")
        p.locator(".inv-omitted [data-inv=restore-row]").tap()
        expect(p.locator("#inv-sum")).to_contain_text("22,968")
        travel.locator("summary").tap()
        travel.locator("[data-inv=omit-row]").tap()
        self.inv("preview")
        expect(p.locator(".inv-paper .items tbody tr")).to_have_count(1)
        p.check("#invoice-desk [name=checked]")
        p.check("#invoice-desk [name=reconcile]")
        self.issue_invoice()
        html = self.file()
        self.assertIn("変更後の作業", html)
        self.assertNotIn("ETC", html)
        self.assertEqual(self.record()["entries"][0]["unitRateYen"], "18005")
        self.assertEqual(len(self.record()["billed"]), 1)

    def test_identical_work_can_be_issued_after_comparison_and_review_survives_restore(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 660})
        self.manual()
        self.issue_invoice()
        self.inv("close")
        self.manual(number="INV-2")
        panel = p.locator("#inv-overlap")
        for text in ("INV-1", "INV-2", "30,800", "2026-12-19", "施工 <見本> 1式", "28,000"):
            expect(panel).to_contain_text(text)
        self.assertTrue(p.locator("#invoice-desk .wl-body").evaluate("e=>e.scrollWidth<=e.clientWidth+1"))
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("チェック")
        self.assertEqual(len(self.raw("tcs-output")["documents"][0]["events"]), 1)
        panel.locator("[name=separateReason]").select_option("site")
        panel.locator("[name=separate]").check()
        self.issue_invoice()
        expect(p.locator(".inv-decision")).to_contain_text("別現場")
        html = self.file()
        for text in ("別現場", "重複確認", "INV-1", "社内用"):
            self.assertNotIn(text, html)
        self.inv("close")
        data = self.pack()
        self.page = self.other_page(tablet=True)
        self.inspect(data)
        self.accept_restore()
        self.page.tap("#nav [data-view=output]")
        self.page.tap("[data-action=invoice-list]")
        self.inv("original")
        expect(self.page.locator(".inv-decision")).to_contain_text("INV-1")
        expect(self.page.locator(".inv-decision")).to_contain_text("別現場")
        self.assertEqual(self.file(), html)

    def test_manual_after_daily_detects_grouped_amount_but_not_other_dates(self):
        self.linked()
        self.issue_invoice()
        self.inv("close")
        self.do("close")
        self.manual(number="INV-2")
        self.inv("edit")
        p = self.page
        p.fill("#invoice-desk [name=to]", "見本＜会社＞ 様")
        p.fill(".inv-line [name=name]", "施工一式")
        p.fill(".inv-line [name=price]", "18885")
        p.fill(".inv-line [name=date]", "2026-12-20")
        self.inv("preview")
        panel = p.locator("#inv-overlap")
        for text in ("日報", "手入力", "日計と明細額", "架空の現場", "ETC", "18,005", "18,885"):
            expect(panel).to_contain_text(text)
        expect(panel).not_to_contain_text("PRIVATE")
        panel.locator("[name=separate]").check()
        self.inv("edit")
        p.fill(".inv-line [name=qty]", "1.0")
        self.inv("preview")
        expect(panel.locator("[name=separate]")).not_to_be_checked()
        self.inv("edit")
        p.fill(".inv-line [name=date]", "2026-12-21")
        self.inv("preview")
        expect(panel).to_have_count(0)
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        expect(p.locator(".inv-decision")).to_have_count(0)
        self.assertEqual(self.record()["billed"][0]["number"], "INV-1")

    def test_duplicate_input_with_daily_toll_can_be_removed_before_issue(self):
        self.linked()
        self.inv("edit")
        self.inv("add")
        p = self.page
        p.fill(".inv-line [name=date]", "2026-12-20")
        p.fill(".inv-line [name=name]", "別名の交通費")
        p.fill(".inv-line [name=price]", "880")
        self.inv("preview")
        panel = p.locator("#inv-overlap")
        expect(panel).to_contain_text("今回の 2・3 行目")
        expect(panel).to_contain_text("ETC")
        expect(panel).to_contain_text("別名の交通費")
        p.check("#invoice-desk [name=checked]")
        self.inv("issue")
        expect(p.locator("#invoice-desk [role=alert]")).to_contain_text("チェック")
        self.assertFalse(self.record().get("billed"))
        self.inv("edit")
        self.inv("remove")
        self.inv("preview")
        expect(panel).to_have_count(0)
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        self.assertNotIn("別名の交通費", self.file())
        self.assertEqual(len(self.record()["billed"]), 1)

    def test_manual_after_estimate_lists_source_without_exporting_internal_reason(self):
        p = self.page
        estimate_ui.Estimates.output(self)
        self.create()
        self.issue()
        self.act("invoice")
        self.fill_header(number="FROM-EST")
        p.fill(".inv-line [name=date]", "2026-12-19")
        self.inv("preview")
        p.check("#invoice-desk [name=reconcile]")
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        self.inv("close")
        p.reload()
        self.ready()
        self.manual(number="NEXT")
        self.inv("edit")
        p.fill("#invoice-desk [name=to]", "見本工業")
        p.fill(".inv-line [name=price]", "15000")
        p.fill(".inv-line [name=qty]", "2")
        self.inv("preview")
        panel = p.locator("#inv-overlap")
        for text in ("FROM-EST", "見積 A-101", "外壁改修工事", "30,000", "打ち手間"):
            expect(panel).to_contain_text(text)
        panel.locator("[name=separate]").check()
        p.check("#invoice-desk [name=checked]")
        self.issue_invoice()
        expect(p.locator(".inv-decision")).to_contain_text("別の請求")
        self.assertNotIn("FROM-EST", self.file())

    def test_manual_travel_total_flags_only_the_three_linked_travel_components(self):
        p = self.page
        self.travel_bill()
        self.inv("add")
        p.fill(".inv-line [name=date]", "2026-12-20")
        p.fill(".inv-line [name=name]", "遠方交通費")
        p.fill(".inv-line [name=price]", "3500")
        self.inv("preview")
        panel = p.locator("#inv-overlap")
        expect(panel.locator(".inv-match")).to_have_count(4)
        for text in ("ガソリン代", "ETC（往路）", "ETC（復路）", "遠方交通費"):
            expect(panel).to_contain_text(text)
        for text in ("応援人工", "PRIVATE"):
            expect(panel).not_to_contain_text(text)
        expect(p.locator(".inv-paper .items tbody tr")).to_have_count(5)
        self.inv("edit")
        self.inv("remove")
        expect(p.locator("details[data-daily]")).to_have_count(4)
        self.inv("preview")
        expect(panel).to_have_count(0)
        expect(p.locator(".inv-paper .grand")).to_contain_text("23,650")
