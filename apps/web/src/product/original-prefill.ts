import type {DraftData} from './draft-intake-document.ts';
export type DraftPrefill={values:Record<string,string>;rows:DraftData['rows']};
/** Copy only fields with equivalent meaning into available source slots.
 * Never infer a signatory, settlement balance, tax, bank account or official document number.
 */
export function prefillOriginalDraft(code:string,slots:Readonly<Record<string,unknown>>,data?:DraftPrefill){
 const out:Record<string,string>={};if(!data)return out;
 const v=data.values;
 const copy=(key:string,value:string|undefined)=>{if(Object.hasOwn(slots,key)&&value?.trim()&&value.trim().length<=512)out[key]=value.trim()};
 for(const k of ['requester','department','purpose','document_date'])copy(k,v[k]);
 if(v.currency==='VND')copy('requested',v.requested);
 if(v.method==='Chuyển khoản')for(const k of ['beneficiary','account_number','bank'])copy(k,v[k]);
 if(code==='DNTT')copy('deadline',v.deadline);
 if(code==='DNTU')copy('settle_by',v.deadline);
 if(/^\d{4}-\d{2}-\d{2}$/.test(v.document_date??'')){
  const [y,m,d]=v.document_date.split('-');copy('date_day',d);copy('date_month',m);copy('date_year',y);
 }
 if(code==='M05'||code==='M06')for(const [i,r] of data.rows.slice(0,6).entries()){
  copy('rows.'+i+'.item',r.description);copy('rows.'+i+'.quantity',r.quantity);
  if(v.currency==='VND'){copy('rows.'+i+'.unit_price',r.unit_price);if(code==='M06')copy('rows.'+i+'.amount',r.amount)}
 }
 return out;
}

/** Explicit re-sync replaces mapped fields (including cleared values), while
 * retaining manually entered nonmapped fields such as document number. */
export function refreshOriginalDraft(code:string,slots:Readonly<Record<string,unknown>>,prior:Record<string,string>,data?:DraftPrefill){
 const mapped=new Set(['requester','department','purpose','document_date','requested','beneficiary','account_number','bank','date_day','date_month','date_year']);
 if(code==='DNTT')mapped.add('deadline');
 if(code==='DNTU')mapped.add('settle_by');
 if(code==='M05'||code==='M06')for(let i=0;i<6;i++)for(const k of ['item','quantity','unit_price',...(code==='M06'?['amount']:[])])mapped.add('rows.'+i+'.'+k);
 return {...Object.fromEntries(Object.entries(prior).filter(([key])=>Object.hasOwn(slots,key)&&!mapped.has(key))),...prefillOriginalDraft(code,slots,data)};
}
