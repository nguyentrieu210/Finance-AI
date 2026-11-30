import {useEffect,useRef,type ReactNode} from 'react';
import {NavLink} from './layout';
import {Icon,type IconName} from './icons';
import {cx} from './primitives';
export type RouteTab={to:string;label:string;icon?:IconName};
export function RouteTabs({items,active,label,onNavigate}:{items:RouteTab[];active:string;label:string;onNavigate:(to:string)=>void}){
 const ref=useRef<HTMLElement>(null);
 useEffect(()=>{const el=ref.current?.querySelector('[aria-current=page]') as HTMLElement|undefined;if(el&&ref.current){const r=ref.current.getBoundingClientRect(),a=el.getBoundingClientRect();if(a.left<r.left||a.right>r.right)ref.current.scrollLeft+=a.left-r.left-8}},[active]);
 return <nav ref={ref} className="nv-route-tabs" aria-label={label}>{items.map(t=><NavLink key={t.to} to={t.to} current={active===t.to} onNavigate={onNavigate} className={cx('nv-route-tab',active===t.to&&'nv-route-tab-active')}>{t.icon&&<Icon name={t.icon}/>}{t.label}</NavLink>)}</nav>;
}
export function PageHeading({title,description,icon='file',actions}:{title:string;description:string;icon?:IconName;actions?:ReactNode}){
 return <div className="nv-page-heading"><span className="nv-page-heading-icon"><Icon name={icon} size={22}/></span><div className="nv-page-heading-copy"><h1>{title}</h1><p>{description}</p></div>{actions&&<div className="nv-page-heading-actions">{actions}</div>}</div>;
}
