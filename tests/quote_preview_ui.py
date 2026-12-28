"""Exercise the two-step quote flow, mobile layout and printed document."""
from playwright.sync_api import expect

from quantity_ui import BrowserCase, URL
from quote_ui import fixture


class QuotePreview(BrowserCase):
    def prepare(self, *, sharing=False, mixed=False, edit=False):
        self.seed = fixture(taxes=("standard10", "reduced8")) if mixed else fixture()
        self.state(self.seed)
        self.page.reload()
        self.ready()
        self.click("#nav [data-view=output]")
        self.accept = False
        if edit:
            self.click("#out-form details:not([data-out-lines]) summary")
            self.field("out-recipient").fill("宛先テスト")
        self.page.evaluate("""sharing => {
            window.handoffs = [];
            document.addEventListener('click', e => {
                if (e.target.matches('a[download]')) handoffs.push('download');
            }, true);
            Object.defineProperty(navigator, 'canShare', {value: () => sharing});
            Object.defineProperty(navigator, 'share', {value: async ({files}) => {
                handoffs.push('share');
                if (window.cancelShare) throw new DOMException('Cancelled','AbortError');
                window.sharedText = await files[0].text();
            }});
        }""", sharing)
        self.page.tap("[data-out=html]")
        expect(self.page.locator("#out-file")).to_be_visible()
        self.assertEqual(self.page.url, URL)
        self.assertEqual(len(self.page.context.pages), 1)
        self.assertEqual(self.page.evaluate("handoffs"), [])
        self.assertTrue(self.page.is_hidden("[data-file=confirm]"))
        self.assertEqual(self.page.is_visible("[data-file=share]"), sharing)
        self.assertEqual(self.page.is_visible("[data-file=save]"), not sharing)

    def preview(self):
        self.page.tap("[data-file=show]")
        self.frame = self.page.frame_locator("#out-document iframe")
        expect(self.frame.locator(".sum")).to_be_visible()
        self.assertEqual(self.page.evaluate("handoffs"), [])
        return self.page.locator("#out-document iframe").get_attribute("srcdoc")

    def at_bottom(self):
        self.page.wait_for_function("""() => {
            const nav = document.querySelector('#nav');
            return Math.abs(nav.getBoundingClientRect().bottom - innerHeight) < 1 &&
                nav.contains(document.elementFromPoint(innerWidth/2, innerHeight-30));
        }""")

    def check_grid(self, view):
        # Include the outer edges, header and empty cells in both tables.
        for selector in [".items", ".taxes"]:
            table = view.locator(selector)
            self.assertTrue(table.evaluate("""table => {
                const head = [...table.rows[0].cells].map(c => c.getBoundingClientRect());
                return getComputedStyle(table).borderCollapse === 'collapse' &&
                    [...table.rows].every(row => row.cells.length === head.length &&
                        [...row.cells].every((cell, i) => {
                            const box = cell.getBoundingClientRect(), css = getComputedStyle(cell);
                            return Math.abs(box.left - head[i].left) < 1 &&
                                Math.abs(box.right - head[i].right) < 1 &&
                                css.borderLeftStyle === 'solid' && css.borderRightStyle === 'solid' &&
                                css.borderLeftWidth === '1px' && css.borderRightWidth === '1px';
                        }));
            }"""), selector)

    def test_share_from_full_screen_preserves_exact_content(self):
        self.prepare(sharing=True, edit=True)
        document = self.preview()
        self.assertIn("宛先テスト", document)
        self.page.tap(".out-view-bar button:last-child")
        expect(self.page.locator("[data-file=confirm]")).to_be_visible()
        self.assertEqual(self.page.evaluate("window.sharedText"), document)
        self.assertEqual(self.page.evaluate("handoffs"), ["share"])
        self.assertNotIn("保存を確認済み", self.page.inner_text("#out-file"))
        self.at_bottom()
        self.click("#nav [data-view=home]")
        self.assertEqual(self.dialogs, [])
        self.assertEqual(self.state(), self.seed)

    def test_cancelled_share_does_not_mark_saved_or_lose_edits(self):
        self.prepare(sharing=True, edit=True)
        self.page.evaluate("window.cancelShare = true")
        self.click("[data-file=share]")
        self.assertEqual(self.page.evaluate("handoffs"), ["share"])
        self.assertTrue(self.page.is_hidden("[data-file=confirm]"))
        self.assertTrue(self.page.is_hidden("[data-file=save]"))
        self.at_bottom()
        self.click("#nav [data-view=home]")
        self.assertEqual(len(self.dialogs), 1)
        self.assertEqual(self.field("out-recipient").input_value(), "宛先テスト")

    def test_download_from_preview_is_explicit(self):
        self.prepare()
        document = self.preview()
        with self.page.expect_download() as result:
            self.page.tap(".out-view-bar button:last-child")
        self.assertEqual(result.value.path().read_text("utf-8"), document)
        self.assertEqual(self.page.evaluate("handoffs"), ["download"])
        expect(self.page.locator("#out-document")).to_be_hidden()
        self.at_bottom()

    def test_changed_project_blocks_handoff_from_open_preview(self):
        self.prepare(sharing=True)
        self.preview()
        self.seed["generation"] += 1
        self.seed["projects"][0]["current"]["counters"][0]["count"] = 7
        self.state(self.seed)
        self.click(".out-view-bar button:last-child")
        expect(self.page.locator("#out-check")).to_be_in_viewport()
        self.assertTrue(self.page.is_hidden("#out-file"))
        self.assertEqual(self.page.evaluate("handoffs"), [])

    def test_tabs_stay_below_content_after_scroll_resize_and_close(self):
        self.prepare(edit=True)
        for height in [852, 677]:
            self.page.set_viewport_size({"width": 393, "height": height})
            self.page.locator("#out-file").evaluate("el => el.scrollIntoView({block:'center'})")
            y = self.page.evaluate("scrollY")
            self.preview()
            self.frame.locator("footer").evaluate("el => el.scrollIntoView()")
            self.page.tap(".out-view-bar button:first-child")
            self.page.wait_for_function("y => Math.abs(scrollY-y)<2 && !document.querySelector('dialog iframe')", arg=y)
            self.assertEqual(self.page.evaluate("document.activeElement.dataset.file"), "show")
            for target in [0, y, 100000]:
                self.page.evaluate("y => scrollTo(0, y)", target)
                self.at_bottom()
            self.assertTrue(self.page.evaluate("""() => document.querySelector('footer').getBoundingClientRect().bottom
                <= document.querySelector('#nav').getBoundingClientRect().top"""))
        self.assertEqual(self.page.evaluate("handoffs"), [])
        self.click("#nav [data-view=takeoff]")
        self.assertEqual(len(self.dialogs), 1)
        self.accept = True
        self.click("#nav [data-view=takeoff]")
        self.assertFalse(self.page.evaluate("document.body.classList.contains('output-view')"))

    def test_all_detail_and_tax_cells_fit_phone_and_tablet(self):
        self.prepare(mixed=True)
        self.preview()
        totals = self.frame.locator(".taxes tbody tr")
        self.assertEqual(totals.count(), 2)
        self.assertIn("58,280", self.frame.locator(".sum").inner_text())
        for width, height in [(320, 568), (375, 812), (393, 852), (852, 393), (820, 1180)]:
            with self.subTest(width=width):
                self.page.set_viewport_size({"width": width, "height": height})
                self.page.wait_for_function("""() => {
                    const box = document.querySelector('dialog[open]').getBoundingClientRect();
                    return box.top === 0 && box.left === 0 && box.width === innerWidth &&
                           Math.abs(box.height-innerHeight) < 1;
                }""")
                report = self.frame.locator("body").evaluate("""() => [
                    innerWidth, document.documentElement.scrollWidth,
                    [...document.querySelectorAll("td")].filter(td => {
                        if (!td.textContent) return false;
                        const r = td.getBoundingClientRect();
                        return r.width <= 0 || r.left < -1 || r.right > innerWidth+1 ||
                            td.scrollWidth > td.clientWidth+1;
                    }).map(td => td.dataset.label)
                ]""")
                self.assertEqual(report, [width, width, []])
                if width >= 681:
                    self.check_grid(self.frame)
                self.frame.locator(".sum").evaluate("el => el.scrollIntoView()")
                expect(self.frame.locator(".sum")).to_be_in_viewport()

    def test_print_keeps_full_tables_at_a4_printable_width(self):
        self.prepare(mixed=True)
        document = self.preview()
        paper = self.browser.new_page(viewport={"width": 673, "height": 1001})
        self.addCleanup(paper.close)
        paper.route("**/*", lambda route: route.abort())
        paper.emulate_media(media="print")
        paper.set_content(document)
        # Only the last of five rows needs more space. Its position in the
        # table must not affect the single set of boundaries used by all rows.
        body = paper.locator(".items tbody")
        body.evaluate("""body => {
            while (body.rows.length < 5) body.append(body.rows[0].cloneNode(true));
        }""")

        def widths():
            self.check_grid(paper)
            return paper.locator(".items th").evaluate_all("cells => cells.map(c => c.offsetWidth)")

        short = widths()
        body.evaluate("b => b.rows[4].cells[0].textContent = '南面バルコニー手すり取り合い'")
        longer = widths()
        self.assertGreater(longer[0], short[0])
        body.evaluate("b => b.prepend(b.rows[4])")
        self.assertEqual(widths(), longer)
        body.evaluate("b => b.rows[3].cells[1].textContent = '変成シリコーン 15×10mm'")
        self.assertGreater(widths()[1], longer[1])
        old_amount_width = widths()[5]
        body.evaluate("b => b.rows[4].cells[5].textContent = '123,456,789'")
        self.assertGreater(widths()[5], old_amount_width)
        # Very long names may wrap, but common dimensions and yen amounts stay intact.
        body.evaluate("""b => {
            b.rows[0].cells[0].textContent = '長い施工項目名'.repeat(30);
            b.rows[3].cells[1].textContent = '15×10mm';
        }""")
        self.check_grid(paper)
        self.assertTrue(body.evaluate("""b => {
            const lines = document.createRange();
            lines.selectNodeContents(b.rows[3].cells[1]);
            return lines.getClientRects().length === 1;
        }"""))
        self.assertTrue(paper.evaluate("""() => [...document.querySelectorAll('th,td.n')].every(el => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getClientRects().length === 1;
        })"""))
        for name, columns in [("items", 7), ("taxes", 4)]:
            table = paper.locator("." + name)
            expect(table).to_have_css("display", "table")
            expect(table.locator("thead")).to_have_css("display", "table-header-group")
            self.assertEqual(table.locator("th").count(), columns)
        self.assertTrue(paper.evaluate("""() => [...document.querySelectorAll('th,td,.sum')].every(el => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth+1;
        })"""))
        self.assertIn("58,280", paper.locator(".sum").inner_text())
        if self.browser_name == "chromium":
            paper.set_content(document)
            self.assertTrue(paper.pdf(prefer_css_page_size=True).startswith(b"%PDF"))
