// Local disposable integration probe only; never authenticates against Nam Viet live.
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {spawn,execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {makeIntakeWorkbook,readIntakeWorkbook,intakeMime,intakeFilename,intakeDocumentKind} from '../../src/product/draft-intake-document.ts';
const e=process.env,origin='http://'+e.FINANCE_BIND;
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);assert.match(e.FINANCE_RUNTIME_DATABASE_URL,/\/finance_document_probe\?sslmode=disable$/);assert.match(e.FINANCE_S3_ENDPOINT,/^http:\/\/127\.0\.0\.1:\d+$/);assert.equal(e.FINANCE_OIDC_ISSUER,'https://synthetic.invalid');
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048}),jwk=publicKey.export({format:'jwk'});Object.assign(jwk,{kid:'probe',alg:'RS256',use:'sig'});
writeFileSync(e.FINANCE_OIDC_JWKS_FILE,JSON.stringify({keys:[jwk]}),{mode:0o600});
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function token(sub){const now=Math.floor(Date.now()/1000),p=b64({alg:'RS256',typ:'at+jwt',kid:'probe'})+'.'+b64({iss:e.FINANCE_OIDC_ISSUER,aud:e.FINANCE_OIDC_AUDIENCE,sub,iat:now,exp:now+600});return p+'.'+sign('RSA-SHA256',Buffer.from(p),privateKey).toString('base64url')}
const auth=token('requester'),child=spawn(e.FINANCE_PROBE_API,['--pilot'],{env:e,stdio:['ignore','ignore','inherit']});
let version;
async function api(path,method='GET',body,key,expected=200){
 const headers={Authorization:'Bearer '+auth};if(body!==undefined)headers['Content-Type']='application/json';if(key){headers['Idempotency-Key']=key;if(version)headers['If-Finance-Version']=version}
 const r=await fetch(origin+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});
 assert.equal(r.status,expected,method+' '+path+' status');if(r.headers.get('finance-version'))version=r.headers.get('finance-version');return r.json();
}
try{
 let healthy=false;for(let i=0;i<40;i++){try{if((await fetch(origin+'/health/ready',{signal:AbortSignal.timeout(1500)})).ok){healthy=true;break}}catch{}await delay(250)}assert(healthy,'API not ready');
 assert.equal((await fetch(origin+'/v1/dossiers')).status,401);
 const d=await api('/v1/dossiers','POST',{company_id:e.FINANCE_COMPANY_ID,kind:'PAYMENT'},'draft-intake-probe-create',201),path='/v1/dossiers/'+d.id;
 assert.equal(d.status,'DRAFT');assert.equal(await api(path+'/revision-form'),null,'no active policy form must not be invented');
 const data={format:'NV_DRAFT_INTAKE_V1',dossier_id:d.id,revision:d.revision,version:d.version,kind:d.kind,case_code:'NV-I.1.1.A',values:{requester:'Synthetic requester',purpose:'Synthetic draft only',requested:'1200',currency:'VND'},rows:[{description:'Synthetic expense',quantity:'2',unit_price:'600',amount:'1200'}]};
 const file=makeIntakeWorkbook(data),hash=createHash('sha256').update(file).digest('hex');
 const intent=await api(path+'/documents','POST',{file_name:intakeFilename(d.revision,d.version),mime:intakeMime,bytes:file.length,sha256:hash,kind:intakeDocumentKind},'draft-intake-probe-intent',201);
 const dp=path+'/documents/'+intent.document_id,g=await api(dp+'/upload-grants','POST',undefined,'draft-intake-probe-grant',201);
 assert.equal(new URL(g.upload_url).origin,e.FINANCE_S3_ENDPOINT);
 const put=await fetch(g.upload_url,{method:'PUT',headers:{'content-type':g.content_type,'if-none-match':'*','x-amz-checksum-sha256':g.checksum_sha256_base64},body:file,redirect:'error'});assert(put.ok,'signed PUT '+put.status);
 const scan=await api(dp+'/finalize','POST',{sha256:hash,generation:g.generation},'draft-intake-probe-finalize',202);
 assert.equal((await api(path+'/documents')).items.find(x=>x.id===intent.document_id).state,'QUARANTINED');
 execFileSync('bash',[e.FINANCE_PROBE_WORKER_SCRIPT],{stdio:'inherit',env:e,timeout:90000});
 assert.equal((await api('/v1/jobs/'+scan.id)).state,'SUCCEEDED');
 const saved=(await api(path+'/documents')).items.find(x=>x.id===intent.document_id);
 assert.equal(saved.state,'CLEAN');assert.equal(saved.kind,intakeDocumentKind);
 const dl=await api(dp+'/download'),res=await fetch(origin+dl.url,{headers:{Authorization:'Bearer '+auth},redirect:'error'});assert.equal(res.status,200);
 const bytes=new Uint8Array(await res.arrayBuffer());assert.equal(createHash('sha256').update(bytes).digest('hex'),hash);assert.deepEqual(readIntakeWorkbook(bytes),data);
 assert.equal((await api(path)).status,'DRAFT');
 const cross=await fetch(origin+dp+'/download',{headers:{Authorization:'Bearer '+token('auditor')},redirect:'error'});assert([403,404].includes(cross.status),'cross-actor access '+cross.status);
 console.log('PASS: authenticated draft without active policy; actual XLSX declaration saved and scanned, original checksum and all fields restored, cross-actor denied, status remains DRAFT');
}finally{child.kill('SIGTERM');await new Promise(resolve=>{if(child.exitCode!==null||child.signalCode!==null)resolve();else child.once('exit',resolve)})}
