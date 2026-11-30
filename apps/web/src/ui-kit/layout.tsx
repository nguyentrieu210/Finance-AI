import {useEffect,useId,useRef,useState,type ReactNode,type HTMLAttributes,type KeyboardEvent} from 'react';
import {Button,Toolbar,EmptyState,Loading,Alert,cx} from './primitives';
import {Icon,NavigationIcon} from './icons';
export type NavGroup=readonly [string,readonly (readonly [string,string,string])[]];
export function NavLink({to,children,className,label,current,onNavigate}:{to:string;children:ReactNode;className?:string;label?:string;current?:boolean;onNavigate:(to:string)=>void}){
 return <a href={to} className={className} title={label} aria-label={label} aria-current={current?'page':undefined} onClick={e=>{if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey&&e.button===0){e.preventDefault();onNavigate(to)}}}>{children}</a>;
}
export function Sidebar({groups,location,open,brand,footer,onNavigate,onClose,isActive}:{groups:readonly NavGroup[];location:string;open:boolean;brand:ReactNode;footer:ReactNode;onNavigate:(to:string)=>void;onClose:()=>void;isActive?:(to:string)=>boolean}){
 useEffect(()=>{if(!open)return;const close=(e:globalThis.KeyboardEvent)=>{if(e.key==='Escape')onClose()};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close)},[open,onClose]);
 return <>{open&&<button className="nv-kit-sidebar-backdrop" aria-label="Đóng menu" onClick={onClose}/>}<aside id="nv-workspace-sidebar" className={cx('nv-sidebar',open&&'nv-open')}><div className="nv-brand-header">{brand}</div><nav aria-label="Điều hướng">{groups.map(([group,items])=><div className="nv-group" key={group}><small>{group}</small>{items.map(([to,name,icon])=>{const active=isActive?isActive(to):location===to;return <NavLink key={to} to={to} label={name} current={active} className={cx('nv-nav',active&&'selected')} onNavigate={onNavigate}><span aria-hidden="true"><NavigationIcon symbol={icon}/></span><span className="nv-nav-label">{name}</span></NavLink>})}</div>)}</nav><div className="nv-sidebar-foot">{footer}</div></aside></>;
}
export function Header({left,center,right,open,onMenu}:{left:ReactNode;center:ReactNode;right:ReactNode;open:boolean;onMenu:()=>void}){
 return <header className="nv-top"><button type="button" className="nv-mobile" onClick={onMenu} aria-label="Mở menu" aria-expanded={open} aria-controls="nv-workspace-sidebar"><Icon name="menu" size={20}/></button><div className="nv-top-left">{left}</div>{center}<div className="nv-top-right">{right}</div></header>;
}
export function FormLayout({columns=2,className,...props}:HTMLAttributes<HTMLDivElement>&{columns?:1|2|3}){return <div {...props} className={cx('nv-fields','nv-kit-form-'+columns,className)}/>;}
export function Tabs<T extends string>({items,value,onChange,label}:{items:readonly {id:T;label:string;disabled?:boolean}[];value:T;onChange:(id:T)=>void;label:string}){
 const refs=useRef<Record<string,HTMLButtonElement|null>>({});
 function key(e:KeyboardEvent<HTMLButtonElement>,i:number){const enabled=items.filter(t=>!t.disabled);if(!enabled.length)return;const current=enabled.findIndex(t=>t.id===items[i].id);let next:number;if(e.key==='ArrowRight')next=(current+1)%enabled.length;else if(e.key==='ArrowLeft')next=(current+enabled.length-1)%enabled.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=enabled.length-1;else return;e.preventDefault();onChange(enabled[next].id);refs.current[enabled[next].id]?.focus()}
 return <div className="nv-kit-tabs nv-org-tabs" role="tablist" aria-label={label}>{items.map((t,i)=><Button key={t.id} ref={el=>{refs.current[t.id]=el}} variant="tab" role="tab" aria-selected={value===t.id} tabIndex={value===t.id?0:-1} disabled={t.disabled} onKeyDown={e=>key(e,i)} onClick={()=>onChange(t.id)}>{t.label}</Button>)}</div>;
}
export type MenuEntry={id:string;label:string;action:()=>void;disabled?:boolean};
export function Menu({label,items}:{label:string;items:MenuEntry[]}){
 const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),id=useId();
 useEffect(()=>{if(!open)return;const handle=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false)};document.addEventListener('pointerdown',handle);return()=>document.removeEventListener('pointerdown',handle)},[open]);
 return <div ref={root} className="nv-kit-menu" onKeyDown={e=>{if(e.key==='Escape'){setOpen(false);trigger.current?.focus()}}}><Button ref={trigger} aria-expanded={open} aria-controls={id} onClick={()=>setOpen(v=>!v)}>{label} ▾</Button>{open&&<div className="nv-kit-menu-pop" id={id}>{items.map(t=><Button key={t.id} disabled={t.disabled} variant="ghost" onClick={()=>{setOpen(false);t.action();trigger.current?.focus()}}>{t.label}</Button>)}</div>}</div>;
}
/** Presentation only. Caller must verify bytes and own/revoke object URL. Never embeds external URLs. */
export function DocumentViewer({url,mime,title='Tài liệu đã xác minh',page=1,busy,error,onClose,pdfContent}:{url:string;mime:string;title?:string;page?:number;busy?:boolean;error?:string;onClose:()=>void;pdfContent?:ReactNode}){
 const safe=url.startsWith('blob:'+window.location.origin+'/');
 const [zoom,setZoom]=useState(100);
 useEffect(()=>setZoom(100),[url]);
 return <section className="nv-kit-viewer" aria-label={title}><Toolbar className="justify-between"><strong>{title}</strong><Toolbar>{safe&&mime.startsWith('image/')&&<><Button aria-label="Thu nhỏ ảnh" disabled={zoom<=50} onClick={()=>setZoom(v=>Math.max(50,v-25))}>−</Button><span>{zoom}%</span><Button aria-label="Phóng to ảnh" disabled={zoom>=200} onClick={()=>setZoom(v=>Math.min(200,v+25))}>＋</Button></>}{safe&&<a href={url} download="finance-verified-document">Tải bản đã kiểm tra hash</a>}<Button onClick={onClose}>Đóng xem trước</Button></Toolbar></Toolbar>{busy?<Loading label="Đang đọc và kiểm tra SHA-256…"/>:error?<Alert tone="danger">{error}</Alert>:url&&!safe?<Alert tone="danger">Đường dẫn tài liệu không hợp lệ.</Alert>:safe?<><p>SHA-256 khớp biên nhận. {page>0?'Trang '+page:''}</p><div className="nv-kit-viewer-content">{mime==='application/pdf'?(pdfContent??<iframe title="PDF đã xác minh" sandbox="" referrerPolicy="no-referrer" src={url+'#page='+Math.max(1,page)}/>):['image/png','image/jpeg'].includes(mime)?<img src={url} alt="Tài liệu gốc đã xác minh" style={{width:zoom+'%',maxWidth:'none'}}/>:<p>Định dạng này chỉ hỗ trợ tải xuống an toàn, không chạy nội dung trong trình duyệt.</p>}</div></>:<EmptyState title="Chưa có tài liệu"/>}</section>;
}
