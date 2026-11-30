import {RevisionForm,type RevisionFormState} from '../features/workflow/RevisionForm';
export function SessionRevisionForm({dossierId,version,onSaved,onState,externalDisabled,saveTarget,readOnly}:{dossierId:string;version:number;onSaved?:()=>void;onState?:(state:RevisionFormState)=>void;externalDisabled?:boolean;saveTarget?:HTMLElement|null;readOnly?:boolean}){
 return <RevisionForm session dossierId={dossierId} version={version} onSaved={onSaved} onState={onState} externalDisabled={externalDisabled} saveTarget={saveTarget} readOnly={readOnly} compact/>;
}
