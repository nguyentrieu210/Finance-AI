import test from 'node:test';
import assert from 'node:assert/strict';
import {toPdfRect,toDisplayRect,clampDrag,moveRect,containsRect,overlapsRect,validRect} from '../src/product/signatureGeometry.mjs';

// Deterministic affine fixture for a non-zero CropBox at all four rotations.
// This verifies geometry functions, not the actual PDF.js browser worker.
function viewport(rotation, zoom) {
  const w=600,h=800,x0=10,y0=20;
  return {
    width:(rotation%180?h:w)*zoom,height:(rotation%180?w:h)*zoom,
    convertToViewportPoint(x,y) {
      const u=x-x0,v=h-(y-y0);
      const p=rotation===0?[u,v]:rotation===90?[h-v,u]:rotation===180?[w-u,h-v]:[v,w-u];
      return p.map(n=>n*zoom);
    },
    convertToPdfPoint(x,y) {
      x/=zoom;y/=zoom;
      const [u,v]=rotation===0?[x,y]:rotation===90?[y,h-x]:rotation===180?[w-x,h-y]:[w-y,x];
      return [u+x0,h-v+y0];
    }
  };
}
const crop=[10000,20000,610000,820000], field=[70000,100000,190000,260000];
test('canonical field roundtrips through zoom, CropBox and four rotations',()=>{
  for(const r of [0,90,180,270]) for(const z of [.5,1,2.5]){
    const v=viewport(r,z);
    assert.deepEqual(toPdfRect(v,toDisplayRect(v,field),crop),field);
  }
});
test('drag clamps to visible page and rejects undersized rectangle',()=>{
  assert.deepEqual(clampDrag([30,40],[-20,200],100,100),[0,40,30,100]);
  assert.equal(clampDrag([1,1],[3,2],100,100),null);
  assert.equal(clampDrag([NaN,1],[30,30],100,100),null);
  assert.equal(toPdfRect(viewport(0,1),[-1,0,10,10],crop),null);
});
test('move preserves size and clamps at page bounds',()=>{
  assert.deepEqual(moveRect([10,10,30,40],-50,500,100,100),[0,70,20,100]);
  assert.equal(moveRect([10,10,130,40],0,0,100,100),null);
});
test('overlap excludes touching boundaries; invalid and outside fields fail',()=>{
  assert.equal(overlapsRect([0,0,10,10],[10,0,20,10]),false);
  assert.equal(overlapsRect([0,0,10,10],[9,0,20,10]),true);
  assert.equal(containsRect(crop,[-1,0,30,30]),false);
  assert.equal(validRect([0,0,0,10]),false);
  assert.equal(validRect([0,0,1.2,10]),false);
});
