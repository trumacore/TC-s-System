// Disposable OpenSSL fixtures only. No machine / browser trust store changes.
import {execFileSync} from "node:child_process";
import {createHash,X509Certificate} from "node:crypto";
import {readFileSync} from "node:fs";
import {join} from "node:path";

export function fixture(folder,usage="serverAuth"){
    const key=join(folder,"test.key"),cert=join(folder,"test.pem");
    execFileSync("openssl",["req","-x509","-newkey","ec","-pkeyopt","ec_paramgen_curve:P-256","-noenc",
        "-days","2","-sha256","-subj","/CN=ignored.test","-addext","basicConstraints=critical,CA:FALSE",
        "-addext","extendedKeyUsage="+usage,"-addext","subjectAltName=IP:127.0.0.1,DNS:tcs.test",
        "-keyout",key,"-out",cert],{stdio:"pipe"});
    return {ip:"127.0.0.1",key,cert};
}
if(import.meta.main){
    const {cert}=fixture(process.argv[2]);
    const spki=new X509Certificate(readFileSync(cert)).publicKey.export({format:"der",type:"spki"});
    console.log(createHash("sha256").update(spki).digest("base64"));
}
