// Only the private lab imports this file. Bind one local interface, never a wildcard or proxy.
import {BlockList,isIPv4} from "node:net";
import {networkInterfaces} from "node:os";
import {readFileSync,realpathSync,statSync} from "node:fs";
import {isAbsolute,resolve,sep} from "node:path";
import {createPrivateKey,X509Certificate} from "node:crypto";
import {createSecureContext} from "node:tls";

const repo=realpathSync(resolve(import.meta.dirname,".."))+sep;
const loop="127.0.0.1";
const ranges=new BlockList();
for(const [base,width] of [["10.0.0.0",8],["172.16.0.0",12],["192.168.0.0",16]])ranges.addSubnet(base,width);
const privateIP=ip=>isIPv4(ip) && ranges.check(ip);

export function localPeers(ip,interfaces){
    if(ip===loop)return peer=>peer===loop;
    if(!privateIP(ip))throw Error("接続先には専用のプライベートIPv4を指定してください。");
    try{interfaces??=networkInterfaces();}
    catch{throw Error("この環境ではネットワークの範囲を確認できません。");}
    const rows=Object.values(interfaces).flat().filter(r=>!r.internal && r.address===ip);
    if(rows.length!==1 || !rows[0].cidr?.startsWith(ip+"/"))throw Error("指定した接続先を確認できません。");
    const width=Number(rows[0].cidr.split("/")[1]);
    if(!Number.isInteger(width) || width<1 || width>32)throw Error("ネットワークの範囲を確認できません。");
    const subnet=new BlockList();
    subnet.addSubnet(ip,width);
    return peer=>privateIP(peer) && subnet.check(peer);
}

function pem(path,secret){
    if(!isAbsolute(path) || resolve(path).startsWith(repo))throw Error();
    const file=realpathSync(path);
    if(file.startsWith(repo))throw Error();
    const stat=statSync(file);
    if(!stat.isFile() || stat.size>1024*1024 || (secret && (stat.mode & 0o077)))throw Error();
    return readFileSync(file);
}
function certificate({cert,key},ip,name){
    const chain=pem(cert,false),leaf=new X509Certificate(chain);
    const match=name===undefined?leaf.checkIP(ip):leaf.checkHost(name,{subject:"never",wildcards:false});
    const now=Date.now();
    if(!match || leaf.ca || !(leaf.validFromDate<=now && now<leaf.validToDate) ||
        (leaf.keyUsage && !leaf.keyUsage.includes("1.3.6.1.5.5.7.3.1")))throw Error();
    const bytes=pem(key,true);
    if(!leaf.checkPrivateKey(createPrivateKey(bytes)))throw Error();
    const options={cert:chain,key:bytes,minVersion:"TLSv1.2",handshakeTimeout:10000};
    createSecureContext(options);
    return options;
}
export function transport(config){
    if(config===undefined)return {ip:loop,allow:peer=>peer===loop,
        origin:port=>"http://"+loop+(port===80?"":":"+port)};
    const {ip,name}=config;
    const allow=localPeers(ip);
    // A DNS name only selects the URL and SAN. Never use DNS to choose the listening address.
    if(name!==undefined && (typeof name!=="string" || name.length>253 ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name)))
        throw Error("接続先のホスト名を確認してください。");
    let tls;
    try{tls=certificate(config,ip,name);}
    catch{throw Error("証明書の接続先・期限・用途、秘密鍵の組み合わせ、保存先と権限を確認してください。");}
    return {ip,allow,tls,origin:port=>"https://"+(name??ip)+(port===443?"":":"+port)};
}

export function labConfig(args,env){
    const fields=["TCS_HTTPS_IP","TCS_HTTPS_NAME","TCS_HTTPS_CERT","TCS_HTTPS_KEY"];
    const keys=Object.keys(env).filter(k=>k.startsWith("TCS_HTTPS"));
    if(!args.length && !keys.length)return;
    if(args.length!==1 || !["--https","--check-https"].includes(args[0]) ||
        keys.some(k=>!fields.includes(k)) || !env.TCS_HTTPS_IP || !env.TCS_HTTPS_CERT || !env.TCS_HTTPS_KEY)
        throw Error("HTTPSの起動引数、接続先、証明書、秘密鍵の設定を確認してください。");
    return {ip:env.TCS_HTTPS_IP,name:env.TCS_HTTPS_NAME,cert:env.TCS_HTTPS_CERT,key:env.TCS_HTTPS_KEY};
}
