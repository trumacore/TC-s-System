"""Exercise the built mobile rehearsal offline, with only fresh synthetic profiles."""
import json
import subprocess
from pathlib import Path

from playwright.sync_api import expect
from quantity_ui import BrowserCase

URL = 'https://trumacore.github.io/TC-s-System/labs/transfer/'
HTML = (Path(__file__).resolve().parents[1] / 'labs/transfer/index.html').read_bytes()
OLD = '見本建設株式会社 御中'
NEW = '見本工業株式会社 御中'


def isolated(browser, errors, width=390):
    ctx = browser.new_context(viewport={'width': width, 'height': 844}, is_mobile=True,
                              has_touch=True, locale='ja-JP', service_workers='block')
    ctx.route('**/*', lambda r: r.fulfill(body=HTML, content_type='text/html; charset=utf-8')
              if r.request.url in (URL, URL + 'index.html', URL + 'wrong/') else r.abort())
    ctx.on('page', lambda p: p.on('pageerror', lambda e: errors.append(str(e))))
    ctx.add_init_script("""{
      const open = IDBFactory.prototype.open;
      window.opened = [];
      IDBFactory.prototype.open = function(name,...args) {
        window.opened.push(name);
        if (name !== 'tcs-transfer-sample-v1') throw Error('unexpected database');
        return open.call(this,name,...args);
      };
      for (const name of ['getItem','setItem','removeItem','clear'])
        Storage.prototype[name] = function(){ throw Error('unexpected storage'); };
    }""")
    ctx.set_default_timeout(8500)
    return ctx


def check(p, name, *, legacy=False):
    expect(p.locator('#quote-to')).to_have_text(name)
    expect(p.locator('#draft-to')).to_have_text(name)
    expect(p.locator('#issued-to')).to_have_text(OLD)
    expect(p.locator('#issued-by')).to_have_text('発行者　見本シール')
    expect(p.locator('#quote')).to_have_text('57,200円')
    expect(p.locator('#planned')).to_have_text('9,900円')
    expect(p.locator('#original')).to_have_text('19,800円')
    expect(p.locator('#work')).to_have_text('2026-12-15　0.5人工 × 18,000円')
    if legacy:
        expect(p.locator('#period')).to_have_text('旧見本の指定期間　2026-12-01 〜 2026-12-31')
        expect(p.locator('#next-period')).to_be_hidden()
    else:
        expect(p.locator('#period')).to_have_text('20日締め　2026-11-21 〜 2026-12-20')
        expect(p.locator('#next-period')).to_be_visible()


def save(p, link='#save'):
    if link == '#save':
        p.click('#show-files')
        p.click('#make')
    with p.expect_download() as download:
        p.click(link)
    return download.value.path().read_bytes()


def upload(p, data):
    p.click('#show-files')
    p.set_input_files('#files', dict(name='見本.json', mimeType='application/json', buffer=data))


