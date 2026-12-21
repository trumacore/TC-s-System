// Loaded only by phase2_browser.py inside a fresh, offline browser profile.
const C = load('dist/index.js');
const E = load('labs/billing/_source/worklog');
const A = load('labs/billing/_source/adapter');
const I = load('labs/billing/_source/invoice');
const {openLab} = load('integration/browser-restore.cjs');
const lab = await openLab();

function seal(size = 8) {
  const image = document.createElement('canvas');
  image.width = image.height = size;
  image.getContext('2d').fillRect(1,1,2,2);
  return image.toDataURL('image/png');
}

function model() {
  const date = '2026-12-11';
  const entry = {schema:E.INPUT, id:'day', revision:1, clientId:'c', kind:'supportLabor',
    workDate:date, status:'confirmed', quantity:'0.5', unitRateYen:'18000', expenses:[]};
  const scope = {clientId:'c', start:date, end:date};
  const invoice = I.issue({schema:I.schema, number:'TEST-1', draftId:'d', issued:date,
    due:'2027-01-31', to:'架空宛先', basis:'out', rounding:'floor', checked:true,
    issuer:{name:'架空発行元', reg:'T0000000000000', seal:seal()},
    lines:A.rows(E.review([entry],scope)).map(line => ({...line, rate:'10', category:'normal'}))});
  return {clients:[{id:'c', label:'架空宛先'}], ledger:[invoice], entries:[
    {...entry, closed:true, invoiceNo:invoice.number},
    {...entry, id:'free', projectId:'p', workDate:'2026-12-12'},
    {...entry, id:'past', projectId:'old', workDate:'2026-12-13'}
  ]};
}

// Two legacy sources. The migration input is an explicit pair of files.
// Never use production database names or the trial's localStorage key.
async function legacy(seed) {
  const adapter = new C.IndexedDbAdapter('phase2-synthetic-legacy');
  const store = new C.FortressStore(adapter);
  const key = 'phase2-synthetic-source';
  try {
    if (seed) {
      await store.create(C.newProject('架空現場','p'),0);
      await store.create(C.newProject('削除済み','old'),1);
      await store.deleteProject('old',2);
      localStorage.setItem(key,JSON.stringify(model()));
    }
    return {core:await store.exportBackup(),
      billing:JSON.stringify({schema:'tcs.billing.lab.v1', model:JSON.parse(localStorage.getItem(key))})};
  } finally {
    await adapter.close();
  }
}

function edit(view, name) {
  const data = C.decodeBackup(view.files.core).projects[0].current;
  data.project.name = name;
  return lab.saveProject(view.token, data);
}

async function outcome(operation) {
  try { await operation(); return 'saved'; }
  catch (err) { return err instanceof C.ConflictError ? 'conflict' : err.message; }
}

// Arm both tabs before releasing either. The writer never refreshes its token.
function arm(operation) {
  const channel = new BroadcastChannel('phase2-start');
  window.finished = new Promise(resolve => {
    channel.onmessage = () => {
      channel.close();
      resolve(outcome(operation));
    };
  });
}

const {mountBackup} = load("integration/backup-panel.cjs");
window.mountBackup = () => {
  document.documentElement.lang = 'ja';
  document.body.style.cssText = 'margin:0;background:#191d20';
  mountBackup(document.body, lab);
};
Object.assign(window,{lab, legacy, edit, outcome, arm, seal});
