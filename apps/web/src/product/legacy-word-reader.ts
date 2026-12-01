// Bounded, read-only subset of MS-CFB and MS-DOC (Word 97–2003).
// No macro execution, embedded objects, external links, or Office process.
import type {SourceLine} from './document-intake.ts';

const MAX_BYTES=10*1024*1024, MAX_CP=180000, MAX_DIR=4096, MAX_LINES=3000;
const END=0xfffffffe, FREE=0xffffffff, FAT=0xfffffffd, DIF=0xfffffffc;
const signature=[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1];
const view=(b:Uint8Array)=>new DataView(b.buffer,b.byteOffset,b.byteLength);
function invalid():never{throw Error('Cấu trúc Word .doc không hợp lệ hoặc không được hỗ trợ.')}
function requireThat(condition:unknown):asserts condition{if(!condition)invalid()}
type Entry={name:string;type:number;left:number;right:number;child:number;start:number;size:number};

function readCompound(bytes:Uint8Array){
 requireThat(bytes.length>=1536&&bytes.length<=MAX_BYTES&&signature.every((v,i)=>bytes[i]===v));
 const h=view(bytes),major=h.getUint16(26,true),shift=h.getUint16(30,true);
 requireThat(h.getUint16(28,true)===0xfffe&&((major===3&&shift===9)||(major===4&&shift===12))&&h.getUint16(32,true)===6&&h.getUint32(56,true)===4096);
 const sectorSize=2**shift,total=bytes.length/sectorSize-1;
 requireThat(Number.isInteger(total)&&total>=2);
 const sector=(n:number)=>{requireThat(Number.isInteger(n)&&n>=0&&n<total);return bytes.subarray((n+1)*sectorSize,(n+2)*sectorSize)};
 const nFat=h.getUint32(44,true),nDif=h.getUint32(72,true),nMini=h.getUint32(64,true);
 requireThat(nFat>0&&nFat<=Math.ceil(total/(sectorSize/4))&&nDif<=Math.ceil(total/(sectorSize/4-1))&&nMini<=total);
 const fatIds:number[]=[],fatSet=new Set<number>(),difSet=new Set<number>();
 function addFat(n:number){if(n===FREE)return;requireThat(n<total&&!fatSet.has(n)&&fatIds.length<nFat);fatSet.add(n);fatIds.push(n)}
 for(let i=0;i<109;i++)addFat(h.getUint32(76+i*4,true));
 let next=h.getUint32(68,true);
 for(let i=0;i<nDif;i++){
  requireThat(next<total&&!difSet.has(next));difSet.add(next);
  const d=view(sector(next));for(let j=0;j<sectorSize/4-1;j++)addFat(d.getUint32(j*4,true));
  next=d.getUint32(sectorSize-4,true);
 }
 requireThat((nDif===0||next===END)&&fatIds.length===nFat);
 const fat=new Uint32Array(nFat*sectorSize/4);let f=0;
 for(const id of fatIds){requireThat(!difSet.has(id));const d=view(sector(id));for(let j=0;j<sectorSize/4;j++)fat[f++]=d.getUint32(j*4,true)}
 requireThat(fat.length>=total);
 for(const id of fatIds)requireThat(fat[id]===FAT);
 for(const id of difSet)requireThat(fat[id]===DIF);
 const used=new Set<number>([...fatSet,...difSet]);
 function chain(start:number,size?:number,max=MAX_BYTES){
  requireThat(size===undefined||Number.isSafeInteger(size)&&size>=0&&size<=max);
  if(size===0){requireThat(start===END||start===FREE);return new Uint8Array(0)}
  const count=size===undefined?undefined:Math.ceil(size/sectorSize),ids:number[]=[];
  let n=start;
  while(n!==END){requireThat(n<total&&!used.has(n)&&ids.length<Math.ceil(max/sectorSize)&&(count===undefined||ids.length<count));used.add(n);ids.push(n);n=fat[n]}
  requireThat(count===undefined||count===ids.length);
  const out=new Uint8Array(size??ids.length*sectorSize);
  for(let i=0;i<ids.length;i++){const offset=i*sectorSize;out.set(sector(ids[i]).subarray(0,Math.min(sectorSize,out.length-offset)),offset)}
  return out;
 }
 const dir=chain(h.getUint32(48,true),major===4?h.getUint32(40,true)*sectorSize:undefined,MAX_DIR*128);
 requireThat(dir.length>=128&&dir.length%128===0);
 const dv=view(dir),utf16=new TextDecoder('utf-16le',{fatal:true});
 const entries:Entry[]=[];
 for(let i=0;i<dir.length;i+=128){
  const type=dir[i+66],len=dv.getUint16(i+64,true);
  if(type===0){entries.push({name:'',type,left:FREE,right:FREE,child:FREE,start:END,size:0});continue}
  requireThat([1,2,5].includes(type)&&len>=2&&len<=64&&len%2===0&&dv.getUint16(i+len-2,true)===0);
  const name=utf16.decode(dir.subarray(i,i+len-2));
  requireThat(!name.includes('\0'));
  const hi=dv.getUint32(i+124,true);
  if(major===4&&type!==1)requireThat(hi===0);
  const size=type===1?0:dv.getUint32(i+120,true);
  requireThat(size<=MAX_BYTES);
  entries.push({name,type,left:dv.getUint32(i+68,true),right:dv.getUint32(i+72,true),child:dv.getUint32(i+76,true),start:dv.getUint32(i+116,true),size});
 }
 const root=entries[0];requireThat(root?.type===5&&root.name==='Root Entry');
 const seen=new Set<number>(),stack=[root.child],streams=new Map<string,Entry>();
 while(stack.length){
  const index=stack.pop()!;if(index===FREE)continue;
  requireThat(index>0&&index<entries.length&&!seen.has(index));seen.add(index);
  const e=entries[index];requireThat(e.type===1||e.type===2);
  if(e.type===2){const key=e.name.toLowerCase();requireThat(!streams.has(key));streams.set(key,e)}
  stack.push(e.left,e.right);
 }
 const miniFatBytes=nMini?chain(h.getUint32(60,true),nMini*sectorSize):new Uint8Array(0);
 const miniFat=view(miniFatBytes),miniStream=root.size?chain(root.start,root.size):new Uint8Array(0),miniUsed=new Set<number>();
 function stream(name:string){
  const e=streams.get(name.toLowerCase());requireThat(e&&e.size>0);
  if(e.size>=4096)return chain(e.start,e.size);
  const out=new Uint8Array(e.size);let n=e.start,offset=0;
  while(offset<out.length){
   requireThat(n<miniFatBytes.length/4&&n*64+64<=miniStream.length&&!miniUsed.has(n));miniUsed.add(n);
   const count=Math.min(64,out.length-offset);out.set(miniStream.subarray(n*64,n*64+count),offset);offset+=count;n=miniFat.getUint32(n*4,true);
  }
  requireThat(n===END);return out;
 }
 return {stream};
}

