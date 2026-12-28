// Development build only. Mount the real editor against a pre-opened, isolated
// Worklog session. Never fall back to the trial's storage on initialization failure.
const session = window.worklogSession;
model = session.read();
records.validate(model);
$("storage-note").textContent="共通保存の試験中です。架空の日報だけを編集できます。";
document.querySelector("nav").hidden=true;
for (const el of document.querySelectorAll('main a, #sample, #sample-intro')) el.hidden=true;
function current(){throw Error("この試験では日報だけを保存できます。")}
function write(){current()}
let busy=false;
async function writeDays(next, days) {
  if(busy)throw Error("保存の完了をお待ちください。");
  busy=true;
  $("workspace").inert=true;
  $("day-records").inert=true;
  try {
    const newClient=next.clients.length>model.clients.length?next.clients.at(-1):undefined;
    const saved=await session.save({days,editId:editing,newClient});
    applySaved(saved);
  }catch(err){
    if(err.name==="ConflictError")throw Error("別の画面で保存内容が変わりました。入力を控えてから読み直してください。");
    throw err;
  }finally{
    $("workspace").inert=$("day-records").inert=false;
    busy=false;
  }
}
