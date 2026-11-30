import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
const src=fileURLToPath(new URL('../src/',import.meta.url));
// Explicitly bounded exceptions for specialized login, account, and shell controls.
// Ordinary business screens may not create native controls or duplicate common layouts.
const exceptions={
 'product/AccountMenu.tsx':{'button:nv-account-trigger':1,'input:':1,'button:nv-account-logout':1,'button:nv-profile-action':2},
 'product/Login.tsx':{'button:nv-theme-btn':1,'button:nv-login-submit':1},
 'product/Workspace.tsx':{'button:nv-collapse-btn':1,'button:nv-search-btn':1,'button:nv-theme-btn':1,'input:':1}
};
const cssAllowed=new Set(['account.css','login.css','organization.css','components.css','workspace.css']);
const common=new Set(['Button','Input','Select','Textarea','Checkbox','Field','Panel','Row','TableFrame','Toolbar','Stack','Badge','Alert','EmptyState','Loading','DataTable','Pagination','Dialog','ChoiceButton','EditableGrid','TreeView','DatePicker','FileUpload','FilterBar','SplitPanel','Sidebar','Header','NavLink','Tabs','Menu','FormLayout','DataGrid','DocumentViewer','Icon']);
export function inspectUi(name,source){
 const errors=[],counts={},sf=ts.createSourceFile(name,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const error=(n,why)=>errors.push(name+':'+(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line+1)+' '+why);
 function walk(n){
  if((ts.isFunctionDeclaration(n)||ts.isVariableDeclaration(n)||ts.isClassDeclaration(n))&&n.name&&ts.isIdentifier(n.name)&&common.has(n.name.text))error(n,'Duplicate shared component '+n.name.text);
  if(ts.isJsxOpeningElement(n)||ts.isJsxSelfClosingElement(n)){
   const tag=n.tagName.getText(sf),attrs=n.attributes.properties;
   const attr=key=>attrs.find(a=>ts.isJsxAttribute(a)&&a.name.getText(sf)===key);
   const c=attr('className')?.initializer,cls=c&&ts.isStringLiteral(c)?c.text:'',classes=cls.split(/\s+/);
   if(['button','input','select','textarea'].includes(tag)){
    const key=tag+':'+cls;counts[key]=(counts[key]??0)+1;
    if(counts[key]>(exceptions[name]?.[key]??0))error(n,'Use UI Kit instead of native '+tag+' ('+cls+')');
   }
   if(tag==='section'&&classes.includes('nv-card')&&classes.includes('nv-panel'))error(n,'Use Panel');
   if(tag==='div'&&classes.includes('nv-row'))error(n,'Use Row');
   if(tag==='div'&&cls==='nv-table')error(n,'Use TableFrame');
   if(attr('style'))error(n,'Use shared token or layout class, not inline style');
  }
  ts.forEachChild(n,walk)
 }
 walk(sf);return errors;
}
export function checkUi(){
 const issues=[],files=[];
 function scan(dir){for(const d of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,d.name);if(d.isDirectory())scan(p);else if(d.name.endsWith('.tsx'))files.push(p);else if(d.name.endsWith('.css')&&!cssAllowed.has(d.name))issues.push('Unapproved feature stylesheet: '+path.relative(src,p))}}
 scan(path.join(src,'product'));files.push(path.join(src,'features/workflow/RevisionForm.tsx'));
 for(const p of files)issues.push(...inspectUi(path.relative(src,p).split(path.sep).join('/'),fs.readFileSync(p,'utf8')));
 return {issues,files:files.length};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const {issues,files}=checkUi();if(issues.length){console.error(issues.join('\n'));process.exitCode=1}else console.log('UI architecture PASS: '+files+' product/shared files');
}
