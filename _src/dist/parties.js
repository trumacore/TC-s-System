"use strict";
// Company text continues to live in the single 0.9.15 profile. Clients
// have stable identifiers independent of spelling, order and archive state.
const id="directory:clients";
const limits={label:80,formal:120,address:100};
const salutations=["御中","様",""];
function check(ok){
    if(!ok)throw Error("取引先の保存内容を確認できません。");
}
function keys(value,expected){
    check(value && typeof value==="object" && !Array.isArray(value) &&
        Object.keys(value).length===expected.length && expected.every(k=>Object.hasOwn(value,k)));
}
function recipient(c){
    return [[c.formal,c.salute].filter(Boolean).join(" "),c.address].filter(Boolean).join("\n");
}
function validate(record){
    keys(record,["id","kind","revision","version","clients"]);
    check(record.id===id && record.kind==="clients" && record.version===1 &&
        Number.isSafeInteger(record.revision) && record.revision>0 && Array.isArray(record.clients));
    const ids=new Set();
    for(const c of record.clients){
        keys(c,["id","archived","salute",...Object.keys(limits)]);
        check(typeof c.id==="string" && /^[\w-]{1,100}$/.test(c.id) && !ids.has(c.id));
        ids.add(c.id);
        check(typeof c.archived==="boolean" && salutations.includes(c.salute));
        for(const [key,limit] of Object.entries(limits))
            check(typeof c[key]==="string" && !/[\0\r\n]/.test(c[key]) && c[key].length<=limit);
        if(!c.formal.trim())throw Error("取引先名を入力してください。");
        if(c.salute && /(?:御中|様)$/.test(c.formal.trim()))
            throw Error("取引先名に敬称が入っています。敬称を「なし」にするか、名前から外してください。");
    }
    return record;
}
function prepare(prior,clients){
    if(prior)validate(prior);
    return validate({id,kind:"clients",version:1,revision:(prior?.revision??0)+1,clients:structuredClone(clients)});
}

// Only accept a small, self-contained PNG. Incoming files are decoded and
// redrawn by the browser before persistence. No external or vector content.
const prefix="data:image/png;base64,";
const word=(s,i)=>s.charCodeAt(i)*16777216+s.charCodeAt(i+1)*65536+s.charCodeAt(i+2)*256+s.charCodeAt(i+3);
function dimensions(binary){
    if(binary.length<33 || !binary.startsWith("\x89PNG\r\n\x1a\n\0\0\0\rIHDR"))throw Error("PNG画像を選択してください。");
    return [word(binary,16),word(binary,20)];
}
// Read the CRC of each stored PNG chunk, including IDAT. A damaged seal
// must not quietly become a missing-image placeholder on an issued quote.
const crcTable=Array.from({length:256},(_,n)=>{
    for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);
    return n;
});
function intact(raw){
    let pixels=false;
    for(let pos=8;pos+12<=raw.length;){
        const size=word(raw,pos),end=pos+8+size,type=raw.slice(pos+4,pos+8);
        if(end+4>raw.length)return false;
        let crc=-1;
        for(let i=pos+4;i<end;i++)crc=(crc>>>8)^crcTable[(crc^raw.charCodeAt(i))&255];
        if((~crc>>>0)!==word(raw,end))return false;
        if(type==="IDAT" && size)pixels=true;
        if(type==="IEND")return pixels && size===0 && end+4===raw.length;
        pos=end+4;
    }
    return false;
}
function validSeal(data){
    if(typeof data==="string" && data.startsWith(prefix) && data.length<640000){
        const b64=data.slice(prefix.length);
        if(b64.length%4===0 && /^[A-Za-z0-9+/]+={0,2}$/.test(b64)){
            const raw=atob(b64);
            if(dimensions(raw).every(n=>n>0 && n<=320) && intact(raw))return data;
        }
    }
    throw Error("印影のPNG画像を確認できません。");
}
module.exports={id,limits,salutations,recipient,validate,prepare,validSeal,dimensions};
