"""F-004. Create all projects through the distribution UI, never seed IndexedDB."""
import csv
import io
import json
import os
import tempfile
import unittest
from pathlib import Path

from playwright.sync_api import expect
from qa_restore import restore_page
from quantity_ui import BrowserCase, HTML, URL

# Independent acceptance values. Counter lengths and opening dimensions are mm.
SITES = [
    dict(name="QA-01 標準改修", counters=[
        ("東面", "目地", 8, dict(lengthMm=10000, widthMm=10)),
        ("東面", "金物", 5, dict(unit="個"))],
        length="80", pieces=5, volume=8000, packages="2 缶", price=5000, material=10000,
        primer=1700, cost=11700, net=53000, tax=5300, gross=58300, profit=41300,
        lines=[("目地", "80", "m", 650, 52000), ("金物", "5", "個", 200, 1000)]),
    dict(name="QA-02 複数面・未確定から確定へ", counters=[
        ("北面", "北面目地", 20, dict(lengthMm=5000, widthMm=10)),
        ("南面", "南面開口", 24, dict(heightMm=1800, breadthMm=1200, widthMm=10)),
        ("南面", "換気フード", 20, dict(unit="個"))],
        length="244", pieces=20, volume=24400, packages="7 缶", price=3000, material=21000,
        primer=6000, cost=27000, net=162600, tax=16260, gross=178860, profit=135600,
        lines=[("北面目地", "100", "m", 650, 65000), ("南面開口", "144", "m", 650, 93600),
               ("換気フード", "20", "個", 200, 4000)]),
    dict(name="QA-03 端数境界", counters=[
        ("西面", "目地", 3, dict(lengthMm=2007, widthMm=5)),
        ("西面", "目地", 1, dict(lengthMm=639, widthMm=5))],
        length="6.66", pieces=0, volume=333, packages="1 本", price=900, material=900,
        primer=None, cost=900, net=4329, tax=432, gross=4761, profit=3429,
        lines=[("目地", "6.66", "m", 650, 4329)]),
]


def yen(n):
    return f"¥{n:,}"


