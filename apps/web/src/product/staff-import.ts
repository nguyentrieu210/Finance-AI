// Clipboard import: no network, no implicit rights. Header selected by user.
export type ImportedStaff={line:number;email:string;name:string;department:string;issue:string};
const normalized=(v:string)=>v.trim().toLowerCase();
const emailOk=(v:string)=>v.length<=254&&/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/.test(v)&&!v.includes('..');
export function parseStaffImport(source:string,emailCol:number,nameCol:number,deptCol:number,existing:readonly string[]):ImportedStaff[]{
 if(source.length>262144||source.includes('\0'))throw Error('Dữ liệu quá lớn hoặc không hợp lệ.');
 const lines=source.replace(/^\uFEFF/,'').split(/\r?\n/);
 if(lines.length>1001)throw Error('Tối đa 1.000 dòng mỗi lượt.');
 if(!Number.isInteger(emailCol)||emailCol<0||emailCol>63||![nameCol,deptCol].every(n=>Number.isInteger(n)&&n>=-1&&n<=63))throw Error('Chọn cột email hợp lệ.');
 const known=new Set(existing.map(normalized));const seen=new Set<string>();
 return lines.flatMap((line,i)=>{
  if(!line.trim())return [];
  const cols=line.split('\t');const email=normalized(cols[emailCol]??'');
  if(['email','e-mail','địa chỉ email'].includes(email))return [];
  const name=(cols[nameCol]??'').trim(),department=(cols[deptCol]??'').trim();
  const issue=!emailOk(email)?'Email không hợp lệ':known.has(email)?'Đã có trong danh mục':seen.has(email)?'Trùng trong bảng':name.length>200||department.length>200?'Tên / đơn vị quá dài':'';
  if(emailOk(email))seen.add(email);
  return [{line:i+1,email,name,department,issue}];
 });
}
