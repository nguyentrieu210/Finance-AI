import type {ReactNode} from 'react';
import {Panel,Toolbar,Button,EmptyState,cx} from './primitives';
import {Icon,type IconName} from './icons';
export type DashboardTone='brand'|'warning'|'success'|'neutral'|'info';
const format=(v:number)=>v.toLocaleString('vi-VN');
export function DashboardHero({title,subtitle,actions,icon="dashboard"}:{title:string;subtitle:string;actions?:ReactNode;icon?:IconName}){
 return <div className="nv-dash-titlebar nv-dash-hero"><div className="nv-dash-hero-copy"><span className="nv-dash-hero-icon"><Icon name={icon} size={28}/></span><div><h1>{title}</h1><p>{subtitle}</p></div></div>{actions&&<Toolbar>{actions}</Toolbar>}</div>;
}
export function KpiCard({label,value,subtitle,icon,tone='brand'}:{label:string;value:string;subtitle:string;icon:IconName;tone?:DashboardTone}){
 return <Panel className={cx('nv-dash-kpi','nv-dash-tone-'+tone)}><span className="nv-dash-kpi-icon"><Icon name={icon} size={25}/></span><div className="nv-dash-kpi-body"><span>{label}</span><strong>{value}</strong><small>{subtitle}</small></div></Panel>;
}
export function DashboardSection({title,icon,action,children,className}:{title:string;icon:IconName;action?:ReactNode;children:ReactNode;className?:string}){
 return <Panel className={cx('nv-dash-section',className)}><Toolbar className="nv-dash-section-head"><h2><Icon name={icon} size={20}/>{title}</h2>{action}</Toolbar>{children}</Panel>;
}
export function DashboardLink({children,onClick}:{children:ReactNode;onClick:()=>void}){return <Button variant="ghost" className="nv-dash-link" onClick={onClick}>{children}<Icon name="arrowRight" size={14}/></Button>}
export type ChartPart={label:string;value:number;tone:DashboardTone};
export function StatusDonut({parts,total}:{parts:ChartPart[];total:number}){
 const sum=parts.reduce((n,p)=>n+p.value,0);
 if(sum!==total)return <EmptyState title="Chưa đủ dữ liệu phân bố"/>;
 let offset=0;
 const slices=parts.filter(p=>p.value>0).map(p=>{const start=offset;offset+=p.value/Math.max(total,1)*100;return 'var(--nv-chart-'+p.tone+') '+start+'% '+offset+'%'});
 return <div className="nv-dash-donut-layout"><div className="nv-dash-donut" role="img" aria-label={'Tổng '+format(total)+' hồ sơ; '+parts.map(p=>p.label+': '+format(p.value)).join(', ')} style={{background:total?'conic-gradient('+slices.join(',')+')':'var(--nv-border)'}}><div><strong>{format(total)}</strong><small>Tổng hồ sơ</small></div></div><div className="nv-dash-legend">{parts.map(p=><div key={p.label} className={'nv-dash-tone-'+p.tone}><i/><span>{p.label}</span><b>{format(p.value)}</b><small>{total?Math.round(p.value*100/total):0}%</small></div>)}</div></div>;
}
export function ActivityBars({points}:{points:{label:string;value:number}[]}){
 const max=Math.max(1,...points.map(p=>p.value));
 const scale=Math.max(2,Math.ceil(max/2)*2);
 return <div className="nv-dash-chart" role="img" aria-label={points.map(p=>p.label+': '+p.value).join('; ')}><div className="nv-dash-axis"><span>{scale}</span><span>{scale/2}</span><span>0</span></div><div className="nv-dash-bars">{points.map(p=><div key={p.label} className="nv-dash-bar-column"><div className="nv-dash-bar-track"><span className="nv-dash-bar" style={{height:(p.value/scale*100)+'%'}} title={p.label+': '+p.value}>{p.value>0&&<b>{p.value}</b>}</span></div><small>{p.label}</small></div>)}</div></div>;
}
export function MetricBars({items,total}:{items:ChartPart[];total:number}){
 return <div className="nv-dash-metric-list">{items.map(p=><div className={'nv-dash-metric-row nv-dash-tone-'+p.tone} key={p.label}><span>{p.label}</span><div className="nv-dash-track" role="meter" aria-label={p.label} aria-valuemin={0} aria-valuemax={Math.max(1,total)} aria-valuenow={Math.min(total,p.value)}><i style={{width:(total?Math.min(100,p.value*100/total):0)+'%'}}/></div><b>{format(p.value)} / {format(total)}</b></div>)}</div>;
}
