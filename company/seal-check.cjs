"use strict";
const {inflateSync}=require("node:zlib");
const {seals}=require("../_src/dist/backup.js");
const {validSeal}=require("../_src/dist/parties.js");

// The server has no Image.decode(). Supplement the shared PNG dimensions
// and chunk CRC checks with a bounded check of the actual scanlines.
// The browser still decodes every seal on import.
const depths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
const channels={0:1,2:3,3:1,4:2,6:4};
// [first x, first y, step x, step y] for each Adam7 pass (PNG §8).
const adam7=[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
function check(ok){
    if(!ok)throw Error("印影の画像データを確認できません。");
}
function checkSeals(data){
    for(const seal of seals(data)){
        const png=Buffer.from(validSeal(seal).split(",")[1],"base64");
        const width=png.readUInt32BE(16),height=png.readUInt32BE(20),depth=png[24],type=png[25];
        check(depths[type]?.includes(depth) && png[26]===0 && png[27]===0 && png[28]<=1);
        const chunks=[],rows=[];
        let palette=false,ended=false;
        for(let i=33;i<png.length;){
            const n=png.readUInt32BE(i),kind=png.toString("latin1",i+4,i+8);
            if(kind==="IDAT"){
                check(!ended && (type!==3 || palette));
                chunks.push(png.subarray(i+8,i+8+n));
            }else if(kind==="PLTE"){
                check(!palette && !chunks.length && type!==0 && type!==4 && n>0 &&
                    n%3===0 && n<=768 && (type!==3 || n<=3*2**depth));
                palette=true;
            }else{
                check(kind==="IEND" || /^[a-z][A-Za-z]{3}$/.test(kind));
                if(chunks.length)ended=true;
            }
            i+=12+n;
        }
        let size=0;
        for(const [x,y,dx,dy] of png[28]?adam7:[[0,0,1,1]]){
            if(x>=width || y>=height)continue;
            const bytes=1+Math.ceil(Math.ceil((width-x)/dx)*depth*channels[type]/8);
            for(let row=y;row<height;row+=dy){rows.push(size);size+=bytes;}
        }
        const raw=inflateSync(Buffer.concat(chunks),{maxOutputLength:size,rejectGarbageAfterEnd:true});
        check(raw.length===size && rows.every(i=>raw[i]<=4));
    }
}
module.exports={checkSeals};
