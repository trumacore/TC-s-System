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
   if(expected.length!==linked.length||expected.some(x=>!linked.some(y=>x.id===y.id&&x.sourceId===y.sourceId&&x.sourceRevision===y.sourceRevision&&x.date===y.date)))
     throw Error("日報の変更・除外・明細の欠落があります。締めレビューから作り直してください。");
 }
 return {rows,verify};
});
