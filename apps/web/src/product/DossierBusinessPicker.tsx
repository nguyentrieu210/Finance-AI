import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Icon,Loading,BusinessCategory,ChoiceGroup,BusinessChoice,type IconName} from '../ui-kit';
import type {components,operations} from '../generated/api';
import {sessionApi,message,ApiError} from './sessionApi';
import {namViet2025} from './reference-packages/nam-viet-2025';
import {intakeCases,intakeGroup,intakeLabel,findIntakeReference,usableTypes,chooseIntake,intakeBody,type RuntimeChoice} from './draft-intake';
import {confirmDiscardChanges,useUnsavedChanges} from './useUnsavedChanges';
import {DocumentIntakePanel} from './DocumentIntakePanel';
import type {ConfirmedIntake} from './document-intake';

type D=components['schemas']['Dossier'];
type Scope=operations['getSessionScope']['responses'][200]['content']['application/json'];
type CreateBody=operations['createDossier']['requestBody']['content']['application/json'] & {type_id?:string};
type Choice={kind:D['kind'];reference?:string;type_id?:string};
const categories=[{kind:'ADVANCE',title:'Tạm ứng',icon:'wallet'},{kind:'SETTLEMENT',title:'Quyết toán',icon:'receipt'},{kind:'PAYMENT',title:'Thanh toán',icon:'truck'}] as const;
const paymentGroups=[['Thanh toán nhà cung cấp trong nước','Trong nước'],['Thanh toán nhà cung cấp nước ngoài','Nước ngoài'],['Thanh toán các khoản khác','Các khoản khác']] as const;
const icons:Record<D['kind'],IconName>={ADVANCE:'wallet',SETTLEMENT:'receipt',PAYMENT:'truck'};
const validKind=(kind:string):kind is D['kind']=>categories.some(c=>c.kind===kind);
export const categoryLabel=(kind:D['kind'])=>categories.find(c=>c.kind===kind)!.title;

