import {navigate} from './DossierPages';
import {nv2025Drafts} from './reference-packages/nam-viet-2025-drafts';
import {useState} from 'react';
import {Button,Panel,Row,Dialog,DataTable,Badge,Alert,Tabs,Icon} from '../ui-kit';
import {namViet2025 as source} from './reference-packages/nam-viet-2025';
const tabs=[{id:'cases',label:'19 trường hợp'},{id:'rules',label:'Quy định chung'},{id:'flow',label:'Luồng phê duyệt'}] as const;
type Tab=typeof tabs[number]['id'];
export function NamVietReference({canConfigure=false}:{canConfigure?:boolean}){
 const [open,setOpen]=useState(false),[tab,setTab]=useState<Tab>('cases');
 return <Panel><Row><strong>Quy trình Tạm ứng – Thanh toán · {source.code}</strong><Badge>Tham chiếu · chưa ban hành trên hệ thống</Badge><Button onClick={()=>setOpen(true)}><Icon name="file"/>Xem quy trình 2025</Button></Row>
 <Dialog open={open} onClose={()=>setOpen(false)} title="Quy trình Nam Việt · hiệu lực theo văn bản 01/08/2025" size="wide" footer={<Button onClick={()=>setOpen(false)}>Đóng</Button>}>
 <Alert tone="info">Dữ liệu tham chiếu theo TCKT/QT-01, soát xét 01. Các mục tóm tắt không thay thế bản gốc và chưa kích hoạt quy tắc. Số lượng, bản gốc/scan, điều kiện và ô hợp nhất cần đối chiếu Phụ lục 01.</Alert>
 <Tabs items={tabs} value={tab} onChange={setTab} label="Quy trình Nam Việt 2025"/>
 {tab==='cases'&&<DataTable rows={[...source.cases]} rowKey={r=>r[0]} columns={[{key:'code',label:'Mục PL01',cell:r=>r[0]},{key:'name',label:'Nghiệp vụ',cell:r=>r[1]+' · '+r[2]},{key:'form',label:'Mẫu',cell:r=>r[4]},{key:'sla',label:'Ngày làm việc',cell:r=>r[5]},{key:'docs',label:'Hồ sơ tham chiếu',cell:r=>r[6]},{key:'row',label:'Dòng PL01',cell:r=>r[3]},...(canConfigure?[{key:'configure',label:'Thao tác',cell:(r:typeof source.cases[number])=><Button onClick={()=>{const draft=nv2025Drafts.find(d=>d.source===r[0]);if(draft)navigate('/admin/dossier-types?preset='+encodeURIComponent(draft.code))}}>Nạp nháp</Button>}]:[])]}/>}
 {tab==='rules'&&<DataTable rows={[...source.rules]} rowKey={r=>r[0]+r[1]} columns={[{key:'ref',label:'Căn cứ',cell:r=>r[0]},{key:'rule',label:'Quy định',cell:r=>r[1]},{key:'content',label:'Nội dung',cell:r=>r[2]}]}/>}
 {tab==='flow'&&<ol className="nv-reference-stages">{source.stages.map((s,i)=><li key={s}><span>{i+1}</span>{s}</li>)}</ol>}
 </Dialog></Panel>
}
