import {RevisionForm} from '../features/workflow/RevisionForm';
export function SessionRevisionForm({dossierId,version,onSaved}:{dossierId:string;version:number;onSaved?:()=>void}){
 return <RevisionForm session dossierId={dossierId} version={version} onSaved={onSaved}/>;
}