class FieldE2E(BrowserCase):
    def nav(self, view):
        self.click(f"#nav [data-view={view}]")

    def compare(self, label, expected, actual):
        self.assertEqual(actual, expected, f"{self.code} {label}")
        if self.recording:
            self.results.append([self.code, label, expected, actual, "一致"])

    def shot(self, stage):
        self.assertFalse(self.page.evaluate("document.documentElement.scrollWidth > innerWidth"))
        self.page.evaluate("scrollTo(0,0)")
        self.page.screenshot(path=self.folder / f"{self.code}-{stage}.jpg",
                             full_page=True, quality=86, animations="disabled",
                             # Keep the fixed footer from covering evidence in a tall capture.
                             style="#nav {position:static!important}" if stage != "conflict" else "")

    def fill(self, **fields):
        for name, value in fields.items():
            self.field(name).fill(str(value))

    def create(self, site):
        self.nav("home")
        self.click("[data-action=create]")
        self.page.fill("#project-name", site["name"])
        self.submit()
        self.nav("takeoff")
        groups = set()
        for i, (group, name, count, data) in enumerate(site["counters"]):
            if group not in groups:
                self.click("[data-tk=group]")
                self.fill(groupName=group)
                self.submit()
                groups.add(group)
            self.click("[data-tk=new]")
            mode = "quantity" if "unit" in data else "perimeter" if "heightMm" in data else "linear"
            self.field("mode").select_option(mode)
            self.field("groupId").select_option(label=group)
            # Leave one width pending until the shared purchase price is saved.
            fields = dict(data)
            if self.code == "QA-02" and mode == "perimeter":
                fields["widthMm"] = ""
            self.fill(itemName=name, count=0, **fields)
            if mode != "quantity":
                self.fill(depthMm=10)
            self.submit()
            card = self.page.locator("[data-tk-card]").nth(i)
            for _ in range(count):
                card.locator("[data-tk=plus]").click()
            expect(card.locator("[data-tk-count]")).to_have_text(str(count))
            self.ready()
        self.check_counts(site)
        if self.code != "QA-02":
            self.shot("takeoff")

    def check_counts(self, site):
        self.compare("施工延長 m", site["length"], self.page.inner_text("[data-tk-total-length]"))
        self.compare("個数", f"{site['pieces']} 個" if site["pieces"] else "対象なし",
                     self.page.inner_text("[data-tk-other-totals]") or "対象なし")
        self.assertEqual(self.page.locator("[data-tk-count]").all_text_contents(),
                         [str(x[2]) for x in site["counters"]])

    def costs(self, site):
        self.nav("calc")
        self.field("ca-common-open").check()
        self.fill(**{"ca-depth": 10, "ca-loss": 0})
        cap = 333 if self.code == "QA-03" else 4000
        self.page.locator(f'[name=ca-cap][value="{cap}"]').check()
        self.click("#ca-common button[type=submit]")
        self.field("ca-common-open").uncheck()
        if site["pieces"]:
            self.page.locator(".ca-line summary").last.click()
            self.click("[data-ca=row-edit]:visible")
            self.field("ca-exclude").uncheck()
            self.field("ca-exclude").check()
            if self.code == "QA-02":
                self.field("ca-ml-unit").fill("500")
                self.click("#ca-row button[type=submit]")
                expect(self.page.locator("#ca-row [data-ca-error]")).to_contain_text("使用量と除外")
                self.shot("conflict")
                self.field("ca-ml-unit").fill("")
            self.click("#ca-row button[type=submit]")
        self.click("[data-ca=price-edit]")
        self.field("ca-price").fill(str(site["price"]))
        self.field("ca-basis").select_option("exclusive")
        self.click("#ca-price-form button[type=submit]")
        if self.code == "QA-02":
            self.compare("南面の幅未設定時の北面材料費", yen(9000),
                         self.page.locator(".ca-pool .tk-head").last.locator("strong").inner_text())
            self.assertIn("南面開口：幅未確定分は含みません", self.page.inner_text("#ca-results"))
            self.shot("missing-width")
            self.nav("takeoff")
            self.page.locator("[data-tk=edit]").nth(1).click()
            self.fill(widthMm=10)
            self.submit()
            self.shot("takeoff")
            self.nav("calc")
        if site["primer"]:
            self.click("[data-ca-feature=primer]")
            self.click("[data-ca=primer-edit]")
            if self.code == "QA-01":
                self.page.locator("[name=ca-pr-mode][value=manual]").check()
                self.field("ca-pr-count").fill("1")
            self.field("ca-pr-price").fill("1700" if self.code == "QA-01" else "2000")
            self.field("ca-basis").select_option("exclusive")
            self.click("#ca-primer-form summary")
            self.field("ca-pr-loss").fill("0")
            self.click("#ca-primer-form button[type=submit]")

    def sales(self, site, incomplete=False):
        self.click("[data-ca=sales-edit]")
        self.field("ca-sales-basis").select_option("exclusive")
        meters = sum(line[2] == "m" for line in site["lines"])
        self.assertEqual(self.page.locator("[data-sales-meter]").count(), meters)
        if meters > 1:
            self.field("ca-sales-batch").fill("650")
            self.click("[data-ca=sales-batch]")
        else:
            self.assertEqual(self.field("ca-sales-batch").count(), 0)
            self.page.locator("[data-sales-meter]").fill("650")
        if site["pieces"]:
            self.page.locator(".ca-sales-line input").last.fill("" if incomplete else "200")
        self.click("#ca-sales-form button[type=submit]")
        if incomplete:
            self.check_money(site, True)
            self.shot("partial")
            self.nav("home")
            self.check_home(site, True)
            self.nav("output")
            self.field("out-tax").select_option("standard10")
            for kind in ("html", "quote"):
                self.compare("個数単価未設定時 " + kind, "停止",
                             "停止" if self.page.is_disabled(f"[data-out={kind}]") else "有効")
            self.shot("blocked")
            self.nav("calc")

    def check_money(self, site, partial=False):
        self.assertIn(site["length"] + " m", self.page.inner_text("#ca-summary"))
        pools = self.page.locator(".ca-pool").filter(has=self.page.locator("[data-ca=price-edit]"))
        self.assertEqual(pools.count(), 1)
        stage = "個数単価未設定時 " if partial else ""
        self.compare(stage + "必要数量", site["packages"], pools.locator(".tk-amount").inner_text())
        self.compare(stage + "材料体積", f"{site['volume']:,} ml", pools.locator(".detail-row strong").inner_text())
        self.compare(stage + "材料費", yen(site["material"]),
                     pools.locator(".tk-head").last.locator("strong").inner_text())
        if site["primer"]:
            primer = self.page.locator("section.panel").filter(has=self.page.locator("[data-ca=primer-edit]"))
            self.compare(stage + "プライマー缶数", "1 缶" if self.code == "QA-01" else "3 缶",
                         primer.locator(".tk-amount").inner_text())
            self.compare(stage + "プライマー", yen(site["primer"]),
                         primer.locator(".detail-row strong").last.inner_text())
        summary = self.page.locator("#ca-sales-summary")
        net, profit = (158600, 131600) if partial else (site["net"], site["profit"])
        amounts = summary.locator(".detail-row strong").all_inner_texts()
        self.compare(stage + "売上（税抜）", yen(net), amounts[0])
        self.compare(stage + "既知原価", yen(site["cost"]), amounts[1])
        self.compare(stage + "差額", yen(profit), summary.locator(".tk-amount").inner_text())
        self.check_scope(summary.inner_text(), partial)

    def check_scope(self, text, partial):
        if self.code == "QA-02":
            self.assertIn("参考値", text)
        if self.code == "QA-03":
            self.assertIn("プライマーは計算対象外", text)
        if self.code != "QA-01":
            self.assertIn("概算利益", text)
        if partial:
            self.assertIn("未設定の施工金額は含みません", text)
            self.assertIn("換気フード", text)

    def check_home(self, site, partial=False):
        self.assertEqual(self.page.inner_text(".project-name"), site["name"])
        self.assertEqual(self.page.inner_text("#length"), site["length"] + " m")
        self.assertEqual(self.page.inner_text("#profit"), yen(131600 if partial else site["profit"]))
        self.check_scope(self.page.inner_text("main"), partial)

    def download(self, selector):
        with self.page.expect_download() as result:
            self.click(selector)
        return result.value.path().read_bytes()

    def quote(self, site, capture):
        self.nav("output")
        self.field("out-tax").select_option("standard10")
        for name in ("out-line-round", "out-tax-round"):
            self.assertEqual(self.field(name).input_value(), "floor")
        preview = self.page.inner_text("#out-preview")
        for k in ("net", "tax", "gross"):
            self.assertIn(yen(site[k]), preview)
        if capture:
            self.shot("quote")
        for kind, suffix in (("html", "html"), ("quote", "csv")):
            if kind == "html":
                self.click("[data-out=html]")
                data = self.download("[data-file=save]")
            else:
                data = self.download(f"[data-out={kind}]")
            text = data.decode("utf-8-sig")
            for private in ("利益", "原価", "仕入", "プライマー", "sourceKeys", "purchasePrice",
                            "calc-common", "poolId", "projectId", "profit", "aggregateKey"):
                self.assertNotIn(private, text)
            self.assertIn(site["name"], text)
            for other in SITES:
                if site != other:
                    self.assertNotIn(other["name"], text)
            if kind == "quote":
                rows = list(csv.reader(io.StringIO(text)))[1:]
                self.assertEqual([(r[1], r[3], r[4], int(r[5]), int(r[6])) for r in rows], site["lines"])
                self.assertTrue(all(r[7:] == ["10%", "税抜"] for r in rows))
            else:
                lines, taxes = self.page.evaluate("""html => {
                  const doc = new DOMParser().parseFromString(html,'text/html');
                  return [...doc.querySelectorAll('tbody')].map(b =>
                    [...b.rows].map(r => [...r.cells].map(c=>c.textContent)));
                }""", text)
                self.assertEqual(len(taxes), 1)
                self.assertEqual(taxes[0][0], "10%")
                for column, (k, label) in enumerate([("net", "税抜"), ("tax", "税"), ("gross", "税込")], 1):
                    self.compare("見積 " + label, f"{site[k]:,}", taxes[0][column])
                self.assertEqual([(r[0], *r[2:]) for r in lines],
                                 [(n, q, u, f"{p:,}", f"{a:,}", "10%") for n,q,u,p,a in site["lines"]])
            if capture:
                (self.folder / f"{self.code}.{suffix}").write_bytes(data)

    def revisit(self, projects):
        self.page.reload()
        self.ready()
        start = len(self.dialogs)
        self.assertEqual(self.state()["projects"], projects)
        for site in reversed(SITES):
            self.code = site["name"][:5]
            self.nav("home")
            self.click("[data-view=projects]")
            self.page.locator(".project-row").filter(has_text=self.code).click()
            self.check_home(site)
            self.nav("takeoff")
            self.check_counts(site)
            self.nav("calc")
            self.check_money(site)
            self.quote(site, False)
        self.nav("home")
        self.assertEqual(self.dialogs[start:], [], "Leaving an exported quote should not prompt")
        self.assertEqual(self.state()["projects"], projects)

    def restore(self, backup, projects):
        # Fresh context, empty store. Serve the isolated QA-only file picker.
        ctx = self.browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True,
                                       has_touch=True, locale="ja-JP")
        self.addCleanup(ctx.close)
        pages = {URL: HTML, URL + "restore.html": restore_page(URL.rstrip("/"), backup)}
        ctx.route("**/*", lambda r: r.fulfill(body=pages[r.request.url],
                  content_type="text/html; charset=utf-8") if r.request.url in pages else r.abort())
        self.page = ctx.new_page()
        self.page.set_default_timeout(5000)
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        # Record unexpected prompts on the restored page as well.
        self.page.on("dialog", self.confirm)
        for again in (False, True):
            self.page.goto(URL + "restore.html")
            self.page.locator("input").set_input_files(self.folder / "backup.json")
            self.page.click("button")
            expect(self.page.locator("[role=status]")).to_contain_text(
                "復元停止" if again else "3現場を復元しました")
            if not again:
                self.page.click("a")
                self.ready()
                self.revisit(projects)
        self.assertEqual(self.state()["projects"], projects)

    def test_three_sites(self):
        self.recording = True
        self.results = [["現場", "検査項目", "期待値", "実測値", "判定"]]
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(os.getenv("QA_DIR", temp.name))
        if os.getenv("QA_DIR"):
            self.folder.mkdir(exist_ok=False)
        for site in SITES:
            self.code = site["name"][:5]
            print("作成", self.code, flush=True)
            self.create(site)
            self.costs(site)
            if self.code == "QA-02":
                self.sales(site, incomplete=True)
            self.sales(site)
            self.check_money(site)
            self.shot("calc")
            self.nav("home")
            self.check_home(site)
            self.shot("home")
            self.quote(site, True)
        self.recording = False
        self.click("#settings")
        backup = self.download("[data-action=backup]")
        projects = json.loads(backup)["workspace"]["projects"]
        self.assertEqual(len(projects), 3)
        for record, site in zip(projects, SITES):
            p = record["current"]
            self.assertEqual(p["project"]["name"], site["name"])
            self.assertEqual(p["calc"]["defaults"]["material"]["lossPercent"], 0)
            groups = {g["id"]: g["name"] for g in p["groups"]}
            for counter, (group, name, count, fields) in zip(p["counters"], site["counters"], strict=True):
                self.assertEqual((groups[counter["groupId"]], counter["itemName"], counter["count"]),
                                 (group, name, count))
                self.assertEqual({k: counter[k] for k in fields}, fields)
            if site["pieces"]:
                self.assertTrue(p["calc"]["overrides"][0]["settings"]["quantityCostExcluded"])
            if site["primer"]:
                self.assertEqual(p["calc"]["defaults"]["primer"]["lossPercent"], 0)
            else:
                self.assertIsNone(p["calc"]["defaults"]["primer"])
            for ext in ("html", "csv"):
                public = (self.folder / (site["name"][:5] + "." + ext)).read_text(encoding="utf-8-sig")
                for internal in [p["project"]["id"], *groups, *[c["id"] for c in p["counters"]]]:
                    self.assertNotIn(internal, public)
        (self.folder / "backup.json").write_bytes(backup)
        self.revisit(projects)
        self.restore(backup, projects)
        with (self.folder / "results.csv").open("w", encoding="utf-8-sig", newline="") as f:
            csv.writer(f, lineterminator="\n").writerows(self.results)


if __name__ == "__main__":
    unittest.main(verbosity=2)
