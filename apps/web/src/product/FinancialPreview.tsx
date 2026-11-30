import {Panel,Row,TableFrame} from '../ui-kit';
import {Input,Select,Field} from '../ui-kit';
import {useEffect,useRef,useState} from 'react';
import {Button} from './Controls';

type Op='estimate'|'travel'|'settlement'|'supplier';
type Row={id:string;values:Record<string,string>};
type Money={amount:string;currency:string};
type Result={preview_only:boolean;verified:boolean;result:Record<string,unknown>};
const operations:Record<Op,string>={estimate:'Dự trù tạm ứng',travel:'Công tác phí',settlement:'Quyết toán',supplier:'Thanh toán nhà cung cấp'};
const labels:Record<string,string>={total:'Tổng tiền',requested:'Đề nghị',not_requested:'Chưa đề nghị',issued:'Đã tạm ứng',prior_settled:'Đã quyết toán',confirmed_refund:'Đã xác nhận hoàn ứng',outstanding_before:'Dư nợ trước quyết toán',available_before:'Số dư khả dụng',selected:'Số chọn quyết toán',eligible:'Chi phí đủ điều kiện',applied:'Cấn trừ đề xuất',refund_due:'Cần hoàn ứng (chưa thực thu)',extra_due:'Cần chi thêm (chưa thực chi)',remaining_if_applied:'Dư nợ nếu cấn trừ được xác nhận',net:'Giá trị sau khấu trừ',contract_remaining:'Hạn mức hợp đồng còn lại',installment_remaining:'Hạn mức đợt còn lại',budget_remaining:'Ngân sách còn lại',payable_cap:'Giới hạn đề nghị',remaining_installment_if_reserved:'Hạn mức đợt nếu giữ chỗ',stage:'Giai đoạn'};
const newRow=():Row=>({id:crypto.randomUUID(),values:{}});
const fields={estimate:[['description','Nội dung'],['unit','Đơn vị'],['quantity','Số lượng'],['unit_price','Đơn giá']],travel:[['employee','Mã nhân viên mô phỏng'],['position','Mã chức vụ mô phỏng'],['starts','Từ ngày'],['ends','Đến ngày'],['days','Ngày đủ điều kiện'],['rate','Đơn giá/ngày'],['reference','Căn cứ đơn giá']],settlement:[['issued','Đã tạm ứng'],['settled','Đã quyết toán'],['refund','Đã xác nhận hoàn ứng'],['held','Đang giữ chỗ khác'],['selected','Đưa vào quyết toán']]};
const supplierFields=[['gross','Giá trị đủ điều kiện'],['discount','Chiết khấu riêng'],['retention','Giữ lại'],['withholding','Khấu trừ khác'],['offset','Cấn trừ ứng trước'],['available','Ứng trước khả dụng'],['requested','Đề nghị thanh toán']];
function PreviewField({label,value,onChange,type='text'}:{label:string;value:string;onChange:(v:string)=>void;type?:string}){
 return <Field label={label}><Input required maxLength={512} type={type} value={value} onChange={e=>onChange(e.target.value)}/></Field>
}
function display(v:unknown):string{
 if(v&&typeof v==='object'&&'amount' in v&&'currency' in v){const m=v as Money;return m.amount+' '+m.currency}
 return String(v??'');
}
export function FinancialPreview(){
 const [op,setOp]=useState<Op>('estimate'),[rows,setRows]=useState<Row[]>(()=>[newRow()]),[values,setValues]=useState<Record<string,string>>({}),[currency,setCurrency]=useState('VND'),[scale,setScale]=useState('0'),[rounding,setRounding]=useState('exact'),[mode,setMode]=useState('full'),[stage,setStage]=useState('before_delivery'),[allowExtra,setAllowExtra]=useState(false),[allowWithout,setAllowWithout]=useState(false),[result,setResult]=useState<Result>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const controller=useRef<AbortController|null>(null);
 useEffect(()=>()=>controller.current?.abort(),[]);
 function patch(key:string,value:string){setValues(v=>({...v,[key]:value}));setResult(undefined)}
 function rowPatch(id:string,key:string,value:string){setRows(v=>v.map(r=>r.id===id?{...r,values:{...r.values,[key]:value}}:r));setResult(undefined)}
 function changeOp(v:Op){setOp(v);setRows([newRow()]);setValues({});setResult(undefined);setError('');setAllowExtra(false);setAllowWithout(false);setMode('full')}
 function request(){
  const money=(v:string|undefined):Money=>({amount:v??'',currency});
  const policy={scale:Number(scale),rounding};
  if(op==='estimate')return {operation:op,currency,policy,requested:money(values.requested),lines:rows.map(r=>({id:r.id,description:r.values.description??'',value:r.values.kind==='fixed'?{kind:'fixed',amount:money(r.values.amount),explanation:r.values.explanation??''}:{kind:'quantity',unit:r.values.unit??'',quantity:r.values.quantity??'',unit_price:money(r.values.unit_price)}}))};
  if(op==='travel'){
   // Local synthetic identifiers only; no employee lookup or authorization.
   const people=new Map<string,string>(),positions=new Map<string,string>();
   const localId=(map:Map<string,string>,key:string)=>{if(!map.has(key))map.set(key,crypto.randomUUID());return map.get(key)};
   return {operation:op,currency,policy,lines:rows.map(r=>({id:r.id,employee_id:localId(people,(r.values.employee??'').trim().toUpperCase()),position_id:localId(positions,(r.values.position??'').trim().toUpperCase()),starts:r.values.starts??'',ends:r.values.ends??'',eligible_days:r.values.days??'',daily_rate:money(r.values.rate),rate_reference:r.values.reference??''}))}
  }
  if(op==='settlement')return {operation:op,currency,mode,eligible:money(values.eligible),allow_extra:allowExtra,allow_without_advance:allowWithout,advances:mode==='without_advance'?[]:rows.map(r=>({id:r.id,issued:money(r.values.issued),settled:money(r.values.settled),confirmed_refund:money(r.values.refund),reserved_elsewhere:money(r.values.held),selected:money(r.values.selected)}))};
  const limit=(k:string)=>({cap:money(values[k+'_cap']),confirmed_paid:money(values[k+'_paid']),outstanding_holds:money(values[k+'_held'])});
  return {operation:op,payment:{currency,stage,eligible_gross:money(values.gross),discount:money(values.discount),retention:money(values.retention),withholding:money(values.withholding),advance_offset:money(values.offset),advance_available:money(values.available),requested:money(values.requested),contract:limit('contract'),installment:limit('installment'),budget:limit('budget')}};
 }
 async function calculate(){
  if(controller.current)return;
  const c=new AbortController();controller.current=c;setBusy(true);setResult(undefined);setError('');
  try{
   const response=await fetch('/product-api/financial/preview',{method:'POST',signal:c.signal,credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(request())});
   if(!response.ok)throw Error(response.status===403?'Cần quyền người lập hồ sơ.':response.status===400?'Dữ liệu thiếu, trùng, vượt hạn mức hoặc không hợp lệ. Kiểm tra lại số tiền, kỳ hạn và đơn vị tiền.':'Không tính được ('+response.status+').');
   const data=await response.json() as Result;
   if(!data.preview_only||data.verified!==false)throw Error('Kết quả không phải bản tính thử.');
   if(!c.signal.aborted)setResult(data);
  }catch(e){if(!c.signal.aborted)setError((e as Error).message)}
  finally{if(controller.current===c){controller.current=null;if(!c.signal.aborted)setBusy(false)}}
 }
 const rowFields=(r:Row)=>op==='estimate'&&r.values.kind==='fixed'?[['description','Nội dung'],['amount','Thành tiền trọn gói'],['explanation','Giải trình']]:op==='supplier'?[]:fields[op];
 return <Panel className="space-y-2">
  <form onSubmit={e=>{e.preventDefault();void calculate()}} className="space-y-2">
   <fieldset disabled={busy} className="space-y-2">
    <Row className="flex-wrap"><label>Nghiệp vụ<Select value={op} onChange={e=>changeOp(e.target.value as Op)}>{Object.entries(operations).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label><label>Tiền tệ<Input required pattern="[A-Z]{3}" maxLength={3} value={currency} onChange={e=>{setCurrency(e.target.value.toUpperCase());setResult(undefined)}}/></label>
    {(op==='estimate'||op==='travel')&&<><label>Số chữ số thập phân<Input required type="number" min={0} max={8} value={scale} onChange={e=>{setScale(e.target.value);setResult(undefined)}}/></label><label>Làm tròn<Select value={rounding} onChange={e=>{setRounding(e.target.value);setResult(undefined)}}><option value="exact">Chính xác, từ chối mất độ chính xác</option><option value="toward_zero">Cắt về 0</option><option value="half_away_from_zero">Làm tròn nửa ra xa 0</option><option value="half_even">Làm tròn nửa về số chẵn</option></Select></label></>}
    </Row>
    {op==='estimate'&&<PreviewField label="Số đề nghị" value={values.requested??''} onChange={v=>patch('requested',v)}/>}
    {op==='settlement'&&<Row className="flex-wrap"><label>Phạm vi quyết toán<Select value={mode} onChange={e=>{setMode(e.target.value);setResult(undefined)}}><option value="full">Toàn phần</option><option value="partial">Từng phần</option><option value="without_advance">Không có tạm ứng</option></Select></label><PreviewField label="Tổng chi phí đủ điều kiện" value={values.eligible??''} onChange={v=>patch('eligible',v)}/><label><Input type="checkbox" checked={allowExtra} onChange={e=>{setAllowExtra(e.target.checked);setResult(undefined)}}/> Giả định cho phép chi thêm</label>{mode==='without_advance'&&<label><Input type="checkbox" checked={allowWithout} onChange={e=>{setAllowWithout(e.target.checked);setResult(undefined)}}/> Giả định chính sách cho phép không tạm ứng</label>}</Row>}
    {op!=='supplier'&&!(op==='settlement'&&mode==='without_advance')&&<><Row ><Button disabled={rows.length>=32&&op==='settlement'||rows.length>=100} onClick={()=>{setRows(v=>[...v,newRow()]);setResult(undefined)}}>＋ Dòng</Button></Row>{rows.map((r,i)=><Row key={r.id} className="flex-wrap border-b py-1"><strong>{i+1}</strong>{op==='estimate'&&<label>Cách tính<Select value={r.values.kind??'quantity'} onChange={e=>rowPatch(r.id,'kind',e.target.value)}><option value="quantity">Số lượng × đơn giá</option><option value="fixed">Trọn gói</option></Select></label>}{rowFields(r).map(([key,label])=><PreviewField key={key} label={label} value={r.values[key]??''} type={key==='starts'||key==='ends'?'date':'text'} onChange={v=>rowPatch(r.id,key,v)}/>)}<Button disabled={rows.length===1} onClick={()=>{setRows(v=>v.filter(x=>x.id!==r.id));setResult(undefined)}}>Xóa</Button></Row>)}</>}
    {op==='supplier'&&<><label>Giai đoạn<Select value={stage} onChange={e=>{setStage(e.target.value);setResult(undefined)}}><option value="before_delivery">Trước giao hàng</option><option value="after_delivery">Sau giao hàng</option></Select></label><Row className="flex-wrap">{supplierFields.map(([k,l])=><PreviewField key={k} label={l} value={values[k]??''} onChange={v=>patch(k,v)}/>)}</Row>{[['contract','Hợp đồng'],['installment','Đợt thanh toán'],['budget','Ngân sách']].map(([key,label])=><Row key={key} className="flex-wrap border-b py-1"><strong>{label}</strong>{[['cap','Hạn mức'],['paid','Đã sử dụng xác nhận'],['held','Đang giữ chỗ']].map(([k,l])=><PreviewField key={k} label={l} value={values[key+'_'+k]??''} onChange={v=>patch(key+'_'+k,v)}/>)}</Row>)}</>}
   </fieldset>
   <p>Tính thử với dữ liệu khai báo, không xác minh chứng từ, không giữ hạn mức, không ghi nhận thực chi.</p>
   <Button type="submit" variant="primary" disabled={busy}>{busy?'Đang tính…':'Tính thử'}</Button>
  </form>
  {error&&<p role="alert">{error}</p>}
  {result&&<TableFrame ><table><tbody>{Array.isArray(result.result.lines)&&(result.result.lines as {id:string;amount:Money}[]).map((line,i)=><tr key={line.id}><th>Thành tiền dòng {i+1}</th><td>{display(line.amount)}</td></tr>)}{Object.entries(result.result).filter(([k])=>k!=='lines').map(([key,v])=><tr key={key}><th>{labels[key]??key}</th><td>{display(v)}</td></tr>)}</tbody></table></TableFrame>}
 </Panel>
}
