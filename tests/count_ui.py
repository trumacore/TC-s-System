"""F-002B. Synthetic IndexedDB, independent contexts, no production traffic."""
import copy
import json
import time
import unittest

from playwright.sync_api import expect
from quantity_ui import BrowserCase, URL, workspace


def fixture(count=2, history=1):
    seed = workspace(mode="linear", lengthMm=1500, count=count)
    record = seed["projects"][0]
    data = record["current"]
    data["counters"].append(dict(id="b", projectId="p", groupId="north", itemId="parts",
                                 itemName="部品", mode="quantity", unit="個", widthMm=None, count=0))
    # Each revision is a full project, including the two counters.
    for rev in range(1, history):
        item = copy.deepcopy(record["history"][0])
        item.update(reason="edit", revision=rev)
        item["data"]["project"]["revision"] = rev
        record["history"].append(item)
    record["current"] = copy.deepcopy(record["history"][-1]["data"])
    seed["generation"] = history
    return seed


class Counts(BrowserCase):
    def load(self, seed=None):
        self.state(seed or fixture())
        self.page.reload()
        self.ready()
        self.click("#nav [data-view=takeoff]")

    def burst(self, actions, then=None):
        # One JS task guarantees subsequent taps arrive before any IDB completion.
        return self.page.evaluate("""([actions, then]) => {
          for (const [id, sign] of actions) {
            const button = document.querySelector('[data-tk-card="'+id+'"] [data-tk='+
              (sign==='+'?'plus':'minus')+']');
            button.click();
          }
          if(then) document.querySelector(then).click();
          return [...document.querySelectorAll('[data-tk-count]')].map(n=>n.textContent);
        }""", [actions.split(), then])

    def persisted(self, expected):
        self.ready()
        record = self.state()["projects"][0]
        self.assertEqual([c["count"] for c in record["current"]["counters"]], expected)
        self.assertEqual(record["current"], record["history"][-1]["data"])
        self.assertEqual(record["current"]["project"]["revision"], len(record["history"]) - 1)
        return record

    def fault(self, name, attempt=1):
        self.page.evaluate("""([name, n]) => {
          const original = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function(...args) {
            if (this.name==='workspace' && --n===0) {
              IDBObjectStore.prototype.put = original;
              if (name==='AbortError') { this.transaction.abort(); return; }
              throw new DOMException('injected', name);
            }
            return original.apply(this,args);
          };
        }""", [name, attempt])

    def unsaved(self, count):
        expect(self.page.locator("#error")).to_contain_text(f"未保存 {count} 件", timeout=2500)

    def test_return_to_same_face_after_count_and_calc(self):
        seed = workspace(mode="linear", lengthMm=1500, count=2)
        data = seed["projects"][0]["current"]
        template = data["counters"][0]
        data.update(groups=[], counters=[])
        for i, face in enumerate(["北面", "東面", "南面", "西面"]):
            group = "g" + str(i)
            data["groups"].append(dict(id=group, projectId="p", name=face))
            for j in range(6):
                data["counters"].append(dict(template, id=f"c{i}-{j}", groupId=group,
                                             itemId=f"joint{j}", itemName=f"目地{j+1}", widthMm=5+j))
        self.load(seed)
        p = self.page
        p.select_option("#tk-jump", label="西面")
        expect(p.locator("[data-tk-group]").last).to_be_in_viewport()
        last = p.locator('[data-tk-card="c3-5"] [data-tk=plus]')
        last.evaluate("el=>el.scrollIntoView({block:'center'})")
        before = last.bounding_box()["y"]
        last.evaluate("""el => { el.click(); document.querySelector('#nav [data-view=calc]').click(); }""")
        p.wait_for_selector("#ca-results")
        self.assertEqual(p.evaluate("scrollY"), 0)
        p.tap("#nav [data-view=takeoff]")
        self.assertAlmostEqual(last.bounding_box()["y"], before, delta=3)
        expect(p.locator('[data-tk-card="c3-5"] .tk-face')).to_have_text("西面")
        expect(p.locator("[data-tk-total-length]")).to_have_text("73.5")
        self.persisted([2]*23 + [3])
        p.tap("#nav [data-view=home]")
        p.tap("#nav [data-view=takeoff]")
        self.assertAlmostEqual(last.bounding_box()["y"], before, delta=3)

    def test_quiet_plus_minus_and_delayed_pending(self):
        self.load()
        status = self.page.locator("#status")
        before = status.inner_text()
        # Read styles and text in the tap task, before IndexedDB can complete.
        observed = self.page.evaluate("""() => {
          const s=document.querySelector('#status'), b=document.querySelector('[data-tk=plus]');
          const read=()=>[s.innerText,getComputedStyle(s).color,getComputedStyle(s).position,
                          b.getBoundingClientRect().top];
          const results=[read()];
          for (const op of ['plus','minus','plus']){
            document.querySelector('[data-tk='+op+']').click();
            results.push(read());
          }
          return results;
        }""")
        self.assertEqual(observed, [observed[0]] * 4)
        self.persisted([3, 0])
        self.assertEqual(status.inner_text(), before)
        # Delay one real write without altering the saved record.
        self.page.evaluate("""async () => {
          const db=await new Promise(resolve=>{
            const req=indexedDB.open('fortress-core');
            req.onsuccess=()=>resolve(req.result);
          });
          const tx=db.transaction('workspace','readwrite'), store=tx.objectStore('workspace');
          const end=performance.now()+5000;
          function hold(){if(!window.release && performance.now()<end)store.get('unused').onsuccess=hold;}
          hold();
          tx.oncomplete=()=>db.close();
        }""")
        try:
            self.burst("a-")
            self.assertEqual(status.inner_text(), before)
            expect(status).to_have_css("position", "sticky", timeout=3000)
            self.assertIn("未保存 1 件", status.inner_text())
        finally:
            self.page.evaluate("window.release=true")
        self.persisted([2, 0])
        self.assertEqual(status.inner_text(), before)

    def test_two_clicks_persist(self):
        self.load()
        self.burst("a+ a+")
        self.page.wait_for_timeout(250)
        self.persisted([4, 0])

    def test_order_floor_cards_and_reload(self):
        self.load()
        for n in range(3):
            # A minus at zero must remain a no-op, even inside a burst.
            actual = self.burst("b- a+ b+ b- b- a- a+ b+ b- a+")
            self.assertEqual(actual, [str(4 + 2*n), "0"])
            self.persisted([4 + 2*n, 0])
        self.burst("b+ a- b+")
        self.persisted([7, 2])
        self.page.reload()
        self.ready()
        self.click("#nav [data-view=takeoff]")
        expect(self.page.locator("[data-tk-total-length]")).to_have_text("10.5")
        expect(self.page.locator("[data-tk-other-totals]")).to_contain_text("2 個")

    def test_pending_and_unload_guard(self):
        self.load()
        result = self.page.evaluate("""() => {
          const b=document.querySelector('[data-tk=plus]'); b.click(); b.click();
          return [document.querySelector('#status').textContent,
                  dispatchEvent(new Event('beforeunload',{cancelable:true}))];
        }""")
        self.assertIn("未保存 2 件", result[0])
        self.assertFalse(result[1])
        self.persisted([4, 0])
        self.assertTrue(self.page.evaluate("dispatchEvent(new Event('beforeunload',{cancelable:true}))"))

    def test_editor_waits_and_count_from_editor(self):
        self.load()
        self.burst("a+ a+", "[data-tk=edit]")
        expect(self.field("count")).to_have_value("4", timeout=2500)
        self.burst("a+ a+")
        self.persisted([6, 0])
        expect(self.page.locator("#tk-form")).to_have_count(0)

    def test_delete_follows_save(self):
        self.load()
        self.burst("a+ a+", "[data-tk=delete]")
        expect(self.page.locator('[data-tk-card="a"]')).to_have_count(0, timeout=2500)
        record = self.persisted([0])
        self.assertEqual(record["history"][-2]["data"]["counters"][0]["count"], 4)

    def test_navigation_backup_reload_and_other_project(self):
        seed = fixture()
        second = copy.deepcopy(seed["projects"][0])
        for p in [second["current"], second["history"][0]["data"]]:
            p["project"].update(id="q", name="別現場")
            for x in p["groups"] + p["counters"]:
                x["projectId"] = "q"
        seed["projects"].append(second)
        self.load(seed)
        self.burst("a+ b+ a+", "#settings")
        with self.page.expect_download() as download:
            self.click("[data-action=backup]")
        backup = json.loads(download.value.path().read_text())["workspace"]
        self.assertEqual(backup, self.state())
        self.click("[data-action=reload]")
        self.click("#nav [data-view=home]")
        self.click("[data-view=projects]")
        self.click('[data-project="q"]')
        self.click("#nav [data-view=takeoff]")
        self.burst("a- a-")
        self.persisted([4, 1])
        self.assertEqual(self.state()["projects"][1]["current"]["counters"][0]["count"], 0)

    def test_quota_retry_once(self):
        self.load()
        self.fault("QuotaExceededError")
        self.burst("a+ b+ a+", "#settings")
        self.unsaved(3)
        expect(self.page.locator("#error")).to_contain_text("容量")
        self.assertEqual(self.saved()["count"], 2)
        self.page.evaluate("""() => {
          const b=document.querySelector('[data-action=count-retry]'); b.click(); b.click();
        }""")
        self.persisted([4, 1])
        expect(self.page.locator("[data-tk-card]")).to_have_count(2)

    def test_abort_after_committed_prefix(self):
        self.load()
        self.fault("AbortError", attempt=2)
        self.burst("a+ a+ b+")
        self.unsaved(2)
        self.assertEqual(self.saved()["count"], 3)
        self.click("[data-action=count-retry]")
        self.persisted([4, 1])

    def test_discard_needs_confirmation(self):
        self.load()
        self.fault("AbortError")
        self.burst("a+ a+")
        self.unsaved(2)
        self.accept = False
        self.page.click("[data-action=count-discard]")
        self.unsaved(2)
        self.accept = True
        self.click("[data-action=count-discard]")
        self.persisted([2, 0])
        expect(self.page.locator("[data-tk-count]").first).to_have_text("2")

    def concurrent(self, action):
        other = self.page.context.new_page()
        other.goto(URL)
        other.wait_for_selector('#status[data-state=saved]')
        other.click("#nav [data-view=takeoff]")
        other.on("dialog", lambda dialog: dialog.accept())
        other.locator(f"[data-tk={action}]").first.click()
        other.wait_for_selector('#status[data-state=saved]')
        other.close()

    def test_conflict_explicit_retry(self):
        self.load()
        self.concurrent("plus")
        self.burst("a+ b+ a+")
        self.unsaved(3)
        self.assertEqual(self.saved()["count"], 3)
        self.accept = False
        self.page.click("[data-action=count-retry]")
        self.unsaved(3)
        self.assertEqual(self.saved()["count"], 3)
        self.accept = True
        self.click("[data-action=count-retry]")
        self.persisted([5, 1])

    def test_conflict_deleted_target(self):
        self.load()
        self.concurrent("delete")
        self.burst("a+ b+")
        self.unsaved(2)
        self.page.click("[data-action=count-retry]")
        self.unsaved(2)
        self.click("[data-action=count-discard]")
        self.persisted([0])

    def test_snapshot_failure_cannot_commit_then_replay(self):
        self.load()
        self.page.evaluate("""() => {
          const copy = window.structuredClone;
          window.structuredClone = function(value, ...args) {
            if (value?.projects && value.generation === 2) {
              window.structuredClone = copy;
              throw new DOMException('injected', 'DataCloneError');
            }
            return copy(value, ...args);
          };
        }""")
        self.burst("a+")
        self.unsaved(1)
        self.assertEqual(self.saved()["count"], 2)
        self.click("[data-action=count-retry]")
        self.persisted([3, 0])

    def test_conflict_keeps_other_card(self):
        self.load()
        self.concurrent("plus")
        self.burst("b+ b+")
        self.unsaved(2)
        self.click("[data-action=count-retry]")
        self.persisted([3, 2])

    def test_conflict_cannot_replay_minus_below_zero(self):
        self.load(fixture(1))
        self.concurrent("minus")
        self.burst("a- b+")
        self.unsaved(2)
        self.page.click("[data-action=count-retry]")
        self.unsaved(2)
        self.click("[data-action=count-discard]")
        self.persisted([0, 0])

    def test_timed_pair(self):
        for history, hold in [(1, False), (201, False), (1001, False), (1001, True)]:
            with self.subTest(history=history, hold=hold):
                seed = fixture(1000, history)
                self.load(seed)
                if hold:
                    # Keep a separate connection's write transaction open across both clicks.
                    self.page.evaluate("""async () => {
                      const db=await new Promise((resolve,reject)=>{
                        const r=indexedDB.open('fortress-core');
                        r.onsuccess=()=>resolve(r.result);
                        r.onerror=()=>reject(r.error);
                      });
                      const tx=db.transaction('workspace','readwrite');
                      const store=tx.objectStore('workspace');
                      const deadline=performance.now()+5000;
                      window.release=false;
                      function wait(){
                        if(!window.release && performance.now()<deadline)
                          store.get('unused').onsuccess=wait;
                      }
                      wait();
                      tx.oncomplete=()=>db.close();
                    }""")
                self.page.evaluate("""() => {
                  window.taps=[]; window.commits=[];
                  document.addEventListener('click', e=>{
                    if(e.isTrusted && e.target.closest('[data-tk=plus]')) taps.push(performance.now());
                  }, true);
                  const open=IDBDatabase.prototype.transaction;
                  IDBDatabase.prototype.transaction=function(...args){
                    const tx=open.apply(this,args);
                    if(tx.mode==='readwrite') tx.addEventListener('complete',()=>commits.push(performance.now()));
                    return tx;
                  };
                }""")
                btn = self.page.locator("[data-tk=plus]").first
                btn.scroll_into_view_if_needed()
                box = btn.bounding_box()
                point = box["x"] + 15, box["y"] + 15
                start = time.monotonic()
                self.page.mouse.click(*point)
                time.sleep(max(0, 0.2 - (time.monotonic() - start)))
                self.page.mouse.click(*point)
                if hold:
                    pending = self.page.evaluate("""() => {
                      window.release=true;
                      return [document.querySelector('[data-tk-count]').textContent,
                              document.querySelector('#status').textContent, commits.length];
                    }""")
                    self.assertEqual(pending[0], "1,002")
                    self.assertIn("未保存 2 件", pending[1])
                    self.assertEqual(pending[2], 0)
                # The old UI reported saved for the first 250 ms of a pending write.
                self.page.wait_for_timeout(1000)
                self.page.wait_for_function("commits.length && document.querySelector('#status').dataset.state==='saved'")
                taps, commits = self.page.evaluate("[taps,commits]")
                record = self.state()["projects"][0]
                total = record["current"]["counters"][0]["count"]
                size = len(json.dumps(seed, ensure_ascii=False, separators=(',', ':')).encode())
                print(f"history={history} hold={hold} bytes={size} interval={taps[1]-taps[0]:.1f}ms "
                      f"first={commits[0]-taps[0]:.1f}ms last={commits[-1]-taps[0]:.1f}ms "
                      f"writes={len(commits)} count={total}", flush=True)
                self.assertEqual(total, 1002)
                self.assertEqual(len(record["history"]), history + len(commits))
                self.assertEqual(record["current"], record["history"][-1]["data"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
