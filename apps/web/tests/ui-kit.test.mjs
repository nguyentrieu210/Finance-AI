import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const read=p=>readFileSync(new URL('../src/'+p,import.meta.url),'utf8');
test('one theme and responsive density tokens',()=>{
 const theme=read('ui-kit/theme.css'),work=read('ui-kit/workspace.css'),legacy=read('style.css');
 assert.match(theme,/@theme inline/);assert.match(theme,/--spacing:4px/);assert.match(theme,/--nv-control-height:32px/);assert.match(theme,/--nv-control-height:40px/);
 assert.match(theme,/\[data-theme="dark"\]/);assert.match(work,/@reference "\.\/theme.css"/);assert.match(legacy,/@scope \(\.shell\)/);
 assert.doesNotMatch(read('ui-kit/controls.css'),/--nv-control-primary:#/);
});
test('shared primitives preserve safe native control behavior',()=>{
 const p=read('ui-kit/primitives.tsx');
 for(const name of ['Button','Input','Select','Textarea','Checkbox','Field','Panel','Toolbar','Stack','Badge','Alert','EmptyState','Loading','DataTable','Pagination','Dialog'])assert.match(p,new RegExp('export function '+name+'\\b'));
 assert.match(p,/type='button'/);assert.match(p,/disabled=\{disabled\|\|busy\}/);assert.match(p,/showModal\(\)/);assert.match(p,/scope="col"/);
 assert.match(read('product/Controls.tsx'),/export \{Button\} from '\.\.\/ui-kit'/);
});
test('authenticated showcase has no business API mutations',()=>{
 const s=read('ui-kit/Showcase.tsx');assert.doesNotMatch(s,/\bfetch\(|sessionApi\(|\/v1\/|\/product-api\//);
 assert.match(read('product/Workspace.tsx'),/path==='\/admin\/ui-kit'\?<Showcase\/>/);
 assert.match(read('product/routes.ts'),/path==='\/admin\/ui-kit'/);
});
test('ERP kit uses atomic bounded paste and preserves financial decimal strings',()=>{
 const s=read('ui-kit/erp.tsx');
 for(const name of ['EditableGrid','TreeView','DatePicker','FileUpload','FilterBar','SplitPanel'])assert.match(s,new RegExp('export function '+name+'\\b'));
 assert.match(s,/262144/);assert.match(s,/lines.length>100/);assert.match(s,/col.readonly/);assert.match(s,/onPatch\(changes\)/);
 assert.doesNotMatch(s,/parseFloat\(/);
 assert.match(read('product/TableDesigner.tsx'),/<EditableGrid/);
 assert.match(read('product/DocumentPage.tsx'),/<FileUpload/);
});
test('workspace high-level components are reusable and retain verified document boundary',()=>{
 const s=read('ui-kit/layout.tsx')+read('ui-kit/datagrid.tsx');
 for(const name of ['Sidebar','Header','NavLink','Tabs','Menu','FormLayout','DataGrid','DocumentViewer'])assert.match(s,new RegExp('export function '+name+'\\b'));
 assert.match(s,/ArrowRight/);assert.match(s,/aria-sort/);assert.match(s,/blob:'\+window.location.origin/);assert.match(s,/sandbox=""/);
 assert.match(read('product/Workspace.tsx'),/<Sidebar groups=\{visibleMenu\}/);assert.match(read('product/Workspace.tsx'),/<Header open=/);
 assert.match(read('product/OrganizationAdmin.tsx'),/<Tabs label=/);
 assert.match(read('product/DossierPages.tsx'),/<DataGrid preferenceKey=/);assert.match(read('product/DossierPages.tsx'),/<Menu label="Thao tác nghiệp vụ khác"/);
 const preview=read('product/VerifiedPreview.tsx');assert.match(preview,/crypto.subtle.digest\('SHA-256'/);assert.match(preview,/URL.revokeObjectURL/);assert.match(preview,/<DocumentViewer/);
});
test('advanced grid preferences are display-only and bounded',()=>{
 const s=read('ui-kit/datagrid.tsx');
 assert.match(s,/Math.max\(80,Math.min\(600/);assert.match(s,/setPointerCapture/);
 assert.match(s,/localStorage.setItem\(storageKey,JSON.stringify\(prefs\)\)/);
 assert.match(s,/setSelected\(new Set\(\)\)/);assert.match(s,/aria-selected/);
 assert.doesNotMatch(s,/fetch\(|sessionApi\(/);
 assert.match(read('product/DossierPages.tsx'),/preferenceScope/);
 assert.match(read('product/components.css'),/ui-kit\/controls.css/);
 assert.match(read('ui-kit/icons.tsx'),/stroke="currentColor"/);
});
test('workspace chrome and component geometry have a single stylesheet entry',()=>{
 const main=read('main.tsx'),workspace=read('product/Workspace.tsx'),css=read('ui-kit/workspace.css'),kit=read('ui-kit/kit.css');
 const order=['theme.css','workspace.css','controls.css','kit.css'].map(f=>main.indexOf("import './ui-kit/"+f+"'"));
 assert.ok(order.every(i=>i>=0));assert.deepEqual(order,[...order].sort((a,b)=>a-b));
 assert.doesNotMatch(workspace,/import ['"][^'"]+\.css['"]/);
 assert.equal((css.match(/(?:^|\n)\.nv-top\{/g)||[]).length,1);
 assert.doesNotMatch(css,/\.nv-fields\s*\{/);
 assert.match(kit,/\.nv-fields\.nv-kit-form-3\{grid-template-columns:repeat\(3/);
});
