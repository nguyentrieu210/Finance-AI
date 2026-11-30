import {Row,TableFrame} from '../ui-kit';
import {Button,Input} from '../ui-kit';
import type {components} from '../generated/api';
import {requiredTransitions} from './workflowDefaults';
type T=components['schemas']['Transition'];
const guards=[...new Set(requiredTransitions.flatMap(t=>t.guard_refs))];
const key=(t:T)=>[t.command,t.from,t.to,t.role].join('/');
export function WorkflowEditor({value,onChange,disabled}:{value:string;onChange:(s:string)=>void;disabled:boolean}){
 let rows:T[]=requiredTransitions;try{if(value)rows=JSON.parse(value)}catch{return <p role="alert">Định nghĩa workflow không hợp lệ.</p>}
 const save=(v:T[])=>onChange(JSON.stringify(v));
 return <fieldset disabled={disabled} className="space-y-2"><Row ><Button type="button" onClick={()=>save(requiredTransitions)}>Nạp 11 bước chuẩn</Button><span>Không được bỏ bước hoặc điều kiện bắt buộc.</span></Row><TableFrame ><table><thead><tr><th>Thao tác</th><th>Luồng trạng thái</th><th>Vai trò</th><th>Điều kiện</th></tr></thead><tbody>{requiredTransitions.map(required=>{const row=rows.find(t=>key(t)===key(required))??required;return <tr key={key(required)}><td>{row.command}</td><td><strong>{row.from}</strong> → {row.to}</td><td>{row.role}</td><td><div className="flex flex-wrap gap-2">{guards.map(g=><label key={g} className="text-xs"><Input type="checkbox" checked={required.guard_refs.includes(g)||row.guard_refs.includes(g)} disabled={required.guard_refs.includes(g)} onChange={e=>{const next=requiredTransitions.map(t=>{const current=rows.find(r=>key(r)===key(t))??t;return key(t)===key(row)?{...current,guard_refs:[...new Set([...t.guard_refs,...current.guard_refs.filter(x=>x!==g),...(e.target.checked?[g]:[])])]}:current});save(next)}}/>{g}</label>)}</div></td></tr>})}</tbody></table></TableFrame></fieldset>
}
