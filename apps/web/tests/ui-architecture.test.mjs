import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkUi,inspectUi} from '../scripts/check-ui.mjs';
test('product and shared revision form comply with canonical UI architecture',()=>{const r=checkUi();assert.deepEqual(r.issues,[]);assert.ok(r.files>=30)});
test('guard rejects new raw controls, duplicate components and layout/CSS shortcuts',()=>{
 const errors=inspectUi('product/NewScreen.tsx','function Button(){return <button/>} function Page(){return <section className="nv-card nv-panel"><div className="nv-row"><input style={{color:"red"}}/></div><div className="nv-table"/></section>}');
 for(const part of ['Duplicate shared component','native button','native input','Use Panel','Use Row','Use TableFrame','inline style'])assert.ok(errors.some(e=>e.includes(part)),part);
});
