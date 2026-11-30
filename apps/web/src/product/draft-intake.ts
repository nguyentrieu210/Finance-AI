import {namViet2025} from './reference-packages/nam-viet-2025.ts';
import {releasePackage} from './reference-packages/namviet-release-package.ts';
export type IntakeKind='PAYMENT'|'ADVANCE'|'SETTLEMENT';
export type RuntimeChoice={id:string;code:string;name:string;kind:IntakeKind;version:number;active:boolean;compatible:boolean};
export const intakeCases=releasePackage.cases;
export function intakeGroup(code:string){return namViet2025.cases.find(c=>'NV-'+c[0].toUpperCase()===code)?.[1]??'Khác'}
export function intakeLabel(c:typeof intakeCases[number]){const group=intakeGroup(c.code);return c.kind==='PAYMENT'&&group!=='Các khoản khác'?group+' – '+c.name:c.name}
export function findIntakeReference(code:string|null,kind?:IntakeKind){
 return intakeCases.find(c=>c.code===code&&(!kind||c.kind===kind));
}
export function usableTypes(items:RuntimeChoice[]){return items.filter(t=>t.active===true&&t.compatible===true)}
export function chooseIntake(kind:IntakeKind,reference:string,items:RuntimeChoice[]){
 const c=findIntakeReference(reference,kind);
 const type=c?usableTypes(items).find(t=>t.code===c.code&&t.kind===kind):undefined;
 return {kind,type_id:type?.id,reference_code:c?.code};
}
/** Only the current active server type is a persisted business classification.
 * The reference code is a UI hint for preparation, never part of the create request.
 */
export function intakeBody(company_id:string,kind:IntakeKind,type_id?:string){return {company_id,kind,...(type_id?{type_id}:{})}}
export function detailPath(id:string,reference?:string){return '/dossiers/'+encodeURIComponent(id)+(reference&&findIntakeReference(reference)?'?reference='+encodeURIComponent(reference):'')}
