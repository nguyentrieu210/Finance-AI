export class ApiError extends Error {
 constructor(public readonly status:number){super(({400:'Thông tin không hợp lệ',401:'Phiên đăng nhập hết hạn',403:'Bạn chưa được cấp quyền thao tác',404:'Không tìm thấy hoặc không thuộc phạm vi',409:'Dữ liệu đã thay đổi hoặc yêu cầu xung đột',422:'Chưa đáp ứng điều kiện nghiệp vụ',429:'Quá nhiều yêu cầu',503:'Dịch vụ chưa sẵn sàng'} as Record<number,string>)[status]??'Lỗi dịch vụ ('+status+')');}
}
export async function sessionApi<T>(path:string,init:RequestInit={}):Promise<{data:T;version:string|null}>{
 if(!/^\/v1\/[a-z][a-z0-9-]*(?:\/|\?|$)/.test(path))throw Error('Đường dẫn API không hợp lệ');
 const headers=new Headers(init.headers);headers.delete('Authorization');headers.set('Accept','application/json');if(init.body)headers.set('Content-Type','application/json');
 const response=await fetch(path,{...init,headers,credentials:'same-origin',cache:'no-store',redirect:'error'});
 if(!response.ok)throw new ApiError(response.status);
 return {data:await response.json() as T,version:response.headers.get('Finance-Version')};
}
export const message=(e:unknown)=>e instanceof Error?e.message:'Không kết nối được dịch vụ';
export const query=(path:string,params:Record<string,string|undefined>)=>{const q=new URLSearchParams();for(const [k,v] of Object.entries(params))if(v)q.set(k,v);return path+(q.size?'?'+q:'')};
