import {useId,useState,type ReactNode,type ClipboardEvent,type InputHTMLAttributes} from 'react';
import {Button,Input,Toolbar,Alert,cx} from './primitives';

export function FilterBar({children,onReset,actions}:{children:ReactNode;onReset?:()=>void;actions?:ReactNode}){
 return <Toolbar className="nv-kit-filter"><div className="nv-kit-filter-fields">{children}</div><Toolbar>{onReset&&<Button onClick={onReset}>Xóa bộ lọc</Button>}{actions}</Toolbar></Toolbar>;
}
export function DatePicker(props:Omit<InputHTMLAttributes<HTMLInputElement>,'type'>){return <Input {...props} type="date"/>;}
export function FileUpload({onFiles,accept,disabled,multiple=false,maxBytes=25*1024*1024,label='Chọn chứng từ'}:{onFiles:(files:File[])=>void;accept?:string;disabled?:boolean;multiple?:boolean;maxBytes?:number;label?:string}){
 const id=useId(),[error,setError]=useState(''),[names,setNames]=useState<string[]>([]);
 function choose(files:File[]){if(disabled)return;setError('');if(files.some(f=>f.size===0||f.size>maxBytes)){setError('Tệp rỗng hoặc vượt giới hạn dung lượng.');setNames([]);onFiles([]);return}const selected=multiple?files:files.slice(0,1);setNames(selected.map(f=>f.name));onFiles(selected);}
 return <div className="nv-kit-upload" onDragOver={e=>{e.preventDefault()}} onDrop={e=>{e.preventDefault();choose(Array.from(e.dataTransfer.files))}}>
 <label htmlFor={id}>{label}</label><input id={id} type="file" accept={accept} multiple={multiple} disabled={disabled} onChange={e=>choose(Array.from(e.target.files??[]))}/><small>{names.length?names.join(', '):'Kéo thả hoặc chọn tệp · tối đa '+Math.floor(maxBytes/1048576)+' MiB/tệp'}</small>{error&&<Alert tone="danger">{error}</Alert>}</div>;
}
export type TreeItem={id:string;label:string;children?:TreeItem[]};
export function TreeView({nodes,selected,onSelect}:{nodes:TreeItem[];selected?:string;onSelect:(id:string)=>void}){
 const [closed,setClosed]=useState<Set<string>>(new Set());
 function branch(items:TreeItem[],parents:Set<string>,level:number):ReactNode{if(level>32)return null;return <ul className="nv-kit-tree-list">{items.filter(n=>!parents.has(n.id)).map(n=><li key={n.id}><Toolbar className="nv-kit-tree-row">{n.children?.length?<Button variant="icon" aria-label={(closed.has(n.id)?'Mở ':'Thu gọn ')+n.label} aria-expanded={!closed.has(n.id)} onClick={()=>setClosed(old=>{const next=new Set(old);if(next.has(n.id))next.delete(n.id);else next.add(n.id);return next})}>{closed.has(n.id)?'＋':'−'}</Button>:<span className="nv-kit-tree-indent"/>}<Button variant="ghost" aria-pressed={selected===n.id} onClick={()=>onSelect(n.id)}>{n.label}</Button></Toolbar>{n.children?.length&&!closed.has(n.id)?branch(n.children,new Set([...parents,n.id]),level+1):null}</li>)}</ul>}
 return <nav aria-label="Danh mục phân cấp" className="nv-kit-tree">{branch(nodes,new Set(),0)}</nav>;
}
export function SplitPanel({left,right,label='Thay đổi độ rộng hai khung'}:{left:ReactNode;right:ReactNode;label?:string}){
 const [width,setWidth]=useState(45);
 return <div className="nv-kit-split"><div className="nv-kit-split-left" style={{flexBasis:width+'%'}}>{left}</div><div className="nv-kit-split-divider"><input type="range" min={25} max={70} value={width} aria-label={label} onChange={e=>setWidth(Number(e.target.value))}/></div><div className="nv-kit-split-right">{right}</div></div>;
}
export type GridColumn={key:string;label:string;readonly?:boolean;decimal?:boolean;maxLength?:number};
export type GridRow={id:string;values:Record<string,string>};
export type CellPatch={id:string;key:string;value:string};
export function parseTsvPaste(text:string):string[][]{
 if(text.length>262144)throw Error('Dữ liệu dán quá lớn.');
 const lines=text.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n');
 if(lines.length>100)throw Error('Tối đa 100 dòng mỗi lần dán.');
 const cells=lines.map(s=>s.split('\t'));if(cells.some(r=>r.length>32))throw Error('Tối đa 32 cột mỗi lần dán.');return cells;
}
export function EditableGrid({columns,rows,onPatch,onAdd,onRemove,disabled,maxRows=100,minRows=1}:{columns:GridColumn[];rows:GridRow[];onPatch:(changes:CellPatch[])=>void;onAdd?:()=>void;onRemove?:(id:string)=>void;disabled?:boolean;maxRows?:number;minRows?:number}){
 const [error,setError]=useState('');
 function paste(e:ClipboardEvent<HTMLInputElement>,ri:number,ci:number){const text=e.clipboardData.getData('text/plain');if(!/[\t\r\n]/.test(text))return;e.preventDefault();setError('');if(disabled)return;
 try{const matrix=parseTsvPaste(text),changes:CellPatch[]=[];matrix.forEach((r,y)=>r.forEach((value,x)=>{const row=rows[ri+y],col=columns[ci+x];if(!row||!col||col.readonly)throw Error('Vùng dán vượt bảng hoặc có cột chỉ đọc.');if(value.length>(col.maxLength??256))throw Error('Giá trị vượt giới hạn ký tự.');changes.push({id:row.id,key:col.key,value})}));onPatch(changes)}catch(e){setError((e as Error).message)}}
 return <div className="nv-kit-grid">{error&&<Alert tone="danger">{error}</Alert>}<div className="nv-table"><table><thead><tr><th scope="col">STT</th>{columns.map(c=><th scope="col" key={c.key}>{c.label}</th>)}{onRemove&&<th scope="col">Thao tác</th>}</tr></thead><tbody>{rows.map((r,i)=><tr key={r.id}><td>{i+1}</td>{columns.map((c,j)=><td key={c.key}>{c.readonly?<span>{r.values[c.key]??'—'}</span>:<Input aria-label={'Dòng '+(i+1)+' '+c.label} inputMode={c.decimal?'decimal':'text'} maxLength={c.maxLength??256} disabled={disabled} value={r.values[c.key]??''} onPaste={e=>paste(e,i,j)} onChange={e=>{setError('');onPatch([{id:r.id,key:c.key,value:e.target.value}])}}/>}</td>)}{onRemove&&<td><Button disabled={disabled||rows.length<=minRows} onClick={()=>onRemove(r.id)}>Xóa</Button></td>}</tr>)}</tbody></table></div><Toolbar>{onAdd&&<Button disabled={disabled||rows.length>=maxRows} onClick={onAdd}>＋ Thêm dòng</Button>}<small className="text-muted">Dán nhiều ô từ Excel · không tự tính tiền ở trình duyệt</small></Toolbar></div>;
}
