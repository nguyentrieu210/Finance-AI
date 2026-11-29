// Disposable loopback API probe; private artifact storage stays inaccessible to API UID.
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {readFileSync,writeFileSync,chownSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
const e=process.env,origin='http://'+e.FINANCE_BIND;
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(e.FINANCE_RUNTIME_DATABASE_URL,/\/finance_export_probe\?sslmode=disable$/);
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk=publicKey.export({format:'jwk'});Object.assign(jwk,{kid:'probe',alg:'RS256',use:'sig'});
writeFileSync(e.FINANCE_OIDC_JWKS_FILE,JSON.stringify({keys:[jwk]}),{mode:0o600});chownSync(e.FINANCE_OIDC_JWKS_FILE,65533,65533);
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function mint(sub){const now=Math.floor(Date.now()/1000),p=b64({alg:'RS256',typ:'at+jwt',kid:'probe'})+'.'+b64({iss:e.FINANCE_OIDC_ISSUER,aud:e.FINANCE_OIDC_AUDIENCE,sub,iat:now,exp:now+600});return p+'.'+sign('RSA-SHA256',Buffer.from(p),privateKey).toString('base64url')}
const requester=mint('requester'),accountant=mint('review-accountant');
const child=spawn('setpriv',['--reuid=65533','--regid=65533','--clear-groups',e.FINANCE_PROBE_API,'--pilot'],{env:e,stdio:['ignore','ignore','inherit']});
try{
 let healthy=false;for(let i=0;i<40;i++){try{if((await fetch(origin+'/health/ready',{signal:AbortSignal.timeout(1500)})).ok){healthy=true;break}}catch{}await delay(250)}assert(healthy,'API not ready');
 for(const row of readFileSync(e.FINANCE_EXPORT_PROBE_ROWS,'utf8').trim().split('\n')){
  const [d,p,sha]=row.split('|');const uri='/v1/dossiers/'+d+'/exports/'+p+'/download';
  assert.equal((await fetch(origin+uri)).status,401);
  const headers={Authorization:'Bearer '+requester};
  const r=await fetch(origin+uri,{headers});assert.equal(r.status,200);
  const g=await r.json();assert.equal(new URL(g.url,origin).origin,origin);
  const denied=await fetch(origin+g.url,{headers:{Authorization:'Bearer '+accountant}});assert([403,404].includes(denied.status),'different actor unexpectedly allowed: '+denied.status);
  const bytes=await fetch(origin+g.url,{headers});assert.equal(bytes.status,200);assert.equal(bytes.headers.get('content-type'),'application/zip');assert.equal(bytes.headers.get('x-content-sha256'),sha);
  assert.equal(createHash('sha256').update(Buffer.from(await bytes.arrayBuffer())).digest('hex'),sha);
 }
 console.log('PASS: authenticated API downloads two verified ZIP packages through separate-UID Unix socket; anonymous and cross-actor requests denied');
}finally{child.kill('SIGTERM');await new Promise(resolve=>{if(child.exitCode!==null||child.signalCode!==null)resolve();else child.once('exit',resolve)})}
