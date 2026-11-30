import {useRef,useState} from 'react';
import {Alert,Button,Dialog,Icon,Select,Panel,Row} from '../ui-kit';
import type {SessionScope} from './navigation';
import {useFinanceCommand} from './useFinanceCommand';
import {navigate} from './DossierPages';
import type {components} from '../generated/api';
/** Use an ordinary authorized draft as an intake container; never manufacture a policy or approval. */
export function ConfigurationSource({scope}:{scope:SessionScope}){
 const [open,setOpen]=useState(false),[kind,setKind]=useState<components['schemas']['Dossier']['kind']>('PAYMENT'),[source,setSource]=useState('POLICY_SOURCE');
 const cmd=useFinanceCommand(),pending=useRef<{company_id:string;kind:typeof kind}|undefined>(undefined);
 async function create(){
  const body=pending.current??{company_id:scope.company_id,kind};pending.current=body;
  const r=await cmd.send<components['schemas']['Dossier']>('/v1/dossiers',body);
  if(r&&r.data.status==='DRAFT'&&r.data.company_id===scope.company_id){pending.current=undefined;setOpen(false);navigate('/dossiers/'+encodeURIComponent(r.data.id)+'/documents?source='+source)}
  else if(r)pending.current=undefined;
 }
 const permitted=scope.roles.includes('POLICY_ADMIN')&&scope.roles.includes('REQUESTER')&&scope.can_create_dossier;
 if(!scope.roles.includes('POLICY_ADMIN'))return null;
 return <Panel><Row><strong>Tài liệu nguồn</strong><Button variant="primary" disabled={!permitted||import.meta.env.VITE_DEV_READONLY==='true'} onClick={()=>{pending.current=undefined;setOpen(true)}}><Icon name="filePlus"/>Tạo hồ sơ nguồn</Button></Row>{!permitted&&<Alert tone="warning">Cần đồng thời quyền quản trị chính sách và quyền lập hồ sơ để người soạn chính sách tải nguồn của mình.</Alert>}
 <Dialog title="Tạo hồ sơ lưu tài liệu nguồn" open={open} size="wide" onClose={()=>{if(!cmd.busy&&!cmd.uncertain)setOpen(false)}}>
 <Alert tone="info">Tạo một hồ sơ nháp thực để tải tài liệu, quét an toàn và đọc bằng chứng. Không ban hành chính sách, không trình thanh toán.</Alert>
 {cmd.error&&<Alert tone="danger">{cmd.error}</Alert>}
 <fieldset className="nv-fields" disabled={cmd.busy||cmd.uncertain}><label>Nghiệp vụ<Select value={kind} onChange={e=>setKind(e.target.value as typeof kind)}><option value="PAYMENT">Thanh toán</option><option value="ADVANCE">Tạm ứng</option><option value="SETTLEMENT">Quyết toán</option></Select></label><label>Loại tài liệu<Select value={source} onChange={e=>setSource(e.target.value)}><option value="POLICY_SOURCE">Quy trình / quy chế đã ban hành</option><option value="TEMPLATE_SOURCE">Mẫu Word / Excel</option></Select></label></fieldset>
 <Row><Button disabled={cmd.busy||cmd.uncertain} onClick={()=>setOpen(false)}>Đóng</Button><Button variant="primary" disabled={!permitted||cmd.busy} onClick={()=>void create()}>{cmd.uncertain?'Thử lại đúng yêu cầu':'Tạo nháp và tải tài liệu'}</Button></Row>
 </Dialog></Panel>;
}
