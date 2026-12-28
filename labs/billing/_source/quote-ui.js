// Invoice previews never write to the ledger, the active draft or the project's storage.
const demoQuote = null /* @example */;
const quoteAdapter = globalThis.TcsQuote;
let readingCSV = 0;
const quoteNote = text => {
  $("quote-note").hidden = !text;
  $("quote-note").textContent = text;
};
function hideProof() {
  $("quote-result").hidden = true;
  $("proof").replaceChildren();
  $("match").textContent = "";
  quoteNote("");
  document.body.classList.remove("print-quote");
}
function showProof(result, recipient, sample) {
  const label = sample ? "架空見積" : "読み込んだ見積";
  const proof = { ...result, issued:sample ? "2026-12-21" : today, number:"未採番",
    due:sample ? "2027-01-31" : "未設定", to:recipient, toAddress:"",
    issuer:sample ? {name:"試験シーリング",bank:"試験用・振込不要"} : (model.company || {}) };
  renderSheet($("proof"),proof,true);
  $("match").textContent = label+"と一致　税込 ¥"+yfmt(proof.total);
  $("quote-result").hidden = false;
  $("proof-title").focus({preventScroll:true});
  $("quote-result").scrollIntoView({block:"start"});
}
$("quote-form").addEventListener("input", e => {
  if(e.target !== $("quote-file")) {
    if(e.target === $("quote-text")){ ++readingCSV; $("quote-file").value=""; $("check-quote").disabled=false; }
    hideProof();
  }
});
$("quote-file").onchange = async e => {
  const file = e.target.files[0];
  if(!file) return;
  const id = ++readingCSV;
  $("check-quote").disabled = true;
  $("quote-text").value = "";
  e.target.value = "";
  hideProof();
  try {
    if(file.size > quoteAdapter.maxBytes) throw Error("512 KB 以下のCSVを選択してください。");
    const bytes = await file.arrayBuffer();
    if(id !== readingCSV) return;
    $("quote-text").value = new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    quoteNote("CSVを読み込みました。取引日と元の見積を確認してください。");
  } catch(err) {
    if(id === readingCSV) quoteNote(err instanceof TypeError ? "TCSのUTF-8のCSVを指定してください。" : err.message);
  } finally {
    if(id === readingCSV) $("check-quote").disabled = false;
  }
};
$("demo-quote").onclick = () => {
  hideProof();
  try { showProof(quoteAdapter.fromQuote(demoQuote,"2026-12-20"),"架空建設 御中",true); }
  catch(err) { quoteNote(err.message); }
};
$("check-quote").onclick = () => {
  hideProof();
  try {
    const to = $("quote-to").value.trim();
    const gross = $("quote-total").value.trim().replace(/^([0-9]{1,3}(?:,[0-9]{3})+)$/, v=>v.replaceAll(",",""));
    const result = quoteAdapter.fromCSV($("quote-text").value,{
      date:$("quote-day").value, gross, rounding:$("quote-tax").value, lineRounding:$("quote-line").value
    });
    if(!to) throw Error("下書きの宛先を入力してください。");
    showProof(result,to,false);
  } catch(err) { quoteNote(err.message); }
};
$("proof-back").onclick = $("proof-return").onclick = () => {
  hideProof(); $("quote").scrollIntoView({block:"start"});
};
$("proof-print").onclick = run(async () => {
  const proof = $("proof");
  const before = proof.firstChild;
  if(!before) return;
  await Promise.all([...proof.querySelectorAll("img")].map(el=>el.decode()));
  if(before !== proof.firstChild || $("quote-result").classList.contains("away")) return;
  document.body.classList.add("print-quote");
  window.print();
});
window.addEventListener("afterprint",()=>document.body.classList.remove("print-quote"));
$("start-blank").onclick = () => $("blank").click();
