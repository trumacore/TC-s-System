'use strict';
const {openTransfer} = require('../../../integration/browser-restore.cjs');
const {mountBackup} = require('../../../integration/backup-panel.cjs');
const {BackupError} = require('../../../integration/unified-backup.cjs');
const {readBilling} = require('../../../integration/restore-lab.cjs');
const {directory} = require('../../../integration/party-master.cjs');
const {ConflictError} = require('../../../_src/dist/store.js');
const Estimate = require('../../../_src/dist/estimate.js');
const I = require('../../billing/_source/invoice');
const {samples,previousSamples,clientId,month,previousPeriod,projectId,options} = require('./sample.cjs');

const get = id => document.getElementById(id);
const say = msg => { get('notice').textContent = msg; };
const yen = n => Number(n).toLocaleString('ja-JP') + '円';

async function start() {
  const states = await samples();
  const previous = previousSamples(states[0].core);
  const lab = await openTransfer();
  let view, choice;
  function identify(files) {
    for (const pair of [states,previous]) {
      const index = pair.findIndex(s => s.core === files.core && s.billing === files.billing);
      if (index >= 0) return {pair,index};
    }
    throw new BackupError('この画面で作った見本ファイルだけを選んでください。');
  }
  const panel = {
    async backup(archiveId) {
      const out = await lab.backup(archiveId);
      identify(JSON.parse(out.json));
      return out;
    },
    async previewFiles(selected) {
      if (selected.length !== 1 || selected[0].size > 65536)
        throw new BackupError('見本ファイルを1点選んでください。');
      // Check the closed set before decoding images or preparing any writes.
      // Reuse the same bytes, even if a file is replaced in the file picker.
      const data = await selected[0].arrayBuffer();
      identify(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data)));
      return lab.previewFiles([new Blob([data])]);
    }
  };
  const clearDownload = mountBackup(get('transfer'), panel, {
    sampleOnly:true,
    onRestore:() => update()
  });
  function show(files) {
    get('parties').hidden = files;
    get('transfer').hidden = !files;
    get('show-data').setAttribute('aria-pressed',String(!files));
    get('show-files').setAttribute('aria-pressed',String(files));
  }
  function display(current) {
    const {pair,index} = identify(current.files);
    const master = directory(current);
    const ref = master.select(clientId);
    const estimate = Estimate.calculate(master.estimateDraft(ref,projectId,0,options));
    const legacy = pair === previous;
    const {scope,draft} = legacy
      ? {scope:previousPeriod,draft:master.worklogDraft(ref,previousPeriod)}
      : master.monthlyDraft(ref,month);
    const total = I.calculate({schema:I.schema,basis:'out',rounding:'floor',
      lines:draft.lines.map(line => ({...line,rate:'10',category:'normal'}))});
    const original = readBilling(current.files.billing).ledger[0];
    get('client').textContent = draft.to;
    get('company').textContent = '発行者　'+draft.issuer.name;
    get('rename').textContent = index ? '見本の社名を元に戻す' : '見本の社名を変更';
    get('quote-to').textContent = estimate.header.recipient;
    get('quote').textContent = yen(estimate.summary.gross);
    get('period').textContent = (legacy ? '旧見本の指定期間　' : '20日締め　') + scope.start + ' 〜 ' + scope.end;
    get('work').textContent = draft.lines.map(l => l.date + '　' + l.qty + l.unit + ' × ' + yen(l.price)).join('、');
    get('next-period').hidden = legacy;
    get('draft-to').textContent = draft.to;
    get('planned').textContent = yen(total.total);
    get('issued-to').textContent = original.to;
    get('issued-by').textContent = '発行者　'+original.issuer.name;
    get('original').textContent = yen(original.total);
    choice = {ref, pair, index};
  }
  async function update(action) {
    get('parties').inert = get('transfer').inert = true;
    get('show-data').disabled = get('show-files').disabled = true;
    try {
      let message = '';
      if (action) {
        clearDownload();
        try { await action(); }
        catch (error) {
          message = error instanceof ConflictError ? '別の画面で更新されたため、最新の見本を読み直しました。' :
            '見本の変更を保存できませんでした。空き容量とブラウザの設定を確認してください。';
        }
      }
      view = await lab.read();
      if (view) display(view);
      get('begin').disabled = !!view;
      get('empty').hidden = !!view;
      get('example').hidden = !view;
      get('make').disabled = !view;
      say(message);
    } catch {
      get('empty').hidden = get('example').hidden = true;
      get('make').disabled = true;
      say('見本を読み込めません。もう一度画面を開いて確認してください。');
    } finally {
      get('parties').inert = get('transfer').inert = false;
      get('show-data').disabled = get('show-files').disabled = false;
    }
  }
  get('show-files').onclick = () => show(true);
  get('show-data').onclick = () => {
    if (!get('files').disabled) { show(false); update(); }
  };
  get('begin').onclick = () => update(async () => (await lab.prepare(states[0],null)).commit());
  get('rename').onclick = () => update(() => {
    const target = readBilling(choice.pair[1-choice.index].billing);
    return lab.rename(view.token,choice.ref.companyId,choice.ref.clientId,
      target.company.name,target.clients[0].formal);
  });
  await update();
}
start().catch(() => say('この環境では試用画面を開けません。Safariで試用版のURLを開いてください。'));
