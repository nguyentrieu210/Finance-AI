// Development-only local qualification. This does not create a server dossier,
// approve, sign, publish or export an official financial document.
import {unzipSync,zipSync} from 'fflate';
export type RangeKind='text'|'text_append'|'run_text'|'run_text_space'|'paragraph_text'|'cell_text'|'cell_number'|'cell_date'|'shared_append'|'shared_date';
export type SourceMap={member:string;sha:string;source_sha:string;shared_sha?:string;fields:Record<string,readonly [number,number,RangeKind]>};
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const fail=(reason:string):never=>{throw Error(reason)};
export async function sha256(bytes:Uint8Array){const copy=Uint8Array.from(bytes);return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',copy.buffer)),x=>x.toString(16).padStart(2,'0')).join('')}
function escapeXml(s:string){return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')}
function safe(s:string){
 if(!s||s!==s.trim()||[...s].length>512||/[\u0000-\u001f\u007f-\u009f\ufffe\uffff]|[\ud800-\udfff]/u.test(s))fail('Giá trị không hợp lệ hoặc vượt 512 ký tự.');
 return escapeXml(s)
}
function number(s:string){if(!/^(0|[1-9][0-9]{0,14})(\.[0-9]{1,6})?$/.test(s)||s.length>24)fail('Số không hợp lệ. Dùng chữ số, dấu chấm thập phân, không dấu phân cách hàng nghìn.');return s}
function date(s:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||s<'1901-01-01'||s>'2099-12-31')fail('Ngày không hợp lệ.');const d=new Date(s+'T00:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==s)fail('Ngày không hợp lệ.');return d}
function sharedCell(old:string,strings:string,value:string,kind:RangeKind){
 const c=/^(<c\b[^>]*?) t="s"><v>([0-9]+)<\/v><\/c>$/.exec(old);if(!c)fail('Ô nguồn không đúng kiểu shared string.');
 const entry=Array.from(strings.matchAll(/<si>([\s\S]*?)<\/si>/g))[Number(c![2])]?.[1];const t=entry&&/^<t(?: [^>]*)?>([^<]*)<\/t>$/.exec(entry);if(!t)fail('Chuỗi nguồn không đúng cấu trúc.');
 let content=t![1];
 if(kind==='shared_append')content+=(content.endsWith(' ')?'':' ')+safe(value);
 else{const d=date(value),parts=[String(d.getUTCDate()).padStart(2,'0'),String(d.getUTCMonth()+1).padStart(2,'0'),String(d.getUTCFullYear())];let i=0;if((content.match(/\.{2,}/g)||[]).length!==3)fail('Ngày nguồn không có đúng ba vùng trống.');content=content.replace(/\.{2,}/g,()=>parts[i++]);}
 return c![1]+' t="inlineStr"><is><t xml:space="preserve">'+content+'</t></is></c>'
}
function replacement(kind:RangeKind,old:string,value:string,strings?:string){
 const s=safe(value);
 if(kind==='text')return s;
 if(kind==='text_append')return ' '+s;
 if(kind==='run_text'||kind==='run_text_space')return '<w:t xml:space="preserve">'+(kind==='run_text_space'?' ':'')+s+'</w:t>';
 if(kind==='paragraph_text')return '<w:r><w:t xml:space="preserve">'+s+'</w:t></w:r>';
 if(kind==='shared_append'||kind==='shared_date'){if(!strings)fail('Thiếu chuỗi nguồn.');return sharedCell(old,strings!,value,kind)}
 if(!old.startsWith('<c ')||!old.endsWith('/>')||old.includes(' t='))fail('Ô nguồn không còn trống đúng vị trí.');
 const p=old.slice(0,-2);
 if(kind==='cell_text')return p+' t="inlineStr"><is><t xml:space="preserve">'+s+'</t></is></c>';
 if(kind==='cell_number')return p+'><v>'+number(value)+'</v></c>';
 if(kind==='cell_date')return p+'><v>'+Math.round((date(value).getTime()-Date.UTC(1899,11,30))/86400000)+'</v></c>';
 return fail('Loại vùng không hỗ trợ.')
}
function concat(chunks:Uint8Array[]){const out=new Uint8Array(chunks.reduce((n,v)=>n+v.length,0));let at=0;for(const c of chunks){out.set(c,at);at+=c.length}return out}
export async function patchOriginalPart(map:SourceMap,input:Uint8Array,shared:Uint8Array|undefined,values:Record<string,string>){
 if(await sha256(input)!==map.sha||Object.keys(values).length>Object.keys(map.fields).length)fail('Thành phần nguồn không đúng phiên bản.');
 if((map.shared_sha&&!shared)||(!map.shared_sha&&shared)||shared&&await sha256(shared)!==map.shared_sha)fail('Chuỗi nguồn không đúng phiên bản.');
 const strings=shared&&dec.decode(shared),edits:{start:number;end:number;data:Uint8Array}[]=[];
 for(const [key,value] of Object.entries(values)){
  if(!Object.hasOwn(map.fields,key))fail('Vùng không được phép: '+key);
  if(!value)continue;
  const [start,end,kind]=map.fields[key];if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>input.length)fail('Vùng nguồn không hợp lệ.');
  edits.push({start,end,data:enc.encode(replacement(kind,dec.decode(input.subarray(start,end)),value,strings))})
 }
 edits.sort((a,b)=>a.start-b.start||a.end-b.end);let cursor=0;const chunks:Uint8Array[]=[];
 for(const e of edits){if(e.start<cursor)fail('Vùng điền bị chồng lấn.');chunks.push(input.subarray(cursor,e.start),e.data);cursor=e.end}
 chunks.push(input.subarray(cursor));const output=concat(chunks);
 const xml=dec.decode(output);
 if(/<!DOCTYPE|<!ENTITY/i.test(xml))fail('XML không được phép.');
 if(typeof DOMParser!=='undefined'&&new DOMParser().parseFromString(xml,'application/xml').getElementsByTagName('parsererror').length)fail('Kết quả XML không hợp lệ.');
 return output
}
export async function renderOriginalCandidate(source:Uint8Array,map:SourceMap,values:Record<string,string>){
 if(!source.length||source.length>8*1024*1024||await sha256(source)!==map.source_sha)fail('File không đúng bản gốc đã xác định.');
 if(!Object.values(values).some(Boolean))fail('Chưa nhập dữ liệu thử nghiệm.');
 const members=unzipSync(source);if(!Object.hasOwn(members,map.member))fail('Thiếu thành phần mẫu gốc.');
 const updated=await patchOriginalPart(map,members[map.member],map.shared_sha?members['xl/sharedStrings.xml']:undefined,values);
 const expected=Object.keys(members).sort();members[map.member]=updated;
 const output=zipSync(members,{level:6});const roundtrip=unzipSync(output);
 if(Object.keys(roundtrip).sort().join('\n')!==expected.join('\n'))fail('Thành phần gói bị thay đổi.');
 for(const key of expected){const a=members[key],b=roundtrip[key];if(a.length!==b.length||a.some((v,i)=>v!==b[i]))fail('Lỗi kiểm tra toàn vẹn: '+key)}
 return output
}