class DeviceSample(BrowserCase):
    def setUp(self):
        self.errors = []
        self.ctx = self.context()
        self.p = self.tab(self.ctx)

    def context(self, width=390):
        ctx = isolated(self.browser, self.errors, width)
        self.addCleanup(ctx.close)
        return ctx

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def tab(self, ctx):
        p = ctx.new_page()
        p.goto(URL)
        expect(p.locator('#notice')).to_be_empty()
        self.assertEqual(p.evaluate('opened'), ['tcs-transfer-sample-v1'])
        return p

    def begin(self):
        self.p.click('#begin')
        check(self.p, OLD)
        return self.p

    def test_rename_reload_keeps_original_and_billed_day(self):
        p = self.begin()
        old = json.loads(save(p))
        p.click('#show-data')
        p.click('#rename')
        check(p, NEW)
        p.reload()
        check(p, NEW)
        new = json.loads(save(p))
        self.assertEqual(new['core'], old['core'])
        self.assertEqual(new['epoch'], old['epoch'])
        self.assertEqual(new['billingVersion'], old['billingVersion']+1)
        for key in ['entries', 'ledger']:
            self.assertEqual(json.loads(new['billing'])['model'][key], json.loads(old['billing'])['model'][key])

    def test_legacy_transfer_preserves_issued_v1_and_rejects_other_valid_data(self):
        # Both files pass the backup validator. Only the exact old example is allowed.
        files = json.loads(subprocess.check_output(['node','-e',"""
            const S=require('./labs/transfer/_source/sample.cjs');
            const {encodeSnapshot}=require('./integration/unified-backup.cjs');
            (async()=>{
              const [now]=await S.samples();
              const [files]=S.previousSamples(now.core);
              const token={epoch:crypto.randomUUID(),core:JSON.parse(files.core).workspace.generation,billing:1};
              const old=await encodeSnapshot({files,token});
              const extra=JSON.parse(files.billing);
              extra.model.clients[0].formal='対象外の見本';
              const other=await encodeSnapshot({files:{...files,billing:JSON.stringify(extra)},token});
              console.log(JSON.stringify([old.json,other.json]));
            })();
        """], cwd=Path(__file__).resolve().parents[1]))
        p = self.p
        upload(p,files[1].encode())
        expect(p.locator('#status.warning')).to_contain_text('見本ファイル')
        expect(p.locator('#review')).to_be_hidden()
        upload(p,files[0].encode())
        p.click('#apply')
        expect(p.locator('#status')).to_have_text('復元しました。')
        p.reload()
        check(p,OLD,legacy=True)
        p.click('#rename')
        check(p,NEW,legacy=True)
        def model(raw):
            return json.loads(json.loads(raw)['billing'])['model']
        before, after = model(files[0]), model(save(p))
        self.assertEqual(before['ledger'],after['ledger'])
        self.assertEqual(after['ledger'][0]['schema'],'fortress.issued.v1')
        self.assertEqual(before['entries'],after['entries'])
        self.assertNotIn('cutoff',after['clients'][0])

    def test_file_to_clean_tablet_and_narrow_layout(self):
        p = self.begin()
        p.click('#rename')
        original = save(p)
        q = self.tab(self.context(820))
        upload(q, original)
        expect(q.locator('#replace')).to_be_hidden()
        q.click('#apply')
        expect(q.locator('#status')).to_have_text('復元しました。')
        q.click('#show-data')
        check(q, NEW)
        q.set_viewport_size(dict(width=320, height=680))
        self.assertTrue(q.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        again = json.loads(save(q))
        self.assertNotEqual(again['epoch'], json.loads(original)['epoch'])
        for key in ['core','billing']:
            self.assertEqual(again[key], json.loads(original)[key])
        upload(q,original)
        expect(q.locator('#review')).to_be_visible()
        self.assertTrue(q.evaluate('document.documentElement.scrollWidth <= innerWidth'))

    def test_before_after_names_cancel_and_archive(self):
        p = self.begin()
        data = save(p)
        p.click('#show-data')
        p.click('#rename')
        upload(p,data)
        expect(p.locator('tbody tr').nth(1).locator('td')).to_have_text(['見本工業株式会社','見本建設株式会社'])
        expect(p.locator('#apply')).to_be_disabled()
        p.click('#cancel')
        p.click('#show-data')
        check(p, NEW)
        upload(p,data)
        p.check('#replace')
        p.click('#apply')
        p.click('#copy')
        old = json.loads(save(p,'#old-save'))
        self.assertEqual(old['source'],'archive')
        self.assertEqual(json.loads(old['billing'])['model']['clients'][0]['formal'],'見本工業株式会社')
        p.click('#show-data')
        check(p, OLD)

    def test_reject_other_and_corrupt_files_and_oversize(self):
        p = self.begin()
        data = json.loads(save(p))
        for item in [dict(data,core='{}'),dict(data,sha256='0'*64),dict(data,billing='{}')]:
            upload(p,json.dumps(item).encode())
            expect(p.locator('#status.warning')).to_be_visible()
            expect(p.locator('#review')).to_be_hidden()
        upload(p,b' ' * 65537)
        expect(p.locator('#status.warning')).to_be_visible()
        p.reload()
        check(p, OLD)

    def test_stale_tab_rejects_both_rename_and_restore(self):
        p = self.begin()
        data = save(p)
        q = self.tab(self.ctx)
        upload(p,data)
        p.check('#replace')
        q.click('#rename')
        check(q, NEW)
        p.click('#apply')
        expect(p.locator('#status')).to_contain_text('別の画面')
        p.click('#show-data')
        check(p, NEW)
        q.click('#rename')
        check(q, OLD)
        p.click('#rename')
        expect(p.locator('#notice')).to_contain_text('別の画面')
        check(p, OLD)

    def test_outside_demo_path_no_database(self):
        self.p.goto(URL + 'wrong/')
        expect(self.p.locator('#notice')).to_contain_text('開けません')
        self.assertEqual(self.p.evaluate('opened'), [])


def cross_browser():
    """Optional two-engine rehearsal using one actual download each way."""
    from os import getenv
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browsers = {name: getattr(pw, name).launch(executable_path=getenv(name.upper() + '_PATH'))
                    for name in ['chromium', 'webkit']}
        for src, dst in [('chromium', 'webkit'), ('webkit', 'chromium')]:
            errors = []
            a, b = isolated(browsers[src], errors), isolated(browsers[dst], errors, 820)
            source, target = a.new_page(), b.new_page()
            source.goto(URL)
            source.click('#begin')
            source.click('#rename')
            check(source, NEW)
            data = save(source)
            target.goto(URL)
            upload(target, data)
            target.click('#apply')
            expect(target.locator('#status')).to_have_text('復元しました。')
            target.reload()
            check(target, NEW)
            result = json.loads(save(target))
            original = json.loads(data)
            if any(original[k] != result[k] for k in ['core', 'billing']) or original['epoch'] == result['epoch']:
                raise AssertionError('Unexpected change after transfer')
            a.close()
            b.close()
            if errors:
                raise AssertionError(errors)
            print(f'PASS {src} → {dst}: quote, candidate, issued invoice, restored files')
        for browser in browsers.values():
            browser.close()


if __name__ == '__main__':
    cross_browser()
