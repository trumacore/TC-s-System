"""Main app, never the demo page. All data is synthetic."""
import backup_ui
from playwright.sync_api import expect
from quantity_ui import BrowserCase, URL
from quote_ui import fixture


class MainWorklog(BrowserCase):
    for method in ("raw", "other_page", "start_safe", "safe", "wait_safe", "save_file", "check",
                   "pack", "unlock", "inspect", "protect", "accept_restore", "party", "add_client"):
        locals()[method] = getattr(backup_ui.FullBackup, method)
    del method

    def log(self, p=None):
        p = p or self.page
        tabs = list(p.context.pages)
        p.tap('[data-action="worklog"]')
        expect(p.locator("#worklog[open] .wl-grid")).to_be_visible()
        self.assertEqual(p.url, URL)
        self.assertEqual(list(p.context.pages), tabs)
        self.width(p)

    def width(self, p):
        self.assertTrue(p.locator("#worklog").evaluate("""d => d.scrollWidth<=d.clientWidth+1 &&
            d.getBoundingClientRect().bottom<=innerHeight+1 &&
            [...d.querySelectorAll("button,input,select")].filter(x=>x.getClientRects().length)
            .every(x=>x.getBoundingClientRect().right<=innerWidth+1)"""))

    def do(self, action, p=None):
        (p or self.page).locator(f'[data-wl="{action}"]').first.tap()

    def form(self, date="2026-12-20", name="架空の取引先", rate="18000"):
        self.do("add")
        if date:
            self.page.fill("#wl-form [name=workDate]", date)
        if name:
            self.page.fill("#wl-form [name=formal]", name)
        self.page.fill("#wl-form [name=rate]", rate)
        self.page.check("#wl-form [name=remember]")
        self.page.select_option("#wl-form [name=cutoff]", "20")
        self.width(self.page)

    def save(self, p=None, error=None):
        p = p or self.page
        p.tap("#wl-form [type=submit]")
        if error:
            expect(p.locator("#worklog [role=alert]")).to_contain_text(error)
        else:
            expect(p.locator("#worklog [role=status]")).to_contain_text("保存しました")

    def record(self, db="tcs-output"):
        return next(x for x in self.raw(db)["documents"] if x["id"] == "worklog:days")

    def test_open_from_active_project_without_scroll(self):
        p = self.page
        seed = fixture()
        self.state(seed)
        p.reload()
        self.ready()
        for width, height in [(390, 844), (820, 1180)]:
            p.set_viewport_size({"width": width, "height": height})
            self.assertTrue(p.evaluate("""() => {
                const day=document.querySelector('[data-action="worklog"]');
                const box=day.getBoundingClientRect();
                return window.scrollY===0 && box.top>=0 && box.right<=innerWidth &&
                  box.bottom<=innerHeight && day.closest('#nav')!==null &&
                  day.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
            }"""))
            self.log()
            self.do("close")
            self.assertEqual(self.state(), seed)

    def test_home_calendar_same_tab_reload_common_client_and_cancel(self):
        p = self.page
        self.assertEqual(p.locator("#nav button").count(), 5)
        self.log()
        self.form(name="架空<取引先>")
        p.fill("#wl-form [name=siteLabel]", "<b>試験</b>")
        self.save()
        expect(p.locator(".wl-row")).to_contain_text("<b>試験</b>")
        self.do("open")
        p.fill("#wl-form [name=qty]", "2")
        self.accept = False
        self.do("close")
        expect(p.locator("#wl-form [name=qty]")).to_have_value("2")
        self.accept = True
        self.do("close")
        self.assertIn("破棄", self.dialogs[-1])
        p.reload()
        self.ready()
        p.tap("#settings")
        self.party("clients")
        expect(p.locator("#party-list")).to_contain_text("架空<取引先>")
        self.party("close")
        p.tap("#nav [data-view=home]")
        self.log()
        self.do("review")
        p.fill('#worklog [name=month]', "2026-12")
        expect(p.locator("#wl-summary")).to_contain_text("¥18,000")
        self.do("close")
        expect(p.locator("#worklog")).to_be_hidden()
        self.assertIsNone(self.state())

    def two_cutoffs(self):
        p = self.page
        p.clock.set_fixed_time("2026-12-10T06:00:00Z")
        self.log()
        self.form(date="2026-12-18", name="架空A社")
        self.save()
        self.do("add")
        f = p.locator("#wl-form")
        f.locator("[name=client]").select_option("+")
        f.locator("[name=formal]").fill("架空B社")
        f.locator("[name=workDate]").fill("2026-12-21")
        f.locator("[name=rate]").fill("18000")
        f.locator("[name=remember]").check()
        f.locator("[name=cutoff]").select_option("31")
        self.save()
        self.do("add")
        f.locator("[name=workDate]").fill("2027-01-02")
        f.locator("[name=rate]").fill("19000")
        self.save()
        self.do("close")
        self.log()
        p.tap('[data-date="2026-12-21"]')
        self.do("review")

    def test_selected_date_follows_client_to_correct_review(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 690})
        self.two_cutoffs()
        client = p.locator("#worklog [name=client]")
        month = p.locator("#worklog [name=month]")
        expect(client.locator("option:checked")).to_have_text("架空B社")
        expect(month).to_have_value("2026-12")
        client.select_option(label="架空A社")
        expect(month).to_have_value("2027-01")
        expect(p.locator("#wl-summary")).to_contain_text("2026-12-21 〜 2027-01-20")
        client.select_option(label="架空B社")
        expect(month).to_have_value("2026-12")
        self.do("invoice")
        expect(p.locator("#bill-client")).to_contain_text("2026-12-01 〜 2026-12-31")
        expect(p.locator("#bill-lines")).to_contain_text("18,000")
        expect(p.locator("#bill-lines")).not_to_contain_text("19,000")
        p.tap("[data-bill=back]")
        self.width(p)
        # Only a deliberate month selection should override the calendar.
        month.fill("2027-01")
        expect(p.locator("#wl-summary")).to_contain_text("¥19,000")
        client.select_option(label="架空A社")
        client.select_option(label="架空B社")
        expect(month).to_have_value("2027-01")
        self.width(p)
        self.do("selected-period")
        expect(month).to_have_value("2026-12")
        expect(p.locator("#wl-summary")).to_contain_text("¥18,000")

    def test_late_cutoff_and_manual_month_are_distinct(self):
        p = self.page
        self.log()
        self.form(date="2026-12-21")
        p.uncheck("#wl-form [name=remember]")
        self.save()
        self.do("review")
        cutoff = p.locator("#worklog [name=cutoff]")
        month = p.locator("#worklog [name=month]")
        cutoff.select_option("20")
        expect(month).to_have_value("2027-01")
        expect(p.locator("#wl-summary")).to_contain_text("¥18,000")
        month.fill("2026-11")
        cutoff.select_option("31")
        expect(month).to_have_value("2026-11")
        expect(p.locator("[data-wl=selected-period]")).to_contain_text("2026-12-21")
        self.do("selected-period")
        expect(month).to_have_value("2026-12")
        cutoff.select_option("21")
        expect(month).to_have_value("2026-12")
        cutoff.select_option("20")
        expect(month).to_have_value("2027-01")
        self.do("open")
        p.check("#wl-form [name=remember]")
        p.select_option("#wl-form [name=cutoff]", "31")
        self.save()
        expect(month).to_have_value("2026-12")
        expect(p.locator("#wl-summary")).to_contain_text("¥18,000")

    def test_no_calendar_anchor_in_output_or_batch_review(self):
        p = self.page
        p.clock.set_fixed_time("2026-12-23T06:00:00Z")
        self.log()
        self.form(date="2026-12-21")
        self.save()
        self.do("batch")
        for day in ("20", "21"):
            p.tap('[data-date="2026-12-'+day+'"]')
        self.do("review")
        for entry in ("batch", "output"):
            if entry == "output":
                self.do("close")
                p.tap("#nav [data-view=output]")
                p.tap("[data-action=invoice-review]")
            month = p.locator("#worklog [name=month]")
            chosen = month.input_value()
            p.select_option("#worklog [name=cutoff]", "31")
            expect(month).to_have_value(chosen)
            expect(p.locator("[data-wl=selected-period]")).to_have_count(0)

    def test_month_boundary_rate_schedule_draft_and_daily_toll(self):
        p = self.page
        self.log()
        self.form()
        p.locator("#wl-form summary").last.tap()
        p.select_option('#wl-form [name=toll]', "one")
        p.fill('#wl-form [name=tollYen]', "880")
        p.fill('#wl-form [name=rule]', "片道のみ")
        self.save(error="確認")
        p.check('#wl-form [name=verified]')
        self.save()
        for n, status in [(19, "planned"), (18, "draft"), (21, "confirmed")]:
            p.tap(f'[data-date="2026-12-{n}"]')
            self.do("add")
            expect(p.locator('#wl-form [name=rate]')).to_have_value("18000")
            p.select_option('#wl-form [name=status]', status)
            p.fill('#wl-form [name=qty]', "0.5")
            self.save()
        self.do("review")
        expect(p.locator("#wl-summary")).to_contain_text("2026-12-21 〜 2027-01-20")
        expect(p.locator("#wl-summary")).to_contain_text("¥9,000")
        p.fill('#worklog [name=month]', "2026-12")
        expect(p.locator("#wl-summary")).to_contain_text("¥18,880")
        expect(p.locator("#wl-summary")).to_contain_text("集計 1件 ／ 要確認 1件 ／ 除外 1件")
        expect(p.locator("#wl-lines")).to_contain_text("ETC（片道）")
        self.do("open")
        p.select_option('#wl-form [name=status]', "confirmed")
        self.save()
        expect(p.locator("#wl-summary")).to_contain_text("¥27,880")
        self.width(p)

    def test_same_day_requires_review_and_recheck_after_edit(self):
        p = self.page
        self.log()
        self.form()
        self.save()
        self.do("add")
        p.fill('#wl-form [name=siteLabel]', "別の現場")
        self.save()
        self.do("review")
        expect(p.locator("#wl-summary")).to_contain_text("要確認 2件")
        expect(p.locator("#wl-summary")).to_contain_text("未算出")
        self.do("distinct")
        self.assertIn("別の現場", self.dialogs[-1])
        expect(p.locator("#wl-summary")).to_contain_text("¥36,000")
        self.do("open")
        p.fill('#wl-form [name=qty]', "0.5")
        self.save()
        expect(p.locator("#wl-summary")).to_contain_text("要確認 2件")
        self.do("open")
        p.check('#wl-form [name=omit]')
        self.save()
        expect(p.locator("#wl-summary")).to_contain_text("集計 1件 ／ 要確認 0件 ／ 除外 1件")

    def test_existing_client_and_two_month_batch(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 670})
        p.tap("#settings")
        self.party("clients")
        self.add_client("架空商事", "見本A")
        self.party("close")
        p.tap("#nav [data-view=home]")
        self.log()
        self.do("batch")
        p.locator("[data-date]").last.tap()
        self.do("next")
        p.locator("[data-date]").first.tap()
        self.do("add")
        p.select_option('#wl-form [name=client]', index=1)
        p.fill('#wl-form [name=rate]', "17000")
        self.width(p)
        self.save()
        rows = self.record()["entries"]
        self.assertEqual(len(rows), 2)
        self.assertNotEqual(rows[0]["workDate"][:7], rows[1]["workDate"][:7])
        clients = next(c for c in self.raw("tcs-output")["documents"] if c["kind"] == "clients")
        self.assertEqual([x["clientId"] for x in rows], [clients["clients"][0]["id"]]*2)

    def test_two_tabs_no_overwrite_even_after_directory_only_edit(self):
        self.log()
        self.form()
        self.save()
        self.do("open")
        p = self.other_page()
        self.log(p)
        self.do("review", p)
        p.fill('#worklog [name=month]', "2026-12")
        self.do("open", p)
        p.fill("#wl-form [name=rate]", "21000")
        self.save(p)
        self.save(error="別の画面")
        self.assertEqual(self.record()["entries"][0]["unitRateYen"], "21000")
        self.do("close")
        self.log()
        self.do("add")
        self.page.select_option("#wl-form [name=client]", index=1)
        self.page.fill("#wl-form [name=rate]", "18000")
        self.do("close", p)
        p.tap("#settings")
        self.party("clients", p)
        self.add_client("別の会社", "追加", page=p)
        self.save(error="別の画面")
        self.assertEqual(len(self.record()["entries"]), 1)

    def test_abort_between_writes_retry(self):
        p = self.page
        self.log()
        self.form()
        p.evaluate("""() => {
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
        p.tap("#wl-form [type=submit]")
        expect(p.locator("#worklog [role=alert]")).to_be_visible()
        self.assertEqual(self.raw("tcs-output")["documents"], [])
        self.save()
        self.assertEqual(len(self.raw("tcs-output")["documents"]), 2)

    def test_encrypted_restore_new_tablet_no_lab_writes(self):
        self.log()
        self.form()
        self.save()
        self.do("close")
        before = self.raw("tcs-output")["documents"]
        data = self.pack()
        self.assertNotIn("架空の取引先".encode(), data)
        self.page = self.other_page(tablet=True)
        self.inspect(data)
        expect(self.page.locator(".safe-list")).to_contain_text("日報（予定・下書き含む）")
        self.accept_restore()
        self.assertEqual(self.raw()["documents"], before)
        self.log()
        self.do("review")
        self.page.fill('#worklog [name=month]', "2026-12")
        expect(self.page.locator("#wl-summary")).to_contain_text("¥18,000")
        self.width(self.page)
        self.do("open")
        self.page.fill("#wl-form [name=qty]", "0.5")
        self.save()
        self.assertEqual(self.record("tcs-recovered")["entries"][0]["revision"], 2)
        self.assertEqual(self.page.evaluate("Object.keys(localStorage).filter(k=>/billing|worklog/i.test(k))"), [])

    def test_worklog_tab_cannot_save_across_full_restore(self):
        self.log()
        self.form()
        self.save()
        self.do("close")
        backup = self.pack()
        p = self.other_page()
        self.log(p)
        self.do("review", p)
        p.fill('#worklog [name=month]', "2026-12")
        self.do("open", p)
        p.fill('#wl-form [name=qty]', "0.5")
        self.save(p)
        self.do("open", p)
        p.fill('#wl-form [name=qty]', "3")
        self.protect(backup)
        self.accept_restore()
        self.save(p, error="復元")
        self.assertEqual(self.record("tcs-recovered")["entries"][0]["quantity"], "1")
        self.assertEqual(self.record()["entries"][0]["quantity"], "0.5")

    def test_red_sundays_holidays_selected_dates_and_unpublished_year(self):
        p = self.page
        p.clock.set_fixed_time("2026-09-20T06:00:00Z")
        p.context.set_offline(True)
        self.log()

        def day(n):
            return p.locator(f'[data-date="2026-09-{n}"]')

        def red(cell):
            return cell.evaluate(r"""el=>{
                const [r,g,b]=getComputedStyle(el.querySelector('b')||el).color.match(/\d+/g).map(Number);
                return r>g+60 && r>b+60;
            }""")

        self.assertTrue(red(p.locator(".wl-grid > span").first))
        expect(day(20)).to_have_attribute("aria-current", "date")
        expect(day(20)).to_have_attribute("aria-pressed", "true")
        self.assertTrue(red(day(20)))
        self.assertFalse(red(day(19)))
        self.assertFalse(red(day(24)))
        for n, name in [(21, "敬老の日"), (22, "休日"), (23, "秋分の日")]:
            self.assertTrue(red(day(n)))
            day(n).locator("b").tap()
            self.assertTrue(red(day(n)))
            expect(day(n)).to_have_attribute("aria-pressed", "true")
            expect(p.locator("#worklog h3")).to_contain_text(name)
            expect(day(n)).to_have_accessible_name(f"2026-09-{n} {name}")
        self.assertTrue(red(day(20)))
        self.do("batch")
        day(22).tap()
        day(24).tap()
        self.assertTrue(red(day(22)))
        self.assertFalse(red(day(24)))
        self.do("close")
        p.clock.set_fixed_time("2100-01-03T06:00:00Z")
        self.log()
        expect(p.locator("#worklog")).to_contain_text("日曜日のみ赤字")
        expect(p.locator("[data-holiday]")).to_have_count(0)
        self.assertTrue(red(p.locator('[data-date="2100-01-03"]')))

    def test_calendar_site_client_and_count_without_changing_worklog(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 670})
        p.add_style_tag(content="input[type=date],input[type=month]{box-sizing:content-box!important}")
        self.log()
        self.form(name="見本取引先")
        self.assertTrue(p.locator("[name=workDate]").evaluate(
            "x=>x.getBoundingClientRect().right<=x.closest('label').getBoundingClientRect().right"))
        self.save()
        day = p.locator('[data-date="2026-12-20"]')
        expect(day.locator(".wl-place")).to_have_text("見本取引先")
        self.do("open")
        place = '<i>見本</i>「現場」' + "ABC" * 24
        p.fill("[name=siteLabel]", place)
        self.save()
        expect(day.locator(".wl-place")).to_have_text(place)
        expect(day.locator("i")).to_have_count(0)
        expect(day).to_contain_text("実績")
        self.do("add")
        p.fill("[name=siteLabel]", "第二現場")
        self.save()
        expect(day).to_contain_text("2件")
        snapshot = self.record()
        for width in (320, 393, 820):
            p.set_viewport_size({"width": width, "height": 800})
            self.width(p)
            self.assertTrue(day.evaluate("""b=>b.scrollWidth<=b.clientWidth+1 &&
                b.offsetHeight>=44 && b.offsetHeight===b.nextElementSibling.offsetHeight"""))
        day.tap()
        expect(p.locator("#worklog .wl-row")).to_have_count(2)
        expect(p.locator("#worklog")).to_contain_text(place)
        self.do("review")
        expect(p.locator("#wl-summary")).to_contain_text("要確認 2件")
        self.assertTrue(p.locator("[name=month]").evaluate(
            "x=>x.getBoundingClientRect().right<=x.closest('label').getBoundingClientRect().right"))
        self.assertEqual(self.record(), snapshot)

    def test_save_stays_visible_without_covering_the_form(self):
        p = self.page
        self.log()
        self.do("add")
        submit = p.locator("#wl-form [type=submit]")
        for width, height in [(390, 844), (320, 690), (820, 1180), (390, 510)]:
            p.set_viewport_size(dict(width=width, height=height))
            self.width(p)
            for pos in (0, 0.5, 1):
                self.assertTrue(submit.evaluate("""(save, part) => {
                    const scroll = document.querySelector('#wl-form .wl-scroll');
                    if (!scroll) return false;
                    scroll.scrollTop = (scroll.scrollHeight - scroll.clientHeight) * part;
                    const r = save.getBoundingClientRect();
                    return r.bottom <= innerHeight && r.top >= scroll.getBoundingClientRect().bottom
                        && r.height >= 44 && save.contains(document.elementFromPoint(
                            (r.left + r.right) / 2, (r.top + r.bottom) / 2));
                }""", pos))
            self.save(error="取引先名")
            expect(p.locator("#wl-form [name=formal]")).to_be_focused()
            expect(p.locator("#wl-error")).to_be_in_viewport()
        self.assertEqual(self.raw("tcs-output")["documents"], [])
        p.fill("#wl-form [name=formal]", "架空の取引先")
        p.fill("#wl-form [name=rate]", "18000")
        submit.evaluate("b => { b.click(); b.click(); }")
        expect(p.locator("#worklog [role=status]")).to_contain_text("保存しました")
        self.assertEqual(len(self.record()["entries"]), 1)

    def prior_trip(self, date="2026-12-15", origin="試験 <b>倉庫</b>", status="confirmed"):
        p = self.page
        self.do("add")
        f = p.locator("#wl-form")
        f.locator("[name=workDate]").fill(date)
        if f.locator("[name=client]").input_value() == "+":
            f.locator("[name=formal]").fill("架空A社")
        f.locator("[name=rate]").fill("18000")
        f.locator("[name=status]").select_option(status)
        f.locator("#wl-travel summary").tap()
        f.locator("[name=fuel]").select_option("yes")
        f.locator("[name=toll]").select_option("one")
        for key, value in [("origin", origin), ("km", "100"), ("kmPerL", "10"),
                           ("yenPerL", "170"), ("tollYen", "880"), ("rule", "片道分")]:
            f.locator(f"[name={key}]").fill(value)
        f.locator("[name=verified]").check()
        self.save()

    def test_fuel_hint_is_opt_in_and_preserves_manual_values(self):
        p = self.page
        p.set_viewport_size(dict(width=320, height=690))
        self.log()
        self.prior_trip()
        before = self.record()
        self.do("add")
        f = p.locator("#wl-form")
        f.locator("[name=rate]").fill("18000")
        f.locator("[name=workDate]").fill("2026-12-16")
        f.locator("#wl-travel summary").tap()
        f.locator("[name=fuel]").select_option("yes")
        hint = f.locator("#wl-fuel-hint")
        expect(hint).to_contain_text("2026-12-15")
        expect(hint).to_contain_text("試験 <b>倉庫</b>")
        expect(hint).to_contain_text("170")
        expect(hint.locator("b")).to_have_count(0)
        expect(f.locator("[name=origin]")).to_have_value("")
        f.locator("[name=yenPerL]").fill("180")
        f.locator("[name=verified]").check()
        self.do("fuel-hint")
        for k, v in [("origin", "試験 <b>倉庫</b>"), ("kmPerL", "10"), ("yenPerL", "180"),
                     ("km", ""), ("rule", ""), ("toll", "none"), ("tollYen", ""), ("returnYen", "")]:
            expect(f.locator(f"[name={k}]")).to_have_value(v)
        expect(f.locator("[name=verified]")).not_to_be_checked()
        self.assertEqual(self.record(), before)
        f.locator("[name=km]").fill("100")
        f.locator("[name=rule]").fill("今回の往復")
        self.save(error="チェック")
        f.locator("[name=verified]").check()
        expect(f.locator("#wl-total")).to_contain_text("19,800")
        self.width(p)
        self.save()
        self.assertEqual(self.record()["entries"][0], before["entries"][0])

    def test_fuel_hint_scopes_client_date_and_confirmed_trip(self):
        self.log()
        self.prior_trip("2026-12-15", "対象")
        self.prior_trip("2026-12-18", "未来")
        self.prior_trip("2026-12-16", "下書き", "draft")
        self.prior_trip("2026-12-12", "古い")
        self.do("add")
        f = self.page.locator("#wl-form")
        date = f.locator("[name=workDate]")
        date.fill("2026-12-17")
        f.locator("#wl-travel summary").tap()
        f.locator("[name=fuel]").select_option("yes")
        hint = f.locator("#wl-fuel-hint")
        expect(hint).to_contain_text("対象")
        date.fill("2026-12-12")
        expect(hint).to_be_hidden()
        date.fill("2026-12-19")
        expect(hint).to_contain_text("未来")
        f.locator("[name=client]").select_option("+")
        expect(hint).to_be_hidden()
        expect(f.locator("[name=origin]")).to_have_value("")

    def test_fuel_hint_skips_conflicting_origins_on_latest_date(self):
        self.log()
        self.prior_trip("2026-12-13", "旧倉庫")
        self.prior_trip("2026-12-15", "倉庫A")
        self.prior_trip("2026-12-15", "倉庫B")
        self.do("add")
        f = self.page.locator("#wl-form")
        f.locator("[name=workDate]").fill("2026-12-17")
        f.locator("#wl-travel summary").tap()
        f.locator("[name=fuel]").select_option("yes")
        expect(f.locator("#wl-fuel-hint")).to_be_hidden()
        expect(f.locator("[name=origin]")).to_have_value("")
        f.locator("[name=workDate]").fill("2026-12-15")
        expect(f.locator("#wl-fuel-hint")).to_contain_text("旧倉庫")

    def test_missing_travel_opens_exact_entry_from_review(self):
        p = self.page
        self.log()
        self.form(date="2026-12-18")
        self.save()
        p.tap('[data-date="2026-12-19"]')
        self.do("add")
        p.fill("#wl-form [name=siteLabel]", "遠方の試験現場")
        self.save()
        self.do("review")
        expect(p.locator("[data-wl=travel]")).to_have_count(2)
        expect(p.locator("[data-wl=create-invoice]")).to_have_count(0)
        expect(p.locator("[data-wl=invoice].primary")).to_have_count(0)
        p.locator("[data-wl=travel]").filter(has_text="遠方の試験現場").tap()
        f = p.locator("#wl-form")
        expect(f.locator("[name=workDate]")).to_have_value("2026-12-19")
        expect(f.locator("[name=toll]")).to_be_in_viewport()
        f.locator("[name=toll]").select_option("one")
        f.locator("[name=tollYen]").fill("880")
        f.locator("[name=rule]").fill("往路")
        f.locator("[name=verified]").check()
        self.save()
        expect(p.locator("[data-wl=travel]")).to_have_count(1)
        expect(p.locator("[data-wl=travel]")).to_contain_text("2026-12-18")
        self.accept = False
        self.do("none")
        expect(p.locator("[data-wl=create-invoice]")).to_have_count(0)
        self.accept = True
        self.do("none")
        expect(p.locator("[data-wl=create-invoice]")).to_be_visible()
        expect(p.locator("#wl-summary")).to_contain_text("36,880")

    def test_travel_error_targets_rule_clears_and_preserves_only_unchanged_verification(self):
        p = self.page
        self.log()
        self.form(date="2026-12-16")
        form = p.locator("#wl-form")
        details = form.locator("details").last
        rule, verified = form.locator("[name=rule]"), form.locator("[name=verified]")
        details.locator("summary").tap()
        form.locator("[name=toll]").select_option("one")
        form.locator("[name=tollYen]").fill("880")
        expect(rule).to_have_attribute("required", "")
        verified.check()
        details.locator("summary").tap()
        self.save(error="交通費条件を入力")
        expect(rule).to_be_focused()
        expect(rule).to_be_in_viewport()
        expect(rule).to_have_attribute("aria-invalid", "true")
        expect(form.get_by_text("その日の交通費条件を入力してください。", exact=True)).to_have_count(1)
        self.assertEqual(self.raw("tcs-output")["documents"], [])
        rule.fill("片道分")
        expect(verified).not_to_be_checked()
        expect(p.locator("#wl-error")).to_be_hidden()
        expect(p.locator("#wl-verified-note")).to_contain_text("再確認")
        form.locator("[data-wl=fix]").tap()
        expect(verified).to_be_focused()
        verified.check()
        expect(p.locator("#wl-error")).to_be_hidden()
        expect(p.locator("#wl-total")).to_contain_text("18,880")
        self.save()
        before = self.record()
        self.do("open")
        expect(verified).to_be_checked()
        expect(p.locator("#wl-verified-note")).to_contain_text("確認済み")
        expect(p.locator("#wl-total")).to_contain_text("18,880")
        form.locator("[name=tollYen]").fill("990")
        expect(verified).not_to_be_checked()
        self.save(error="チェック")
        self.assertEqual(self.record(), before)
        self.do("back")
        self.do("review")
        expect(p.locator("#wl-summary")).to_contain_text("18,880")
        self.do("invoice")
        expect(p.locator("#bill-total")).to_contain_text("20,768")

    def test_travel_feedback_uses_engine_for_both_directions_and_fuel_rounding(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 640})
        self.log()
        self.form()
        f = p.locator("#wl-form")
        f.locator("summary").last.tap()
        f.locator("[name=toll]").select_option("both")
        f.locator("[name=tollYen]").fill("880")
        f.locator("[name=rule]").fill("往復分")
        verified = f.locator("[name=verified]")
        verified.check()
        self.save(error="整数円")
        expect(f.locator("[name=returnYen]")).to_be_focused()
        f.locator("[name=returnYen]").fill("920")
        f.locator("[name=fuel]").select_option("yes")
        verified.check()
        self.save(error="出発地点")
        expect(f.locator("[name=origin]")).to_be_focused()
        for key, value in [("origin", "倉庫"), ("km", "1"), ("kmPerL", "3"), ("yenPerL", "100")]:
            f.locator(f"[name={key}]").fill(value)
        verified.check()
        self.save(error="丸め")
        expect(f.locator("[name=fuelRound]")).to_be_focused()
        f.locator("[name=fuelRound]").select_option("floor")
        expect(verified).not_to_be_checked()
        verified.check()
        expect(p.locator("#wl-error")).to_be_hidden()
        expect(p.locator("#wl-total")).to_contain_text("19,833")
        self.width(p)
        self.save()

    def test_internal_work_cost_edit_units_and_no_invoice(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 670})
        self.log()
        self.form()
        f = p.locator("#wl-form")
        kind = f.locator("[name=kind]")
        kind.select_option("contractWork")
        expect(f.locator("[name=qty],[name=rate],[name=toll]")).to_have_count(0)
        expect(f.locator("#wl-defaults")).to_be_hidden()
        self.save()
        expect(p.locator('[data-date="2026-12-20"]')).to_contain_text("請負")
        self.assertEqual(self.record()["terms"], [])
        self.do("add")
        kind.select_option("subcontract")
        f.locator("[name=vendor]").fill("<架空外注先>")
        f.locator("[name=costRate]").fill("16000")
        f.locator("[name=costUnit]").select_option("m")
        expect(f.locator("[name=costRate]")).to_have_value("")
        expect(f.locator("[name=costQty]")).to_have_value("")
        f.locator("[name=costQty]").fill("12.5")
        f.locator("[name=costRate]").fill("151")
        self.save(error="整数円")
        expect(f.locator("[name=costRate]")).to_be_focused()
        f.locator("[name=costRate]").fill("150")
        expect(f.locator("#wl-total")).to_contain_text("¥1,875")
        kind.select_option("supportLabor")
        expect(f.locator("[name=rate]")).to_have_value("")
        expect(f.locator("[name=vendor]")).to_have_count(0)
        kind.select_option("subcontract")
        expect(f.locator("[name=costRate]")).to_have_value("150")
        for width, height in [(320, 670), (375, 812), (393, 852), (430, 932), (820, 1180), (844, 390)]:
            p.set_viewport_size({"width": width, "height": height})
            self.width(p)
        self.save()
        self.do("review")
        p.select_option("#worklog [name=cutoff]", "20")
        expect(p.locator("#wl-internal")).to_contain_text("<架空外注先>")
        expect(p.locator("#wl-internal")).to_contain_text("¥1,875")
        expect(p.locator("[data-wl=none],[data-wl=distinct],[data-wl=invoice]")).to_have_count(0)
        p.locator('.wl-row:has([data-kind="subcontract"])').tap()
        expect(f.locator("[name=costQty]")).to_have_value("12.5")
        kind.select_option("contractWork")
        self.accept = False
        f.locator("[type=submit]").tap()
        self.assertIn("外注から自社請負", self.dialogs[-1])
        self.assertEqual(self.record()["entries"][1]["kind"], "subcontract")
        self.accept = True
        self.save()
        expect(p.locator("#wl-internal")).to_contain_text("実績なし")
        expect(p.locator("#wl-internal")).to_contain_text("自社請負　1日")
        self.assertNotIn("cost", self.record()["entries"][1])

    def test_external_order_duplicate_batch_cancel_and_intentional_save(self):
        p = self.page
        self.log()
        self.form()
        for batch in (False, True):
            if batch:
                self.do("batch")
                for day in ("19", "20"):
                    p.tap('[data-date="2026-12-'+day+'"]')
                self.do("add")
            p.select_option("#wl-form [name=kind]", "subcontract")
            p.fill("#wl-form [name=siteLabel]", "見本南棟")
            p.fill("#wl-form [name=vendor]", "見本外注")
            p.fill("#wl-form [name=costQty]", "3.0" if batch else "3")
            p.fill("#wl-form [name=costRate]", "10001")
            if batch:
                before = self.record()
                self.accept = False
                p.tap("#wl-form [type=submit]")
                for part in ("2026-12-20", "見本南棟", "見本外注", "¥30,003", "別の発注", "全日分"):
                    self.assertIn(part, self.dialogs[-1])
                self.assertNotIn("2026-12-19", self.dialogs[-1])
                expect(p.locator("#wl-form [name=costQty]")).to_have_value("3.0")
                self.assertEqual(self.record(), before)
                self.accept = True
            self.save()
        self.assertEqual(len(self.record()["entries"]), 3)
        self.do("review")
        p.select_option("#worklog [name=cutoff]", "20")
        expect(p.locator("#wl-internal")).to_contain_text("¥90,009")
        expect(p.locator("[data-wl=invoice]")).to_have_count(0)

    def test_external_order_rollback_exact_preview_before_protected_restore(self):
        p = self.page
        p.set_viewport_size({"width": 320, "height": 670})
        self.log()
        self.form()
        p.select_option("#wl-form [name=kind]", "subcontract")
        p.fill("#wl-form [name=vendor]", "<img>架空外注")
        p.fill("#wl-form [name=costQty]", "3")
        p.fill("#wl-form [name=costRate]", "10001")
        self.save()
        self.do("close")
        original = self.record()
        older = self.pack()
        p.tap("#nav [data-view=home]")
        self.log()
        self.do("review")
        p.fill('#worklog [name=month]', "2026-12")
        p.select_option("#worklog [name=cutoff]", "20")
        self.do("open")
        p.fill("#wl-form [name=costRate]", "10002")
        self.save()
        self.do("close")
        current = self.record()
        self.inspect(older)
        cost = p.locator("#safe-costs")
        for message in ("税別", "端末 ¥30,006 → 復元後 ¥30,003", "差額 −¥3", "第2版 → 第1版"):
            expect(cost.locator("summary")).to_contain_text(message)
        cost.locator("summary").tap()
        expect(cost.locator("li")).to_contain_text("<img>架空外注")
        expect(cost.locator("li")).to_contain_text("¥10,002")
        expect(cost.locator("img")).to_have_count(0)
        self.wait_safe()
        expect(p.locator("[data-safe=apply]")).to_be_disabled()
        self.safe("close")
        self.assertEqual(self.record(), current)
        self.protect(older)
        self.accept_restore()
        self.assertEqual(self.record("tcs-recovered"), original)

    def test_internal_batch_scoped_to_close_and_party(self):
        p = self.page
        self.log()
        self.form()
        self.save()
        self.do("batch")
        for day in ("19", "20", "21"):
            p.tap('[data-date="2026-12-'+day+'"]')
        self.do("add")
        p.select_option("#wl-form [name=kind]", "subcontract")
        p.select_option("#wl-form [name=costUnit]", "式")
        p.fill("#wl-form [name=costQty]", "1")
        p.fill("#wl-form [name=costRate]", "7400")
        self.save()
        self.assertEqual(len(self.record()["entries"]), 4)
        self.do("review")
        expect(p.locator("#wl-internal")).to_contain_text("¥14,800")
        expect(p.locator("#wl-summary")).to_contain_text("¥18,000")
        expect(p.locator("[data-wl=distinct]")).to_have_count(0)
        p.fill("#worklog [name=month]", "2027-01")
        expect(p.locator("#wl-internal")).to_contain_text("¥7,400")
        expect(p.locator("[data-wl=invoice]")).to_have_count(0)
        self.do("cal")
        self.do("add")
        p.fill("#wl-form [name=workDate]", "2026-12-20")
        p.select_option("#wl-form [name=client]", "+")
        p.fill("#wl-form [name=formal]", "架空の別会社")
        p.select_option("#wl-form [name=kind]", "contractWork")
        self.save()
        self.do("review")
        expect(p.locator("#worklog [name=client] option:checked")).to_have_text("架空の別会社")
        p.select_option("#worklog [name=cutoff]", "20")
        expect(p.locator("#wl-internal")).to_contain_text("実績なし")
        expect(p.locator("#wl-internal")).not_to_contain_text("7,400")
