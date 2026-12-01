import {useEffect,useRef,useState} from 'react';
import type {PointerEvent,KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {Button} from './primitives';
import {clampDrag,containsRect,moveRect,overlapsRect,toDisplayRect,toPdfRect} from '../product/signatureGeometry.mjs';
import type {Point,Rect,Viewport} from '../product/signatureGeometry.mjs';

export type LayoutSurface={target:HTMLDivElement;page:number;crop:Rect;viewport:Viewport};
const labels={
 signature:'Chữ ký',initials:'Ký nháy',full_name:'Họ tên',job_title:'Chức danh',
 signing_date:'Ngày ký',text:'Văn bản',checkbox:'Ô đánh dấu',stamp:'Con dấu',qr:'QR',read_only:'Chỉ đọc',
};
type Kind=keyof typeof labels;
type Field={id:number;page:number;rect:Rect;kind:Kind;participant:string;required:boolean};
type History={past:Field[][];current:Field[];future:Field[][]};
type Gesture={pointer:number;surface:LayoutSurface;start:Point;field?:Field;display?:Rect;resize?:boolean};
const MAX_FIELDS=512;
const initialHistory:History={past:[],current:[],future:[]};

export function SignatureLayoutDraft({surface}:{surface?:LayoutSurface}){
 const [enabled,setEnabled]=useState(false),[kind,setKind]=useState<Kind>('signature');
 const [participant,setParticipant]=useState('Người ký 1'),[required,setRequired]=useState(true);
 const [history,setHistory]=useState<History>(initialHistory),[selected,setSelected]=useState<number>();
 const [ghost,setGhost]=useState<{surface:LayoutSurface;rect:Rect}>();
 const gesture=useRef<Gesture|null>(null),nextId=useRef(1);
 useEffect(()=>{gesture.current=null;setGhost(undefined)},[surface]);
 const fields=history.current;
 const selectedField=fields.find(f=>f.id===selected);
 const pageFields=fields.filter(f=>f.page===surface?.page);
 const overlapCount=fields.reduce((n,f,i)=>n+fields.slice(0,i).filter(g=>f.page===g.page&&overlapsRect(f.rect,g.rect)).length,0);
 function change(update:(prev:Field[])=>Field[]){
  setHistory(h=>({past:[...h.past.slice(-39),h.current],current:update(h.current),future:[]}));
 }
 function undo(){setHistory(h=>h.past.length?{past:h.past.slice(0,-1),current:h.past[h.past.length-1],future:[h.current,...h.future]}:h)}
 function redo(){setHistory(h=>h.future.length?{past:[...h.past,h.current],current:h.future[0],future:h.future.slice(1)}:h)}
 function position(event:PointerEvent<HTMLDivElement>,s:LayoutSurface):Point{
  const box=event.currentTarget.getBoundingClientRect();
  return [(event.clientX-box.left)*s.viewport.width/Math.max(box.width,1),(event.clientY-box.top)*s.viewport.height/Math.max(box.height,1)];
 }
 function begin(event:PointerEvent<HTMLDivElement>){
  if(!surface||!enabled||event.button!==0||!event.isPrimary||gesture.current)return;
  const origin=event.target as HTMLElement;
  const node=origin.closest<HTMLElement>('[data-layout-field]');
  const field=node?pageFields.find(f=>f.id===Number(node.dataset.layoutField)):undefined;
  if(!field&&(!participant.trim()||participant.length>100||fields.length>=MAX_FIELDS))return;
  const display=field?toDisplayRect(surface.viewport,field.rect):null;
  if(field&&!display)return;
  event.preventDefault();
  event.currentTarget.focus();
  event.currentTarget.setPointerCapture(event.pointerId);
  setSelected(field?.id);
  gesture.current={pointer:event.pointerId,surface,start:position(event,surface),field,display:display??undefined,resize:!!origin.closest('[data-layout-resize]')};
 }
 function rectangle(event:PointerEvent<HTMLDivElement>,g:Gesture){
  const p=position(event,g.surface),v=g.surface.viewport;
  if(g.display&&g.resize){
   const [x,y,right,bottom]=g.display;
   const minWidth=Math.min(8,v.width-x),minHeight=Math.min(8,v.height-y);
   return [x,y,Math.max(x+minWidth,Math.min(v.width,right+p[0]-g.start[0])),Math.max(y+minHeight,Math.min(v.height,bottom+p[1]-g.start[1]))] as Rect;
  }
  return g.display?moveRect(g.display,p[0]-g.start[0],p[1]-g.start[1],v.width,v.height):clampDrag(g.start,p,v.width,v.height);
 }
 function move(event:PointerEvent<HTMLDivElement>){
  const g=gesture.current;if(!g||g.pointer!==event.pointerId||g.surface!==surface)return;
  const rect=rectangle(event,g);setGhost(rect?{surface:g.surface,rect}:undefined);
 }
 function finish(event:PointerEvent<HTMLDivElement>,cancel=false){
  const g=gesture.current;if(!g||g.pointer!==event.pointerId)return;
  gesture.current=null;setGhost(undefined);
  if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  if(cancel||!enabled||g.surface!==surface)return;
  const display=rectangle(event,g);
  const rect=display?toPdfRect(g.surface.viewport,display,g.surface.crop):null;
  if(!rect)return;
  if(g.field){
   if(rect.every((v,i)=>v===g.field!.rect[i]))return;
   change(old=>old.map(f=>f.id===g.field!.id?{...f,rect}:f));
  }else{
   const name=participant.trim();
   if(!name||name.length>100||fields.length>=MAX_FIELDS)return;
   const id=nextId.current++;
   change(old=>[...old,{id,page:g.surface.page,rect,kind,participant:name,required}]);
   setSelected(id);
  }
 }
 function addCentered(){
  if(!surface||!participant.trim()||participant.trim().length>100||fields.length>=MAX_FIELDS)return;
  const v=surface.viewport,w=Math.min(v.width*.35,160),h=Math.min(v.height*.12,50);
  const rect=toPdfRect(v,[(v.width-w)/2,(v.height-h)/2,(v.width+w)/2,(v.height+h)/2],surface.crop);
  if(!rect)return;
  const id=nextId.current++;
  change(old=>[...old,{id,page:surface.page,rect,kind,participant:participant.trim(),required}]);
  setSelected(id);
 }
 function applySelected(){
  const name=participant.trim();if(!selectedField||!name||name.length>100)return;
  change(old=>old.map(f=>f.id===selectedField.id?{...f,kind,participant:name,required}:f));
 }
 function remove(){if(selectedField){change(old=>old.filter(f=>f.id!==selectedField.id));setSelected(undefined)}}
 function onKeyDown(event:KeyboardEvent<HTMLDivElement>){
  if(event.target!==event.currentTarget||!surface||!selectedField||selectedField.page!==surface.page)return;
  if(event.key==='Delete'){event.preventDefault();remove();return}
  const step=event.shiftKey?10:1;
  const delta:Record<string,Point>={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]};
  if(!Object.hasOwn(delta,event.key))return;
  event.preventDefault();
  const display=toDisplayRect(surface.viewport,selectedField.rect);
  const moved=display&&moveRect(display,...delta[event.key],surface.viewport.width,surface.viewport.height);
  const rect=moved&&toPdfRect(surface.viewport,moved,surface.crop);
  if(rect)change(old=>old.map(f=>f.id===selectedField.id?{...f,rect}:f));
 }
 function reset(){gesture.current=null;setGhost(undefined);setSelected(undefined);setHistory(initialHistory);setEnabled(false)}
 function style(rect:Rect){return {left:rect[0],top:rect[1],width:rect[2]-rect[0],height:rect[3]-rect[1]}}
 return <div className="space-y-2">
  <div className="nv-row flex-wrap">
   <Button onClick={()=>{if(enabled){gesture.current=null;setGhost(undefined)}setEnabled(v=>!v)}} aria-pressed={enabled}>{enabled?'Ẩn bố trí':'Bố trí vị trí ký (nháp)'}</Button>
   {enabled&&<><Button disabled={!history.past.length} onClick={undo}>Hoàn tác</Button><Button disabled={!history.future.length} onClick={redo}>Làm lại</Button><Button onClick={reset}>Hủy bố trí nháp</Button></>}
  </div>
  {enabled&&<>
   <p role="status" className="text-xs">Bản nháp cục bộ, chưa lưu máy chủ. Không ký, không đóng dấu và không cấp quyền cho người ký. Bố trí mất khi đóng tài liệu.</p>
   <div className="nv-fields flex-wrap">
    <label>Trường<select value={kind} onChange={e=>setKind(e.target.value as Kind)}>{Object.entries(labels).map(([k,label])=><option value={k} key={k}>{label}</option>)}</select></label>
    <label>Vai trò dự kiến<input value={participant} maxLength={100} onChange={e=>setParticipant(e.target.value)}/></label>
    <label className="flex items-center gap-1"><input type="checkbox" checked={required} onChange={e=>setRequired(e.target.checked)}/>Bắt buộc</label>
    <Button disabled={!surface||!participant.trim()||fields.length>=MAX_FIELDS} onClick={addCentered}>Thêm giữa trang</Button>
    <Button disabled={!selectedField||!participant.trim()} onClick={applySelected}>Áp dụng thuộc tính cho trường đã chọn</Button>
    <Button disabled={!selectedField} onClick={remove}>Xóa trường đã chọn</Button>
   </div>
   <p className="text-xs">Kéo trên trang để tạo trường, kéo trường để di chuyển, kéo góc dưới phải để đổi kích thước. Dùng phím mũi tên khi đã chọn; Shift để dịch nhanh. {fields.length}/{MAX_FIELDS} trường.</p>
   {overlapCount>0&&<p role="alert">Có {overlapCount} cặp trường chồng lấn; cần kiểm tra lại trước khi lưu.</p>}
   {fields.length>0&&<div className="nv-table max-h-40 overflow-auto"><table><thead><tr><th>Trang</th><th>Trường</th><th>Vai trò dự kiến</th><th>Bắt buộc</th><th>Chọn</th></tr></thead><tbody>{fields.map(f=><tr key={f.id}><td>{f.page}</td><td>{labels[f.kind]}</td><td>{f.participant}</td><td>{f.required?'Có':'Không'}</td><td><Button aria-pressed={selected===f.id} onClick={()=>setSelected(f.id)}>Chọn</Button></td></tr>)}</tbody></table></div>}
  </>}
  {enabled&&surface&&createPortal(
   <div className="absolute inset-0 touch-none select-none cursor-crosshair" tabIndex={0} aria-label="Bố trí vị trí ký nháp trên trang PDF"
    onPointerDown={begin} onPointerMove={move} onPointerUp={e=>finish(e)} onPointerCancel={e=>finish(e,true)} onLostPointerCapture={e=>finish(e,true)} onKeyDown={onKeyDown}>
    {pageFields.map(f=>{
     if(!containsRect(surface.crop,f.rect))return null;
     const rect=toDisplayRect(surface.viewport,f.rect);if(!rect)return null;
     return <div key={f.id} data-layout-field={f.id} className={'absolute overflow-hidden border cursor-move text-xs text-slate-900 bg-sky-100/75 '+(selected===f.id?'border-blue-700 ring-2 ring-blue-500':'border-sky-600')} style={style(rect)} title={labels[f.kind]+' · '+f.participant}>{labels[f.kind]} · {f.participant}{f.required?' *':''}{selected===f.id&&<span data-layout-resize className="absolute right-0 bottom-0 w-3 h-3 bg-blue-700 cursor-nwse-resize" aria-hidden="true"/>}</div>
    })}
    {ghost&&ghost.surface===surface&&<div className="absolute pointer-events-none border-2 border-dashed border-blue-700 bg-blue-100/30" style={style(ghost.rect)}/>}
   </div>,surface.target)}
 </div>
}
