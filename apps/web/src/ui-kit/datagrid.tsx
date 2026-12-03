import {useReactTable,getCoreRowModel,getSortedRowModel,type ColumnDef} from '@tanstack/react-table';
import {useVirtualizer} from '@tanstack/react-virtual';
import {useEffect,useState,useRef,type CSSProperties,type PointerEvent,type ReactNode} from 'react';
import {Button,Input,Toolbar,EmptyState,Loading,cx,type Column} from './primitives';
import {Icon} from './icons';
export type DataGridColumn<T>=Column<T>&{sortValue?:(row:T)=>string;searchValue?:(row:T)=>string;width?:number};
type Preferences={widths:Record<string,number>;pinned:string;hidden:string[]};
const defaults=():Preferences=>({widths:{},pinned:'',hidden:[]});
const clamp=(n:number)=>Math.max(80,Math.min(600,Math.round(n)));
const normalize=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d').toLowerCase();
function readPrefs(key:string):Preferences{try{const p=JSON.parse(localStorage.getItem(key)??'null');if(!p||typeof p!=='object')return defaults();return {widths:Object.fromEntries(Object.entries(p.widths??{}).filter(([,v])=>typeof v==='number'&&Number.isFinite(v)).map(([k,v])=>[k,clamp(v as number)])),pinned:typeof p.pinned==='string'?p.pinned:'',hidden:Array.isArray(p.hidden)?p.hidden.filter((x:unknown)=>typeof x==='string'):[]}}catch{return defaults()}}
export function DataGrid<T>(props:{rows:T[];columns:DataGridColumn<T>[];rowKey:(row:T)=>string;busy?:boolean;empty?:string;searchable?:boolean;searchPlaceholder?:string;preferenceKey?:string;selectable?:boolean;filters?:ReactNode;actions?:ReactNode}){
 // A different account/table gets an independent component and preference state.
 return <Grid key={props.preferenceKey??'ephemeral'} {...props}/>;
}
function Grid<T>({rows,columns,rowKey,busy=false,empty='Chưa có dữ liệu',searchable=true,searchPlaceholder="Tìm trong trang hiện tại…",preferenceKey,selectable=false,filters,actions}:{rows:T[];columns:DataGridColumn<T>[];rowKey:(row:T)=>string;busy?:boolean;empty?:string;searchable?:boolean;searchPlaceholder?:string;preferenceKey?:string;selectable?:boolean;filters?:ReactNode;actions?:ReactNode}){
 const storageKey=preferenceKey?'nv.grid.v1.'+preferenceKey:'';
 const [prefs,setPrefs]=useState<Preferences>(()=>storageKey?readPrefs(storageKey):defaults()),[search,setSearch]=useState(''),[sort,setSort]=useState<{key:string;direction:1|-1}>(),[settings,setSettings]=useState(false),[selected,setSelected]=useState<Set<string>>(new Set());
 const drag=useRef<{key:string;x:number;width:number}|null>(null);
 useEffect(()=>{if(storageKey)try{localStorage.setItem(storageKey,JSON.stringify(prefs))}catch{}},[prefs,storageKey]);
 const rowIds=JSON.stringify(rows.map(rowKey));
 useEffect(()=>{setSelected(new Set())},[rowIds]);
 const visible=columns.filter(c=>!prefs.hidden.includes(c.key));
 const active=visible.length?visible:columns;
 const ordered=[...active.filter(c=>c.key===prefs.pinned),...active.filter(c=>c.key!==prefs.pinned)];
 const filtered=rows.filter(r=>!search.trim()||columns.some(c=>c.searchValue&&normalize(c.searchValue(r)).includes(normalize(search.trim()))));
 const defs:ColumnDef<T>[] = columns.map(c=>({id:c.key,accessorFn:c.sortValue??(()=>''),enableSorting:!!c.sortValue,sortingFn:(a,b)=>c.sortValue!(a.original).localeCompare(c.sortValue!(b.original),'vi',{numeric:true})}));
 const table=useReactTable({data:filtered,columns:defs,getRowId:rowKey,state:{sorting:sort?[{id:sort.key,desc:sort.direction===-1}]:[]},getCoreRowModel:getCoreRowModel(),getSortedRowModel:getSortedRowModel(),autoResetPageIndex:false});
 const displayed=table.getRowModel().rows.map(r=>r.original);
 const currentIds=displayed.map(rowKey),count=currentIds.filter(id=>selected.has(id)).length;
 const width=(c:DataGridColumn<T>)=>clamp(prefs.widths[c.key]??c.width??150);
 const frame=useRef<HTMLDivElement>(null);
 const [available,setAvailable]=useState(0);
 // The server paginates the common case. Window only exceptional long pages;
 // the underlying model and selection still refer to every filtered row.
 const virtualized=displayed.length>100;
 const virtual=useVirtualizer({count:displayed.length,getScrollElement:()=>frame.current,estimateSize:()=>32,overscan:8,enabled:virtualized,getItemKey:index=>rowKey(displayed[index])});
 const virtualRows=virtual.getVirtualItems();
 const rendered=virtualized?virtualRows.map(v=>({row:displayed[v.index],index:v.index})):displayed.map((row,index)=>({row,index}));
 const padStart=virtualized?(virtualRows[0]?.start??0):0;
 const padEnd=virtualized?Math.max(0,virtual.getTotalSize()-(virtualRows.at(-1)?.end??0)):0;
 useEffect(()=>{const el=frame.current;if(!el)return;const update=()=>setAvailable(el.clientWidth);update();const observer=new ResizeObserver(update);observer.observe(el);return()=>observer.disconnect()},[]);
 const selectionWidth=selectable?36:0;
 const minimumWidth=ordered.length*80+selectionWidth;
 const tableWidth=Math.max(available,minimumWidth);
 const remaining=Math.max(0,tableWidth-minimumWidth);
 const totalWeight=ordered.reduce((n,c)=>n+width(c),0)||1;
 let allocated=selectionWidth;
 const sizes=Object.fromEntries(ordered.map((c,i)=>{const size=i===ordered.length-1?tableWidth-allocated:80+Math.floor(remaining*width(c)/totalWeight);allocated+=size;return [c.key,size]}));
 const cellStyle=(c:DataGridColumn<T>):CSSProperties=>c.key===prefs.pinned?{position:'sticky',left:selectionWidth}:{};
 function resize(key:string,n:number){setPrefs(p=>({...p,widths:{...p.widths,[key]:clamp(n)}}))}
 function pointerDown(e:PointerEvent<HTMLDivElement>,c:DataGridColumn<T>){e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);drag.current={key:c.key,x:e.clientX,width:width(c)}}
 function pointerMove(e:PointerEvent<HTMLDivElement>){const d=drag.current;if(d)resize(d.key,d.width+e.clientX-d.x)}
 function toggle(id:string,checked:boolean){setSelected(old=>{const next=new Set(old);if(checked)next.add(id);else next.delete(id);return next})}
 return <div className="nv-kit-datagrid" aria-busy={busy}><Toolbar className="nv-grid-toolbar">{filters&&<div className="nv-grid-filters">{filters}</div>}{searchable&&<div className="nv-grid-search"><Icon name="search" size={15}/><Input aria-label="Lọc dữ liệu trang hiện tại" placeholder={searchPlaceholder} value={search} onChange={e=>{setSearch(e.target.value);setSelected(new Set())}}/>{search&&<Button variant="ghost" aria-label="Xóa tìm kiếm" onClick={()=>{setSearch("");setSelected(new Set())}}><Icon name="close" size={14}/></Button>}</div>}<small className="nv-grid-count text-muted">{displayed.length}/{rows.length} dòng trên trang{selectable?' · Đã chọn '+count:''}</small><Button aria-expanded={settings} onClick={()=>setSettings(v=>!v)}><Icon name="columns"/> Cột</Button>{actions&&<div className="nv-grid-actions">{actions}</div>}</Toolbar>
 {settings&&<div className="nv-grid-settings"><Toolbar><strong>Cấu hình hiển thị</strong><Button onClick={()=>setPrefs(defaults())}>Khôi phục mặc định</Button></Toolbar>{columns.map(c=><Toolbar key={c.key}><label className="nv-grid-check"><input type="checkbox" checked={active.some(a=>a.key===c.key)} disabled={active.length===1&&active[0].key===c.key} onChange={e=>setPrefs(p=>({...p,hidden:e.target.checked?p.hidden.filter(k=>k!==c.key):[...p.hidden,c.key],pinned:!e.target.checked&&p.pinned===c.key?'':p.pinned}))}/>{c.label}</label><Button aria-label={'Ghim '+String(c.label)} aria-pressed={prefs.pinned===c.key} disabled={!active.some(a=>a.key===c.key)} onClick={()=>setPrefs(p=>({...p,pinned:p.pinned===c.key?'':c.key}))}><Icon name="pin"/>{prefs.pinned===c.key?'Bỏ ghim':'Ghim'}</Button><small>{width(c)} px</small></Toolbar>)}</div>}
 <div ref={frame} className={cx("nv-table nv-grid-scroll",virtualized&&"nv-grid-virtualized")}><table aria-rowcount={displayed.length+1} className="nv-grid-fixed" style={{width:tableWidth,minWidth:minimumWidth}}><colgroup>{selectable&&<col style={{width:36}}/>}{ordered.map(c=><col key={c.key} style={{width:sizes[c.key]}}/>)}</colgroup><thead><tr>{selectable&&<th className="nv-grid-select" scope="col"><input type="checkbox" aria-label="Chọn mọi dòng đang hiển thị" checked={currentIds.length>0&&count===currentIds.length} ref={el=>{if(el)el.indeterminate=count>0&&count<currentIds.length}} disabled={busy||!currentIds.length} onChange={e=>setSelected(e.target.checked?new Set(currentIds):new Set())}/></th>}{ordered.map(c=><th scope="col" key={c.key} style={cellStyle(c)} aria-sort={c.sortValue?(sort?.key===c.key?(sort.direction===1?'ascending':'descending'):'none'):undefined} className={cx(c.key===prefs.pinned&&'nv-grid-pinned',c.align==='right'&&'text-right',c.align==='center'&&'text-center')}>{c.sortValue?<Button variant="ghost" onClick={()=>setSort(old=>({key:c.key,direction:old?.key===c.key&&old.direction===1?-1:1}))}>{c.label}{sort?.key===c.key?(sort.direction===1?' ↑':' ↓'):' ↕'}</Button>:c.label}<div className="nv-grid-resizer" role="separator" tabIndex={0} aria-label={'Độ rộng '+String(c.label)} aria-orientation="vertical" aria-valuemin={80} aria-valuemax={600} aria-valuenow={width(c)} onPointerDown={e=>pointerDown(e,c)} onPointerMove={pointerMove} onPointerUp={()=>{drag.current=null}} onLostPointerCapture={()=>{drag.current=null}} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();resize(c.key,width(c)+(e.key==='ArrowRight'?10:-10))}}}/></th>)}</tr></thead><tbody>{busy?<tr><td colSpan={ordered.length+Number(selectable)}><Loading/></td></tr>:displayed.length?<>{padStart>0&&<tr aria-hidden="true"><td colSpan={ordered.length+Number(selectable)} style={{height:padStart,padding:0,border:0}}/></tr>}{rendered.map(({row:r,index})=><tr key={rowKey(r)} data-index={index} ref={virtualized?virtual.measureElement:undefined} aria-rowindex={index+2} aria-selected={selectable?selected.has(rowKey(r)):undefined}>{selectable&&<td className="nv-grid-select"><input type="checkbox" aria-label={'Chọn dòng '+rowKey(r)} checked={selected.has(rowKey(r))} onChange={e=>toggle(rowKey(r),e.target.checked)}/></td>}{ordered.map(c=><td key={c.key} style={cellStyle(c)} className={cx(c.key===prefs.pinned&&'nv-grid-pinned',c.align==='right'&&'text-right',c.align==='center'&&'text-center')}>{c.cell(r)}</td>)}</tr>)}{padEnd>0&&<tr aria-hidden="true"><td colSpan={ordered.length+Number(selectable)} style={{height:padEnd,padding:0,border:0}}/></tr>}</>:<tr><td colSpan={ordered.length+Number(selectable)}><EmptyState title={empty}/></td></tr>}</tbody></table></div></div>;
}
