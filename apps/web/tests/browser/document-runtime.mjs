// Explicit local integration probe, no live credentials or business documents.
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {spawn,execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
const e=process.env;
const origin='http://'+e.FINANCE_BIND;
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(e.FINANCE_S3_ENDPOINT,/^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(e.FINANCE_RUNTIME_DATABASE_URL,/\/finance_document_probe\?sslmode=disable$/);
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk=publicKey.export({format:'jwk'});Object.assign(jwk,{kid:'probe',alg:'RS256',use:'sig'});
writeFileSync(e.FINANCE_OIDC_JWKS_FILE,JSON.stringify({keys:[jwk]}),{mode:0o600});
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const now=Math.floor(Date.now()/1000),p=b64({alg:'RS256',typ:'at+jwt',kid:'probe'})+'.'+b64({iss:e.FINANCE_OIDC_ISSUER,aud:e.FINANCE_OIDC_AUDIENCE,sub:'requester',iat:now,exp:now+600});
const token=p+'.'+sign('RSA-SHA256',Buffer.from(p),privateKey).toString('base64url');
const child=spawn(e.FINANCE_PROBE_API,['--pilot'],{env:e,stdio:['ignore','ignore','inherit']});
let version;
async function api(path,method='GET',body,key,expected=200){
 const headers={Authorization:'Bearer '+token};
 if(body!==undefined)headers['Content-Type']='application/json';
 if(key){headers['Idempotency-Key']=key;if(version)headers['If-Finance-Version']=version}
 const r=await fetch(origin+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});
 assert.equal(r.status,expected,method+' '+path+' status');
 if(r.headers.get('finance-version'))version=r.headers.get('finance-version');
 return r.json();
}
function work(){execFileSync('bash',[e.FINANCE_PROBE_WORKER_SCRIPT],{stdio:'inherit',env:e,timeout:90000})}
try{
 let healthy=false;for(let i=0;i<40;i++){try{if((await fetch(origin+'/health/ready',{signal:AbortSignal.timeout(1500)})).ok){healthy=true;break}}catch{}await delay(250)}assert(healthy,'API not ready');
 assert.equal((await fetch(origin+'/v1/dossiers')).status,401);
 const d=await api('/v1/dossiers','POST',{company_id:e.FINANCE_COMPANY_ID,kind:'PAYMENT'},'document-probe-dossier',201);
 const path='/v1/dossiers/'+d.id;
 const file=readFileSync(e.FINANCE_PROBE_PNG),hash=createHash('sha256').update(file).digest('hex');
 const doc=await api(path+'/documents','POST',{file_name:'synthetic-invoice.png',mime:'image/png',bytes:file.length,sha256:hash,kind:'INVOICE'},'document-probe-metadata',201);
 const dp=path+'/documents/'+doc.document_id;
 const g=await api(dp+'/upload-grants','POST',undefined,'document-probe-grant',201);
 assert.equal(new URL(g.upload_url).origin,e.FINANCE_S3_ENDPOINT);
 const put=await fetch(g.upload_url,{method:'PUT',headers:{'content-type':g.content_type,'if-none-match':'*','x-amz-checksum-sha256':g.checksum_sha256_base64},body:file,redirect:'error'});
 assert(put.ok,'signed PUT failed '+put.status);
 const scan=await api(dp+'/finalize','POST',{sha256:hash,generation:g.generation},'document-probe-finalize',202);
 assert.equal((await api(path+'/documents')).items.find(x=>x.id===doc.document_id).state,'QUARANTINED');
 work();
 assert.equal((await api('/v1/jobs/'+scan.id)).state,'SUCCEEDED');
 assert.equal((await api(path+'/documents')).items.find(x=>x.id===doc.document_id).state,'CLEAN');
 console.log('PASS: API signed upload, versioned S3 finalize, real ClamAV worker and persisted CLEAN state');
 const download=await api(dp+'/download');
 const res=await fetch(origin+download.url,{headers:{Authorization:'Bearer '+token},redirect:'error'});
 assert.equal(res.status,200);assert.equal(createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex'),hash);
 await api(path);
 const ocr=await api(dp+'/ocr','POST',{reason:'Synthetic document integration test'},'document-probe-ocr',202);
 work();
 assert.equal((await api('/v1/jobs/'+ocr.id)).state,'SUCCEEDED');
 const fields=await api(path+'/fields');
 assert(fields.items.length>0,'OCR has no persisted fields');
 console.log('PASS: original download digest, real Vietnamese OCR worker and '+fields.items.length+' persisted fields');
 if(e.FINANCE_LEGACY_DOC_ENABLED==='1'){
  const scope=await api('/v1/session/scope');assert.equal(scope.legacy_word_upload,true);
  const original=readFileSync(new URL('../fixtures/synthetic-word97.doc',import.meta.url)),digest=createHash('sha256').update(original).digest('hex');
  await api(path);
  const doc=await api(path+'/documents','POST',{file_name:'synthetic-word97.doc',mime:'application/msword',bytes:original.length,sha256:digest,kind:'ADVANCE_REQUEST'},'legacy-doc-metadata',201);
  const dp=path+'/documents/'+doc.document_id;
  const g=await api(dp+'/upload-grants','POST',undefined,'legacy-doc-grant',201);assert.equal(g.content_type,'application/msword');assert.equal(new URL(g.upload_url).origin,e.FINANCE_S3_ENDPOINT);
  const put=await fetch(g.upload_url,{method:'PUT',headers:{'content-type':g.content_type,'if-none-match':'*','x-amz-checksum-sha256':g.checksum_sha256_base64},body:original,redirect:'error'});assert(put.ok);
  const scan=await api(dp+'/finalize','POST',{sha256:digest,generation:g.generation},'legacy-doc-finalize',202);
  assert.equal((await api(path+'/documents')).items.find(x=>x.id===doc.document_id).state,'QUARANTINED');
  await api(dp+'/download','GET',undefined,undefined,404);
  work();assert.equal((await api('/v1/jobs/'+scan.id)).state,'SUCCEEDED');assert.equal((await api(path+'/documents')).items.find(x=>x.id===doc.document_id).state,'CLEAN');
  const download=await api(dp+'/download');const res=await fetch(origin+download.url,{headers:{Authorization:'Bearer '+token},redirect:'error'});
  assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'application/msword');assert.match(res.headers.get('content-disposition'),/^attachment/);assert.deepEqual(Buffer.from(await res.arrayBuffer()),original);
  await api(path);await api(dp+'/ocr','POST',{reason:'Synthetic unsupported server OCR'},'legacy-doc-no-ocr',400);
  const malformed=Buffer.concat([original.subarray(0,8),Buffer.alloc(original.length-8)]),badHash=createHash('sha256').update(malformed).digest('hex');
  const bad=await api(path+'/documents','POST',{file_name:'malformed.doc',mime:'application/msword',bytes:malformed.length,sha256:badHash,kind:'OTHER'},'legacy-bad-metadata',201);
  const bp=path+'/documents/'+bad.document_id,bg=await api(bp+'/upload-grants','POST',undefined,'legacy-bad-grant',201);
  const sent=await fetch(bg.upload_url,{method:'PUT',headers:{'content-type':bg.content_type,'if-none-match':'*','x-amz-checksum-sha256':bg.checksum_sha256_base64},body:malformed,redirect:'error'});assert(sent.ok);
  await api(bp+'/finalize','POST',{sha256:badHash,generation:bg.generation},'legacy-bad-finalize',409);
  assert.equal((await api(path+'/documents')).items.find(x=>x.id===bad.document_id).state,'PENDING_UPLOAD');
  // A harmless, local test signature in one free CFB sector. It must pass
  // structure admission but be rejected by the actual ClamAV engine.
  const sectorBytes=2**original.readUInt16LE(30),marker=Buffer.alloc(sectorBytes);
  marker.write('FINANCE_SYNTHETIC_SCAN_PROBE_2026',0,'ascii');
  const testSigned=Buffer.concat([original,marker]),testHash=createHash('sha256').update(testSigned).digest('hex');
  await api(path);
  const flagged=await api(path+'/documents','POST',{file_name:'synthetic-scan-probe.doc',mime:'application/msword',bytes:testSigned.length,sha256:testHash,kind:'OTHER'},'legacy-scanner-metadata',201);
  const fp=path+'/documents/'+flagged.document_id,fg=await api(fp+'/upload-grants','POST',undefined,'legacy-scanner-grant',201);
  const uploaded=await fetch(fg.upload_url,{method:'PUT',headers:{'content-type':fg.content_type,'if-none-match':'*','x-amz-checksum-sha256':fg.checksum_sha256_base64},body:testSigned,redirect:'error'});
  assert(uploaded.ok);
  const rejected=await api(fp+'/finalize','POST',{sha256:testHash,generation:fg.generation},'legacy-scanner-finalize',202);
  assert.equal((await api(path+'/documents')).items.find(x=>x.id===flagged.document_id).state,'QUARANTINED');
  await api(fp+'/download','GET',undefined,undefined,404);
  work();assert.equal((await api('/v1/jobs/'+rejected.id)).state,'SUCCEEDED');
  assert.equal((await api(path+'/documents')).items.find(x=>x.id===flagged.document_id).state,'REJECTED');
  await api(fp+'/download','GET',undefined,undefined,404);
  console.log('PASS: real Word originals and rejected synthetic scanner signature; no download while quarantined or rejected');
  console.log('PASS: Word originals via real S3/quarantine/ClamAV, immutable bytes and attachment download; invalid container and server OCR rejected');
 }
}finally{child.kill('SIGTERM');await new Promise(resolve=>{if(child.exitCode!==null||child.signalCode!==null)resolve();else child.once('exit',resolve)})}
