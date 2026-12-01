import {RevisionForm,type RevisionFormState} from '../features/workflow/RevisionForm';
import type {ConfirmedIntake} from './document-intake';
export function SessionRevisionForm({dossierId,version,onSaved,onState,externalDisabled,saveTarget,readOnly,intakeSource}:{dossierId:string;version:number;onSaved?:()=>void;onState?:(state:RevisionFormState)=>void;externalDisabled?:boolean;saveTarget?:HTMLElement|null;readOnly?:boolean;intakeSource?:ConfirmedIntake}){
 return <RevisionForm session dossierId={dossierId} version={version} onSaved={onSaved} onState={onState} externalDisabled={externalDisabled} saveTarget={saveTarget} readOnly={readOnly} intakeSource={intakeSource} compact/>;
}
