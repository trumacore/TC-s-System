'use strict';
// Synthetic data only. All labels from storage and files are text.
const { ConflictError } = require('../_src/dist/store.js');

const { BackupError } = require('./unified-backup.cjs');

function mountBackup(root, lab, {sampleOnly = false, onRestore} = {}) {
  root.innerHTML = `
    <style>
      #backup-lab{font:16px/1.55 system-ui,sans-serif;color:#f2f5f6;background:#191d20;
        margin:auto;max-width:34rem;padding:20px;overflow-wrap:anywhere;color-scheme:dark}
      #backup-lab *{box-sizing:border-box}
      #backup-lab #cancel,#backup-lab a{margin-top:.6rem}
      #backup-lab td{padding-left:.3rem}
      #backup-lab #origin{font-variant-numeric:tabular-nums}
      #backup-lab #links{line-height:1.7}
      #backup-lab #review{margin-top:1rem}
      #backup-lab #review label{line-height:1.45}
      #backup-lab h1{font-size:1.42rem;margin:.3em 0 .7em}
      #backup-lab h2{font-size:1.07rem;margin:0}
      #backup-lab small,#backup-lab p{color:#b7c1c6;font-size:.88rem}
      #backup-lab section{border-top:1px solid #495156;padding:1.1rem 0}
      #backup-lab p{margin:.5rem 0 .85rem;white-space:pre-line}
      #backup-lab button,#backup-lab a,#backup-lab label[for]{display:block;padding:.7em .9em;cursor:pointer;
        text-align:center;font:inherit;font-weight:600;width:100%;color:inherit;background:#2d353a;
        border:1px solid #58646b;border-radius:8px;text-decoration:none}
      #backup-lab .primary{background:#b7d6cb;color:#152922;border-color:transparent}
      #backup-lab button:disabled{opacity:.45;cursor:default}
      #backup-lab label:not([for],[hidden]){display:flex;gap:.6rem;align-items:center;padding:.75rem 0}
      #backup-lab input[type=checkbox]{width:22px;height:22px;flex-shrink:0;accent-color:#aed0c4}
      #backup-lab .pick{position:relative}
      #backup-lab input[type=file]{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
      #backup-lab .pick:focus-within{outline:2px solid #fff}
      #backup-lab table{width:100%;table-layout:fixed;border-collapse:collapse;font-variant-numeric:tabular-nums}
      #backup-lab th,#backup-lab td{text-align:right;padding:.38rem 0;border-bottom:1px solid #3a4247}
      #backup-lab th:first-child{text-align:left;font-weight:500;width:42%}
      #backup-lab td:last-child,#backup-lab small{color:#b7d6cb}
      #backup-lab .warning{color:#ffd08c}
      #backup-lab [hidden]{display:none}
    </style>
    <main id="backup-lab">
      <small>TC’s System　／　架空データ専用</small>
      <h1>バックアップと復元</h1>
      <section><h2>現場・日報・請求をまとめる</h2>
        <p>保存済みのデータと印影を含む JSON です。暗号化されていません。</p>
        <button id="make" class="primary">バックアップを作成</button>
        <a id="save" class="primary" hidden>ファイルをダウンロード</a>
        <p id="export-note" role="status"></p>
      </section>
      <section><h2>ファイルから復元</h2>
        <p id="instructions">統合ファイルを1点選択します。旧形式の場合は現場と日報の2点を一緒に選択してください。</p>
        <div class="pick"><label for="files">ファイルを選択</label>
          <input type="file" id="files" accept=".json,application/json" multiple></div>
        <p id="status" role="status"></p>
        <div id="previous" hidden>
          <button id="copy">復元直前の控えをファイルにする</button>
          <a id="old-save" hidden>復元直前の控えをダウンロード</a>
        </div>
        <div id="review" hidden>
          <h2>復元前の確認</h2><p id="origin"></p>
          <table><thead><tr><th>項目</th><th>現在</th><th>復元後</th></tr></thead><tbody></tbody></table>
          <p id="links" class="warning"></p>
          <label id="old"><input id="pair" type="checkbox">同じ事業者・時点の旧ファイル2点を選びました</label>
          <label id="overwrite"><input id="replace" type="checkbox">現在のデータを控えに残して全件置き換えます</label>
          <button id="apply" class="primary" disabled>復元する</button>
          <button id="cancel">キャンセル</button>
        </div>
      </section>
    </main>`;
  const get = id => root.querySelector('#' + id);
  const input = get('files'), status = get('status'), save = get('save');
  if (sampleOnly) {
    input.multiple = false;
    get('instructions').textContent =
      'この試用画面で作った見本ファイルを1点選んでください。';
  }
  const stamp = iso => new Date(iso).toLocaleString('ja-JP', {timeZone:'Asia/Tokyo'}) + '（日本時間）';
  let pending, previous, busy = false;

  function releaseLink(link) {
    if (link.hasAttribute('href')) URL.revokeObjectURL(link.href);
    link.removeAttribute('href');
    link.hidden = true;
  }

  function offer(link, file) {
    releaseLink(link);
    link.href = URL.createObjectURL(new Blob([file.json], {type:'application/json'}));
    link.download = file.name;
    link.hidden = false;
  }

  function release() {
    releaseLink(save);
    get('make').hidden = false;
    get('make').textContent = 'バックアップを作成';
    get('export-note').textContent = '';
  }

  function reset(message = '') {
    pending = null;
    get('review').hidden = true;
    get('pair').checked = get('replace').checked = false;
    get('apply').disabled = true;
    input.value = '';
    status.className = '';
    status.textContent = message;
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    const wasDisabled = get('make').disabled;
    input.disabled = get('make').disabled = get('copy').disabled = get('cancel').disabled = true;
    try {
      await action();
    } catch (err) {
      let message = 'ファイルを読み込めません。形式や内容を確認してください。';
      if (err instanceof ConflictError) message = '別の画面で更新されました。ファイルを選び直してください。';
      else if (err.name === 'QuotaExceededError') message = '空き容量が不足しています。復元を中止しました。';
      else if (err instanceof BackupError) message = err.message;
      reset(message);
      status.className = 'warning';
    } finally {
      busy = false;
      input.disabled = get('copy').disabled = get('cancel').disabled = false;
      get('make').disabled = wasDisabled;
    }
  }

  get('make').onclick = () => run(async () => {
    release();
    reset();
    const file = await lab.backup();
    offer(save, file);
    get('make').hidden = true;
    get('export-note').textContent = stamp(file.createdAt) + ' に作成しました。保存先でファイルを確認してください。';
  });
  save.onclick = () => { get('make').hidden = false; get('make').textContent = '最新のデータで作り直す'; };

  get('copy').onclick = () => run(async () => {
    offer(get('old-save'), await lab.backup(previous));
    get('copy').hidden = true;
  });

  function update() {
    get('apply').disabled = !pending || (pending.legacy && !get('pair').checked) ||
      (!!pending.current && !get('replace').checked);
  }

  function review(plan) {
    const {current, incoming, legacy, names, links} = plan;
    get('origin').textContent = legacy ?
      '旧形式のため、組み合わせは自動判定できません。\n現場　' + names.core + '\n日報　' + names.billing :
      (plan.archive ? '復元前の控え　' : '統合ファイル　') + stamp(plan.createdAt) + ' 作成';
    const body = root.querySelector('tbody');
    body.replaceChildren();
    const fields = sampleOnly ? {
      自社:'company', 取引先:'clientNames', 現場名:'names', 日報:'entries', 発行済み:'issued'
    } : {
      自社:'company', 現場:'projects', '現場名（先頭3件）':'names', 削除済み現場:'deleted',
      履歴:'revisions', マスター:'masters', 取引先:'clients', 日報:'entries',
      最初の作業日:'start', 最後の作業日:'end', 発行済み:'issued', 取消済み:'cancelled', 請求下書き:'draft'
    };
    for (const [label,field] of Object.entries(fields)) {
      const row = body.insertRow(), title = document.createElement('th');
      title.scope = 'row';
      title.textContent = label;
      row.append(title);
      for (const side of [current,incoming]) {
        const value = side?.[field];
        row.insertCell().textContent = Array.isArray(value) ? value.join('、') || '—' :
          typeof value === 'boolean' ? (value ? 'あり' : 'なし') : value === '' ? '—' : value ?? '—';
      }
    }
    const missing = links.filter(x => x.reason === 'project_not_found').length;
    const warnings = [];
    if (current) warnings.push('復元元にない変更は引き継がれません。古い控えに戻す場合は請求済みの明細にご注意ください。');
    if (plan.invoices) {
      const {missing, changed} = plan.invoices;
      for (const [label, numbers] of [['復元後に残らない請求原本',missing],['内容が変わる請求原本',changed]]) {
        if (numbers.length) warnings.push(label + ' ' + numbers.length + '件（' +
          numbers.slice(0,3).join('、') + (numbers.length > 3 ? ' ほか' : '') + '）');
      }
    }
    if (links.length) warnings.push('紐付けの確認が必要な日報は' + links.length + '件です（参照先なし' + missing + '件）。');
    get('links').textContent = warnings.join('\n');
    get('old').hidden = !legacy;
    get('overwrite').hidden = !current;
    pending = plan;
    get('review').hidden = false;
    status.textContent = '';
    update();
  }

  input.onclick = () => reset();
  input.onchange = () => run(async () => {
    const selected = Array.from(input.files);
    release();
    reset('ファイルを確認しています…');
    review(await lab.previewFiles(selected));
  });
  get('pair').onchange = get('replace').onchange = update;
  get('cancel').onclick = () => reset('復元をキャンセルしました。');
  get('apply').onclick = () => run(async () => {
    const plan = pending;
    const pairConfirmed = get('pair').checked, replaceConfirmed = get('replace').checked;
    reset('復元しています…');
    const result = await plan.commit({pairConfirmed,replaceConfirmed});
    previous = result.previous;
    releaseLink(get('old-save'));
    get('copy').hidden = false;
    get('previous').hidden = !previous;
    reset(result.previous ? '復元しました。変更前の控えもこのブラウザに残しました。' : '復元しました。');
    onRestore?.();
  });
  return () => {
    release();
    reset();
  };
}

module.exports = {mountBackup};
