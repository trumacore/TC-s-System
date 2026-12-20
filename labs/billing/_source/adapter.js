(function(root,factory){
 const api=factory();
 if(typeof module==="object"&&module.exports)module.exports=api;
 else root.WorklogAdapter=api;
})(globalThis,()=>{
 function rows(review){
   if(review.status!=="ready_for_review"||review.pending.length||!review.lines.length)throw Error("締めレビューで要確認を解消してください。");
   return review.lines.map(x=>({id:x.id,date:x.workDate,name:[x.siteLabel,x.label].filter(Boolean).join(" "),
     unit:x.unit,qty:x.quantity,price:x.unitRateYen,sourceType:"worklog",sourceId:x.sourceId,sourceRevision:x.sourceRevision,rate:"",category:""}));
 }
 function verify(d,review){
   const linked=d.lines.filter(x=>x.sourceType==="worklog");
   const expected=rows(review);
   const byId=new Map(linked.map(l=>[l.id,l]));
   if(expected.length!==linked.length||expected.some(x=>{
     const y=byId.get(x.id);
     return !y||["sourceId","sourceRevision","date","qty","unit","price"].some(k=>x[k]!==y[k]);
   }))throw Error("日報の変更、数量・単価の不一致、明細の欠落があります。締めから作り直してください。");
 }
 return {rows,verify};
});