export function readLegacyWord(bytes:Uint8Array):{lines:SourceLine[];issues:string[]}{
 const cfb=readCompound(bytes),word=cfb.stream('WordDocument'),w=view(word);
 requireThat(word.length>=154&&w.getUint16(0,true)===0xa5ec&&[0xc1,0xd9,0x101,0x10c,0x112].includes(w.getUint16(2,true)));
 const flags=w.getUint16(10,true);
 if(flags&0x8100)throw Error('Word .doc có mật khẩu hoặc mã hóa. Hãy mở trong Word và lưu bản không mã hóa được phép sử dụng.');
 const table=cfb.stream(flags&0x0200?'1Table':'0Table'),t=view(table);
 // FIB variable-length sections: FibRgW97, FibRgLw97, then FibRgFcLcb.
 const csw=w.getUint16(32,true),lw=34+csw*2;requireThat(csw===14&&lw+2<=word.length);
 const cslw=w.getUint16(lw,true),lwStart=lw+2,fcCountAt=lwStart+cslw*4;
 requireThat(cslw>=22&&fcCountAt+2<=word.length);
 const cbMac=w.getUint32(lwStart,true),ccp=w.getInt32(lwStart+12,true);
 requireThat(cbMac<=word.length&&cbMac>=fcCountAt+2&&ccp>=0&&ccp<=MAX_CP);
 if(ccp===0)return {lines:[],issues:['Word .doc không có nội dung chữ trong phần thân.']};
 const fcCount=w.getUint16(fcCountAt,true),fcStart=fcCountAt+2;
 requireThat(fcCount>=93&&fcStart+fcCount*8<=word.length);
 const fcClx=w.getUint32(fcStart+33*8,true),lcbClx=w.getUint32(fcStart+33*8+4,true),clxEnd=fcClx+lcbClx;
 requireThat(lcbClx>=9&&clxEnd<=table.length);
 let pos=fcClx,records=0;
 while(pos<clxEnd&&table[pos]===1){
  requireThat(++records<=4096&&pos+3<=clxEnd);
  const cb=t.getUint16(pos+1,true);pos+=3+cb;requireThat(pos<clxEnd);
 }
 requireThat(pos+5<=clxEnd&&table[pos]===2);
 const plcSize=t.getUint32(pos+1,true),plc=pos+5;
 requireThat(plcSize>=16&&(plcSize-4)%12===0&&plc+plcSize===clxEnd);
 const n=(plcSize-4)/12,pcd=plc+4*(n+1);
 requireThat(n>0&&n<=4096&&t.getInt32(plc,true)===0);
 let output='';
 const unicode=new TextDecoder('utf-16le',{fatal:true,ignoreBOM:true}),ansi=new TextDecoder('windows-1252');
 for(let i=0;i<n;i++){
  const begin=t.getInt32(plc+i*4,true),end=t.getInt32(plc+(i+1)*4,true);
  requireThat(begin>=0&&end>begin);
  if(begin>=ccp)continue;
  const cp=Math.min(end,ccp)-begin,fc=t.getUint32(pcd+8*i+2,true);
  requireThat((fc&0x80000000)===0);
  const compressed=(fc&0x40000000)!==0,raw=fc&0x3fffffff,offset=compressed?raw/2:raw,count=cp*(compressed?1:2);
  requireThat(Number.isInteger(offset)&&offset>=0&&offset+count<=cbMac);
  output+=(compressed?ansi:unicode).decode(word.subarray(offset,offset+count));
  requireThat(output.length<=MAX_CP);
 }
 requireThat(output.length===ccp);
 // Read only main-story visible text. Do not use field instructions or cached
 // field results to infer payment values; preserve paragraph/cell boundaries.
 const lines:SourceLine[]=[],issues=['Đã đọc chữ trong thân Word .doc; bố cục, ảnh, chữ ký, trường động và các phần phụ chưa được kiểm chứng.'];
 let depth=0,buffer='',start=0,dirty=false;
 const flush=(end:number)=>{
  const text=buffer.trim();
  if(text&&!dirty){lines.push({text,location:'Word .doc · ký tự '+(start+1)+'–'+end,extractor:'MS-DOC main text v1'});requireThat(lines.length<=MAX_LINES)}
  buffer='';dirty=false;start=end+1;
 };
 for(let i=0;i<output.length;i++){
  const ch=output[i],code=ch.charCodeAt(0);
  if(code===0x13){depth++;dirty=true;continue}
  if(code===0x15){if(depth>0)depth--;else dirty=true;continue}
  if(depth||code===0x14){dirty=true;continue}
  if(code===13||code===10||code===11||code===12||code===7){flush(i);continue}
  if(code<32&&code!==9||code===0xfffd){dirty=true;continue}
  buffer+=ch;
 }
 flush(output.length);
 return {lines,issues};
}