/** The picker stays mounted while the information step is open. Opening it never writes data. */
export function useDossierBusinessPicker({initial='',current,currentReference,blocked,enabled=true,onCreated,onResume,onLeave}:{initial?:string;current?:D;currentReference:string;blocked:boolean;enabled?:boolean;onCreated:(dossier:D,reference?:string,source?:ConfirmedIntake)=>void;onResume:()=>void;onLeave:()=>void}){
 const [kind,setKind]=useState<D['kind']>(validKind(initial)?initial:'PAYMENT');
 const [reference,setReference]=useState(currentReference),[explicitType,setExplicitType]=useState(''),[category,setCategory]=useState<D['kind']|null>(new URLSearchParams(location.search).has('kind')&&validKind(initial)?initial:null);
 const [scope,setScope]=useState<Scope>(),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[uncertain,setUncertain]=useState(false);
 const [intakeStatus,setIntakeStatus]=useState('');
 const [catalog,setCatalog]=useState<{items:RuntimeChoice[];busy:boolean;error:string}>({items:[],busy:true,error:''});
 const pending=useRef<{key:string;body:CreateBody;reference?:string;source?:ConfirmedIntake}|null>(null),inflight=useRef(false);
 const confirmed=useRef<{id:string;reference?:string;type_id?:string}|undefined>(undefined);
 useUnsavedChanges(busy||uncertain,'Yêu cầu tạo hồ sơ đang chờ xác nhận. Nếu rời màn hình, bạn cần kiểm tra lại danh sách hồ sơ trước khi tạo tiếp. Bạn có muốn rời đi?');
 useEffect(()=>{
  if(!enabled)return;
  const c=new AbortController();
  fetch('/product-api/dossier-types/runtime',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:c.signal}).then(async r=>{if(!r.ok)throw new ApiError(r.status);const v=await r.json() as {items:RuntimeChoice[]};if(!Array.isArray(v.items))throw Error('Danh mục không hợp lệ.');if(!c.signal.aborted)setCatalog({items:v.items,busy:false,error:''})}).catch(e=>{if(!c.signal.aborted)setCatalog({items:[],busy:false,error:message(e)})});
  return()=>c.abort();
 },[enabled]);
 useEffect(()=>{
  if(!enabled)return;
  const c=new AbortController();
  sessionApi<Scope>('/v1/session/scope',{signal:c.signal}).then(({data})=>{if(!c.signal.aborted){setScope(data);if(!data.can_create_dossier)setErr('Bạn chưa được cấp quyền lập hồ sơ.')}}).catch(e=>{if(!c.signal.aborted)setErr(message(e))}).finally(()=>{if(!c.signal.aborted)setLoading(false)});
  return()=>c.abort();
 },[enabled]);
 useEffect(()=>{
  if(!current||pending.current)return;
  setKind(current.kind);setCategory(current.kind);setReference(currentReference);
  setExplicitType(!currentReference&&confirmed.current?.id===current.id?confirmed.current.type_id??'':'');
 },[current?.id,currentReference]);
 const available=usableTypes(catalog.items),selected=chooseIntake(kind,reference,catalog.items),typed=available.find(t=>t.id===(explicitType||selected.type_id)&&t.kind===kind);
 const guide=findIntakeReference(reference,kind),frozen=blocked||busy||uncertain||loading||!scope?.can_create_dossier;
 function isCurrent(choice:Choice){
  if(!current||choice.kind!==current.kind)return false;
  if(choice.reference)return choice.reference===currentReference;
  return !!choice.type_id&&confirmed.current?.id===current.id&&confirmed.current.type_id===choice.type_id;
 }
 async function save(choice?:Choice,source?:ConfirmedIntake){
  if(import.meta.env.VITE_DEV_READONLY==='true'||blocked||inflight.current||!scope?.company_id||!scope.can_create_dossier)return;
  if(!pending.current&&(catalog.busy||(!choice&&!reference&&!explicitType)))return;
  const next=choice??{kind,reference:guide?.code,type_id:typed?.id};
  if(!pending.current){
   if(!current&&!source&&intakeStatus&&!window.confirm('Tiếp tục chọn thủ công sẽ bỏ phần đọc tài liệu đang chuẩn bị. Bạn có muốn tiếp tục?'))return;
   if(isCurrent(next)){setErr('');onResume();return;}
   const unknownCustomType=current&&next.kind===current.kind&&!!next.type_id&&!next.reference&&confirmed.current?.id!==current.id;
   if(unknownCustomType){
    if(!window.confirm('Tạo hồ sơ mới cho nghiệp vụ này? Hồ sơ hiện tại vẫn được giữ trong danh sách; thông tin chưa lưu sẽ không được chuyển sang. Chọn Hủy để tiếp tục hồ sơ hiện tại.'))return;
   }else if(current&&!confirmDiscardChanges('Đổi nghiệp vụ sẽ mở hồ sơ mới. Thông tin chưa lưu trong hồ sơ hiện tại sẽ không được chuyển sang. Bạn có muốn tiếp tục?'))return;
  }
  inflight.current=true;setBusy(true);setErr('');
  const p=pending.current??{key:crypto.randomUUID(),body:intakeBody(scope.company_id,next.kind,next.type_id),reference:next.reference,source};pending.current=p;
  setKind(p.body.kind);setReference(p.reference??'');setExplicitType(p.reference?'':p.body.type_id??'');
  try{
   let data:D;
   if(p.body.type_id){const r=await fetch('/product-api/dossiers',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json','Idempotency-Key':p.key},body:JSON.stringify({kind:p.body.kind,type_id:p.body.type_id})});if(!r.ok)throw new ApiError(r.status);data=await r.json() as D}
   else data=(await sessionApi<D>('/v1/dossiers',{method:'POST',headers:{'Idempotency-Key':p.key},body:JSON.stringify(p.body)})).data;
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id)||data.status!=='DRAFT'||data.company_id!==scope.company_id||data.kind!==p.body.kind)throw Error('Biên nhận tạo hồ sơ chưa xác định.');
   confirmed.current={id:data.id,reference:p.reference,type_id:p.body.type_id};
   pending.current=null;setUncertain(false);onCreated(data,p.reference,p.source);
  }catch(e){const unknown=!(e instanceof ApiError)||e.status>=500||e.status===429;setUncertain(unknown);if(!unknown)pending.current=null;setErr(message(e)+(unknown?' — thử lại cùng yêu cầu.':''))}
  finally{inflight.current=false;setBusy(false)}
 }
 const chooseCase=(c:typeof intakeCases[number])=>{if(frozen||inflight.current)return;const next=chooseIntake(c.kind as D['kind'],c.code,catalog.items);void save({kind:c.kind as D['kind'],reference:c.code,type_id:next.type_id})};
 const caseChoices=(items:readonly typeof intakeCases[number][])=>items.map(c=><BusinessChoice key={c.code} title={c.name} description={(namViet2025.cases.find(v=>'NV-'+v[0].toUpperCase()===c.code)?.[6]??c.forms)+(!chooseIntake(c.kind as D['kind'],c.code,catalog.items).type_id?' · Có thể chuẩn bị; quy trình chính thức chưa được kích hoạt.':'')} icon={icons[c.kind as D['kind']]} selected={reference===c.code&&!explicitType} disabled={frozen} onSelect={()=>chooseCase(c)}/>);
 const body=<>
  {current&&<p className="nv-nv-footer-note">Chọn nghiệp vụ khác sẽ tạo hồ sơ mới. Hồ sơ {current.code} vẫn được giữ trong danh sách.</p>}
  {!current&&<DocumentIntakePanel legacyUpload={scope?.legacy_word_upload===true} disabled={frozen||catalog.busy||import.meta.env.VITE_DEV_READONLY==='true'} uncertain={uncertain} onStatus={setIntakeStatus} onConfirm={source=>{if(frozen||inflight.current)return;const c=intakeCases.find(c=>c.code===source.caseCode);if(!c)return;const next=chooseIntake(c.kind as D['kind'],c.code,catalog.items);void save({kind:c.kind as D['kind'],reference:c.code,type_id:next.type_id},source)}}/>}
  <div className="nv-business-categories" aria-label="Loại hồ sơ">
   {categories.map(c=><BusinessCategory key={c.kind} title={c.title} icon={c.icon} expanded={category===c.kind} disabled={frozen} onToggle={()=>{if(frozen||inflight.current)return;setCategory(category===c.kind?null:c.kind);setKind(c.kind);setReference('');setExplicitType('')}}>
    {catalog.busy?<Loading label="Đang tải danh mục…"/>:<>
     {c.kind==='PAYMENT'?paymentGroups.map(([title,group])=><ChoiceGroup key={group} title={title}>{caseChoices(intakeCases.filter(item=>item.kind==='PAYMENT'&&intakeGroup(item.code)===group))}</ChoiceGroup>):<ChoiceGroup title={'Trường hợp '+c.title.toLowerCase()}>{caseChoices(intakeCases.filter(item=>item.kind===c.kind))}</ChoiceGroup>}
     {available.some(t=>t.kind===c.kind&&!intakeCases.some(item=>item.code===t.code))&&<ChoiceGroup title="Nghiệp vụ khác">{available.filter(t=>t.kind===c.kind&&!intakeCases.some(item=>item.code===t.code)).map(t=><BusinessChoice key={t.id} title={t.name} description={t.code} icon={icons[t.kind]} selected={explicitType===t.id} disabled={frozen} onSelect={()=>{if(!frozen&&!inflight.current)void save({kind:t.kind,type_id:t.id})}}/>)}</ChoiceGroup>}
    </>}
   </BusinessCategory>)}
  </div>
  {catalog.error&&<Alert tone="warning">Chưa tải được danh mục đang áp dụng. Bạn có thể chuẩn bị hồ sơ; chưa thể xác nhận điều kiện gửi xử lý chính thức.</Alert>}
  {err&&<Alert tone="danger">{err}</Alert>}
 </>;
 const actions=<>
  <Button disabled={blocked||busy||uncertain} onClick={onLeave}>{current?'Về danh sách':'Quay lại'}</Button>
  <span className="nv-nv-footer-note">{current?'Tiếp tục hồ sơ đang nhập hoặc chọn nghiệp vụ khác ở trên.':'Chọn trường hợp cụ thể để mở phần nhập thông tin.'}</span>
  {current&&!pending.current?<Button variant="primary" disabled={blocked||busy||uncertain} onClick={()=>{setErr('');onResume()}}>Tiếp tục hồ sơ này <Icon name="arrowRight"/></Button>:<Button variant="primary" busy={busy} disabled={import.meta.env.VITE_DEV_READONLY==='true'||blocked||busy||loading||(!pending.current&&(catalog.busy||(!guide&&!typed)))||!scope?.can_create_dossier} onClick={()=>void save()}>{uncertain?'Thử lại':'Tiếp tục lập hồ sơ'} <Icon name="arrowRight"/></Button>}
 </>;
 return {body,actions,intakeStatus:current?'':intakeStatus,busy:busy||uncertain,uncertain,business:guide?intakeLabel(guide):typed?.name??(category?categoryLabel(category):'Chưa chọn nghiệp vụ'),company:scope?.company_name,status:uncertain?'Chưa xác nhận kết quả tạo':busy?'Đang tạo hồ sơ…':'Chưa tạo hồ sơ',detail:guide||typed?'Đã chọn; chờ xác nhận tạo hồ sơ':category?'Chọn trường hợp bên dưới':'Chọn loại hồ sơ'};
}
