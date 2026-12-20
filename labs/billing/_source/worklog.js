/* Fortress Worklog Engine v0.4; dependency-free, no I/O. */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FortressWorklog = api;
})(globalThis, function () {
  "use strict";
  const INPUT = "fortress.worklog.entry.v1";
  const DRAFT = "fortress.billing.draft.v1";
  const MAX_YEN = 999999999999n;
  const idPattern = /^[A-Za-z0-9_-]{1,100}$/;
  const expenseKinds = new Set(["ETC", "交通費", "その他"]);
  const nonblank = (v, max) => typeof v === "string" && v.trim() !== "" && v.length <= max;
  const idOk = (v) => typeof v === "string" && idPattern.test(v);
  const obj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  function isDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const y = Number(value.slice(0,4)), m = Number(value.slice(5,7)), d = Number(value.slice(8));
    const days = [31, y%400 === 0 || (y%4 === 0 && y%100 !== 0) ? 29 : 28,31,30,31,30,31,31,30,31,30,31];
    return y >= 1900 && m >= 1 && m <= 12 && d >= 1 && d <= days[m-1];
  }
  function yen(v) {
    if (typeof v !== "string" || !/^(?:0|[1-9]\d{0,11})$/.test(v)) return null;
    return BigInt(v);
  }
  function milli(v) {
    if (typeof v !== "string" || !/^(?:0|[1-9]\d{0,5})(?:\.\d{1,3})?$/.test(v)) return null;
    const [w, f = ""] = v.split(".");
    return BigInt(w) * 1000n + BigInt(f.padEnd(3,"0"));
  }
  function makeIssue(code, field, message) { return {code, field, message}; }
  function travelCost(t, date) {
    const fail = (code, message) => ({issue:makeIssue(code,"travel",message)});
    if(t?.mode==="daily"){
      if(!isDate(date)||!t.rule?.trim()||t.verified!==true)
        return fail("rule","その日の取引先ルールを記入し、実績を確認してください。");
      const parts=[];
      if(t.fuel==="yes"){
        const km=milli(t.km),eff=milli(t.kmPerL),price=milli(t.yenPerL);
        if(!km||!eff||price===null||!nonblank(t.origin,120)||!["片道","往復","その他"].includes(t.route))
          return fail("fuel","出発地点、距離区分、請求距離、燃費、単価を確認してください。");
        const a=km*price,b=eff*1000n;
        if(a%b&&!["floor","ceil","nearest"].includes(t.fuelRound))return fail("fractional_yen","日別の燃料費の丸めを選択してください。");
        const amount=(a+(t.fuelRound==="ceil"?b-1n:t.fuelRound==="nearest"?b/2n:0n))/b;
        parts.push({key:"fuel",label:"ガソリン代",amount:String(amount)});
      }
      if(!["none","one","both","total"].includes(t.toll)||!["yes","no"].includes(t.fuel))return fail("mode","交通費区分を確認してください。");
      if(t.toll!=="none"){
        if(yen(t.tollYen)===null||(t.toll==="both"&&yen(t.returnYen)===null))return fail("toll","ETCの対象額を整数円で入力してください。");
        if(t.toll!=="both"&&t.returnYen)return fail("toll","復路金額の重複を確認してください。");
        parts.push({key:"toll",label:"ETC（"+({one:"片道",both:"往路",total:"往復合計"})[t.toll]+"）",amount:t.tollYen});
        if(t.toll==="both")parts.push({key:"return",label:"ETC（復路）",amount:t.returnYen});
      }
      const total=parts.reduce((a,x)=>a+BigInt(x.amount),0n);
      if(!parts.length||total>MAX_YEN)return fail("limit","交通費の対象と上限を確認してください。");
      return {parts,total:String(total)};
    }
    if (!obj(t) || !["weekday","overtime"].includes(t.mode) || !isDate(date) ||
        [0,6].includes(new Date(date+"T00:00:00Z").getUTCDay()))
      return fail("travel_mode","平日の区分と作業日を確認してください。土日・祝休日の条件は未確定です。");
    const km=milli(t.km), efficiency=milli(t.kmPerL), price=milli(t.yenPerL);
    if (km===null || !efficiency || price===null)
      return fail("travel_input","距離・燃費・単価を入力してください（整数6桁、小数3桁まで、燃費は0より大きい値）。");
    const overtime=t.mode==="overtime";
    const out=yen(t.tollYen), back=overtime ? yen(t.returnYen) : 0n;
    if (out===null || back===null)
      return fail("travel_toll","対象のETC実額を整数円で入力してください。利用なしは0です。");
    if (!overtime && t.returnYen!=null && t.returnYen!=="")
      return fail("travel_return","通常の平日は片道分だけ入力してください。");
    // Both distance and efficiency use thousandths. Only price retains its scale.
    const numerator=km*price, denominator=efficiency*1000n;
    if (numerator%denominator)
      return fail("fractional_yen","ガソリン代に1円未満の端数があります。丸め方法が未確定のため要確認です。");
    const fuel=numerator/denominator, total=fuel+out+back;
    if (total>MAX_YEN) return fail("line_limit","遠方交通費が上限を超えています。");
    const parts=[
      {key:"fuel",label:"ガソリン代",amount:String(fuel)},
      {key:"toll",label:overtime?"ETC（往路）":"ETC（片道）",amount:String(out)}
    ];
    if (overtime) parts.push({key:"return",label:"ETC（復路）",amount:String(back)});
    return {parts,total:String(total)};
  }
  function entryIssues(e) {
    const out = [], add = (c,f,m) => out.push(makeIssue(c,f,m));
    if (!obj(e)) return [makeIssue("invalid_entry",null,"日報の形式が不正です。")];
    if (e.schema !== INPUT) add("invalid_schema","schema","対応していない日報形式です。");
    if (!idOk(e.id)) add("invalid_id","id","日報IDが不正です。");
    if (!Number.isSafeInteger(e.revision) || e.revision < 1) add("invalid_revision","revision","日報の版が不正です。");
    if (!isDate(e.workDate)) add("invalid_date","workDate","実在する作業日を入力してください。");
    if (!idOk(e.clientId)) add("invalid_client","clientId","取引先を選んでください。");
    if (e.siteLabel!=null && (typeof e.siteLabel!=="string" || e.siteLabel.length>120)) add("missing_site","siteLabel","現場名を入力してください（120文字以内）。");
    if (e.projectId != null && !nonblank(e.projectId,128)) add("invalid_project","projectId","関連現場IDが不正です。");
    if (e.kind !== "supportLabor") add("unsupported_kind","kind","この版は応援人工のみ対応します。");
    if (!["draft","confirmed"].includes(e.status)) add("invalid_status","status","日報状態が不正です。");
    if (e.memo != null && (typeof e.memo !== "string" || e.memo.length > 500)) add("invalid_memo","memo","メモは500文字以内です。");
    const q = milli(e.quantity), unit = yen(e.unitRateYen);
    if (q === null || q <= 0n) add("invalid_quantity","quantity","人工は0より大きく、小数第3位まで入力してください。");
    if (unit === null) add("invalid_rate","unitRateYen","日当は未入力と0円を区別します。整数円を入力してください。");
    if (q !== null && q > 0n && unit !== null) {
      const gross = q * unit;
      if (gross % 1000n !== 0n) add("fractional_yen","unitRateYen","人工×日当が1円未満の端数になります。丸めず要確認にします。");
      if (gross / 1000n > MAX_YEN) add("line_limit","unitRateYen","作業金額が上限を超えています。");
    }
    const expenses = e.expenses;
    if (!Array.isArray(expenses) || expenses.length > 50) {
      add("invalid_expenses","expenses","経費は50件以内の配列にしてください。");
      return out;
    }
    if (e.travel !== undefined) {
      const {issue}=travelCost(e.travel,e.workDate);
      if (issue) out.push(issue);
      if (expenses.some(x=>x?.billing==="included" && ["ETC","交通費"].includes(x.kind)))
        add("travel_overlap","expenses","ETC・交通費の二重計上を防ぐため、手入力の別途請求か遠方交通費のどちらかを選んでください。");
    }
    const seen = new Set();
    expenses.forEach((x,i)=>{
      const f = "expenses." + i + ".";
      if (!obj(x)) { add("invalid_expense",f,"経費の形式が不正です。"); return; }
      if (!idOk(x.id) || seen.has(x.id)) add("duplicate_or_invalid_expense_id", f+"id", "経費IDが重複または不正です。");
      seen.add(x.id);
      if (!expenseKinds.has(x.kind)) add("invalid_expense_kind", f+"kind", "経費の種別を選んでください。");
      if (x.billing !== "included" && x.billing !== "excluded")
        add("undecided_expense", f+"billing", "経費を別途請求するか選んでください。");
      if (x.billing === "included" && yen(x.amountYen) === null)
        add("invalid_expense_amount", f+"amountYen", "別途請求する経費には整数円の金額が必要です。");
      if (x.billing === "excluded" && x.amountYen !== "" && x.amountYen != null && yen(x.amountYen) === null)
        add("invalid_excluded_amount", f+"amountYen", "請求外経費の金額は空欄または整数円にしてください。");
    });
    return out;
  }
  function createInvoiceDraft(entries, filter) {
    if (!obj(filter) || !idOk(filter.clientId) || !isDate(filter.start) || !isDate(filter.end) || filter.start > filter.end)
      throw new TypeError("取引先と対象期間（開始日・終了日、両端を含む）を確認してください。");
    const {clientId,start,end} = filter;
    const prev = filter.alreadyBilledSourceIds ?? [];
    if (!Array.isArray(entries) || !Array.isArray(prev) || !prev.every(idOk))
      throw new TypeError("日報一覧または請求済み日報IDの形式が不正です。");
    const seen = new Map();
    for (const e of entries) if (obj(e) && idOk(e.id)) seen.set(e.id, (seen.get(e.id) || 0) + 1);
    const locked = new Set(prev), lines = [], pending = [], excluded = [];
    entries.forEach((e,i)=>{
      if (obj(e) && idOk(e.clientId) && e.clientId !== clientId) return;
      if (obj(e) && isDate(e.workDate) && (e.workDate < start || e.workDate > end)) return;
      const sourceId = obj(e) && idOk(e.id) ? e.id : null;
      const securityIssues = entryIssues(e);
      if (seen.get(sourceId) > 1)
        securityIssues.unshift(makeIssue("duplicate_source","id","同じ日報IDが複数あります。どちらも請求候補に入れません。"));
      if (locked.has(sourceId)) {
        excluded.push({sourceId,reason:"already_billed",sourceRevision:e.revision});
        return;
      }
      if (e?.status === "draft")
        securityIssues.unshift(makeIssue("unconfirmed","status","日報が未確定です。"));
      if (securityIssues.length) {
        pending.push({sourceId,inputIndex:i,workDate:isDate(e?.workDate)?e.workDate:null,issues:securityIssues});
        return;
      }
      const identity = {sourceId,sourceRevision:e.revision,workDate:e.workDate,siteLabel:(e.siteLabel||"").trim()};
      if (e.projectId != null) identity.projectId=e.projectId;
      lines.push({...identity,id:sourceId+":labor",kind:"supportLabor",label:"応援人工",unit:"人工",quantity:e.quantity,
        unitRateYen:e.unitRateYen,amountYen:String(milli(e.quantity)*yen(e.unitRateYen)/1000n)});
      if (e.travel) {
        for (const part of travelCost(e.travel,e.workDate).parts)
          lines.push({...identity,id:sourceId+":travel:"+part.key,kind:"expense",label:part.label,
            unit:"件",quantity:"1",unitRateYen:part.amount,amountYen:part.amount});
      }
      for (const x of e.expenses) {
        if (x.billing === "included") lines.push({...identity,id:sourceId+":expense:"+x.id,kind:"expense",
          label:x.kind,unit:"件",quantity:"1",unitRateYen:x.amountYen,amountYen:x.amountYen});
      }
    });
    const cmp = (a,b) => a < b ? -1 : a > b ? 1 : 0;
    lines.sort((a,b) => cmp(a.workDate,b.workDate) || cmp(a.sourceId,b.sourceId) ||
      (a.kind === b.kind ? cmp(a.id,b.id) : a.kind === "supportLabor" ? -1 : 1));
    const sum = lines.reduce((n,x)=>n+BigInt(x.amountYen),0n);
    const issues = sum > MAX_YEN ? [makeIssue("total_limit",null,"明細合計が上限を超えています。")] : [];
    return {schema:DRAFT,clientId,period:{start,end,inclusive:true},
      status:pending.length || issues.length ? "needs_review" : lines.length ? "ready_for_review" : "empty",
      amountPolicy:"whole-jpy-no-rounding",taxStatus:"not_calculated",currency:"JPY",
      candidateSubtotalYen:sum <= MAX_YEN ? String(sum) : null,lines,pending,excluded,issues};
  }
  function toDraftCsv(draft) {
    if (draft?.schema !== DRAFT || draft.status !== "ready_for_review")
      throw new TypeError("要確認または空の明細はCSV出力できません。");
    const fields = ["作業日","現場名","品目","数量","単位","単価（円）","金額（円）"];
    const quote = (v) => {
      const s = String(v);
      const safe = /^[\s\uFEFF\u200B]*[=+\-@＝＋－＠]|^[\r\n\t]/.test(s) ? "'" + s : s;
      return '"' + safe.replaceAll('"','""') + '"';
    };
    return "\uFEFF" + [fields,...draft.lines.map(x=>[x.workDate,x.siteLabel,x.label,x.quantity,x.unit,x.unitRateYen,x.amountYen])]
      .map(row=>row.map(quote).join(",")).join("\r\n") + "\r\n";
  }
  // Review is stricter than the legacy draft interface. Never mutate stored entries.
  function review(entries,filter) {
    const scope=entries.filter(e=>e.clientId===filter.clientId &&
      (!isDate(e.workDate)||(e.workDate>=filter.start && e.workDate<=filter.end)));
    const counts=new Map();
    for(const e of entries)counts.set(e.id,(counts.get(e.id)||0)+1);
    const outside=scope.filter(e=>counts.get(e.id)===1 && (e.closed || e.omit || e.planned));
    const active=scope.filter(e=>!outside.includes(e));
    const d=createInvoiceDraft(entries,{...filter,alreadyBilledSourceIds:outside.map(e=>e.id)});
    for(const e of active){
      const issues=[];
      if(e.travel && e.travel.mode!=="daily" && (!nonblank(e.travel.origin,120)||!["片道","往復","その他"].includes(e.travel.route)))
        issues.push(makeIssue("route","travel","出発地点と請求距離の区分を確認してください。"));
      const sameDay=scope.filter(x=>x.workDate===e.workDate && (!x.planned && (!x.omit||x.closed))).map(x=>[x.id,x.revision]);
      const signature=JSON.stringify(sameDay);
      if(sameDay.length>1 && e.distinct!==signature)
        issues.push(makeIssue("same_day","workDate","同じ日の記録があります。別作業か確認してください。"));
      if(!issues.length)continue;
      const i=entries.indexOf(e), p=d.pending.find(x=>x.inputIndex===i);
      if(p)p.issues.push(...issues);
      else d.pending.push({inputIndex:i,sourceId:e.id,workDate:e.workDate,issues});
      d.pending.find(x=>x.inputIndex===i).signature=signature;
    }
    const blocked=new Set(d.pending.map(p=>p.sourceId));
    d.lines=d.lines.filter(x=>!blocked.has(x.sourceId));
    const sum=d.lines.reduce((a,x)=>a+BigInt(x.amountYen),0n);
    d.candidateSubtotalYen=sum>MAX_YEN?null:String(sum);
    if(sum<=MAX_YEN)d.issues=[];
    if(d.pending.length)d.status="needs_review";
    d.excluded=outside.map(e=>({sourceId:e.id,sourceRevision:e.revision,reason:e.planned?"planned":e.closed?"closed":"omitted"}));
    d.count=scope.length;
    return d;
  }
  function localInvoice(d,issue_date,contact_id){
    if(d.status!=="ready_for_review"||!d.lines.length||!isDate(issue_date)||
       !Number.isInteger(contact_id)||contact_id<1||contact_id>2147483647)
      throw Error("締め内容・請求日・架空の送り先IDを確認してください。");
    const items=d.lines.map(x=>({
      transaction_date:x.workDate,name:[x.siteLabel,x.label].filter(Boolean).join(" "),
      quantity:Number(x.quantity),unit_price:Number(x.unitRateYen),unit_name:x.unit
    }));
    return {invoice:{issue_date,contact_id,items},taxStatus:"未確認",localOnly:true,
      sources:d.lines.map(({id,sourceId,sourceRevision,workDate})=>({id,sourceId,sourceRevision,workDate}))};
  }
  return Object.freeze({review,localInvoice,INPUT,DRAFT,isDate,travelCost,entryIssues,createInvoiceDraft,toDraftCsv});
});
