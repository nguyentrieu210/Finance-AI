import test from 'node:test';
import assert from 'node:assert/strict';
import {intakeCases,findIntakeReference,usableTypes,chooseIntake,intakeBody,detailPath} from '../src/product/draft-intake.ts';
test('19 source cases support draft preparation without assigning an unissued type',()=>{
 assert.equal(intakeCases.length,19);
 for(const c of intakeCases){
  const choice=chooseIntake(c.kind,c.code,[]);
  assert.equal(choice.reference_code,c.code);
  assert.equal(choice.type_id,undefined);
  assert.deepEqual(intakeBody('company',c.kind,choice.type_id),{company_id:'company',kind:c.kind});
 }
});
test('only compatible active server type can be pinned',()=>{
 const c=intakeCases[0],t={id:'t',code:c.code,kind:c.kind,active:true,compatible:true};
 assert.equal(chooseIntake(c.kind,c.code,[t]).type_id,'t');
 for(const bad of [{active:false},{compatible:false},{kind:'ADVANCE'}])assert.equal(chooseIntake(c.kind,c.code,[{...t,...bad}]).type_id,undefined);
 assert.equal(usableTypes([{...t,active:false}]).length,0);
 assert.equal(findIntakeReference(c.code,'ADVANCE'),undefined);
});
test('reference is navigation-only, never an asserted server classification',()=>{
 assert.equal(detailPath('a',intakeCases[0].code),'/dossiers/a?reference='+encodeURIComponent(intakeCases[0].code));
 assert.equal(detailPath('a','https://example.org'),'/dossiers/a');
 assert.deepEqual(intakeBody('company','PAYMENT','t'),{company_id:'company',kind:'PAYMENT',type_id:'t'});
});
