import { useEffect, useRef, useState } from 'react';
import type { components } from '../../generated/api';
type Template = components['schemas']['Template'];

export function TemplateRegistry() {
  const [token, setToken] = useState('');
  const [connected, setConnected] = useState(false);
  const [policy, setPolicy] = useState('00000000-0000-0000-0000-000000001900');
  const [document, setDocument] = useState('00000000-0000-0000-0000-000000001a02');
  const [name, setName] = useState('');
  const [format,setFormat]=useState<'PDF'|'DOCX'|'XLSX'>('DOCX');
  const [selected,setSelected]=useState<Template>();
  const [reason,setReason]=useState('');
  const [uncertain,setUncertain]=useState(false);
  const pending=useRef<{key:string;path:string;body:string;version?:string}|null>(null);
  const [items, setItems] = useState<Template[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Chưa kết nối PolicyAdmin.');
  const credential = useRef('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => { abort.current?.abort(); credential.current = ''; }, []);

  async function api(path: string, options: RequestInit = {}) {
    const controller = new AbortController();
    abort.current = controller;
    return fetch(path, {
      ...options,
      headers: { ...options.headers, Authorization: 'Bearer ' + credential.current },
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
  }

  async function list() {
    if (!credential.current || busy) return;
    setBusy(true);
    try {
      const response = await api('/v1/templates?limit=20');
      if (!response.ok) throw new Error(String(response.status));
      const page = await response.json() as { items: Template[] };
      setItems(page.items);
      setConnected(true);
      setStatus('Đã tải template version hiện tại trong scope.');
    } catch {
      setStatus('Không tải được templates.');
    } finally {
      setBusy(false);
    }
  }

  async function save(revise=false) {
    if (busy||!credential.current) return;
    if(!pending.current){
      if(revise&&(!selected||selected.state!=='DRAFT'||!reason.trim()))return;
      const body=revise?{document_id:document,reason:reason.trim()}:{policy_id:policy,name:name.trim(),document_id:document,format};
      pending.current={key:crypto.randomUUID(),path:revise?'/v1/templates/'+encodeURIComponent(selected!.id)+'/revise':'/v1/templates',body:JSON.stringify(body),
       version:revise?'"v1:template:'+selected!.id+':'+selected!.version+'"':undefined};
    }
    const cmd=pending.current;
    setBusy(true);
    try {
      const response=await api(cmd.path,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':cmd.key,...(cmd.version?{'If-Finance-Version':cmd.version}:{})},body:cmd.body});
      if(!response.ok){
        if(response.status<500){pending.current=null;setUncertain(false);}
        else setUncertain(true);
        setStatus('Không lưu được ('+response.status+'). '+(response.status>=500?'Thử lại đúng lệnh.':'Kiểm tra nguồn hoặc phiên bản.'));return;
      }
      const result=await response.json() as Template;
      if(!result.id||result.state!=='DRAFT')throw new Error('invalid receipt');
      pending.current=null;setUncertain(false);setSelected(undefined);setReason('');
      const page=await api('/v1/templates?limit=20');
      if(page.ok)setItems(((await page.json()) as {items:Template[]}).items);
      setStatus('Đã lưu DRAFT từ CLEAN blob; chưa ban hành.');
    }catch{setUncertain(Boolean(pending.current));setStatus(pending.current?'Chưa rõ kết quả. Thử lại đúng lệnh.':'Đã lưu, tải lại danh sách.');}
    finally{setBusy(false);}
  }

  function clear() {
    abort.current?.abort();
    credential.current = '';
    pending.current=null;setUncertain(false);setSelected(undefined);setReason('');
    setToken('');
    setConnected(false);
    setItems([]);
    setBusy(false);
    setStatus('Đã ngắt.');
  }

  return <section aria-labelledby="template-title">
    <h2 id="template-title">Template Registry</h2>
    <p>Digest lấy từ CLEAN blob trong DB; macro-enabled Office source bị chặn ở server.</p>
    <label htmlFor="template-token">Token PolicyAdmin sandbox</label>
    <div className="actions">
      <input id="template-token" type="password" autoComplete="off" maxLength={16384} value={token} disabled={busy || connected} onChange={event => setToken(event.target.value)} />
      <button className="primary" disabled={busy || connected || !token.trim()} onClick={() => { credential.current = token.trim(); setToken(''); void list(); }}>Kết nối</button>
      <button disabled={busy||uncertain} onClick={clear}>Ngắt</button>
    </div>
    <div className="draft-controls">
      <div><label htmlFor="template-policy">Policy UUID</label><input id="template-policy" value={policy} disabled={!connected || busy || uncertain} onChange={event => setPolicy(event.target.value)} /></div>
      <div><label htmlFor="template-document">CLEAN document UUID</label><input id="template-document" value={document} disabled={!connected || busy || uncertain} onChange={event => setDocument(event.target.value)} /></div>
      <div><label htmlFor="template-name">Tên template</label><input id="template-name" value={name} disabled={!connected || busy || uncertain} onChange={event => setName(event.target.value)} /></div>
      <label>Định dạng<select value={format} disabled={!connected||busy||uncertain} onChange={e=>setFormat(e.target.value as typeof format)}><option>DOCX</option><option>XLSX</option><option>PDF</option></select></label>
      <button className="primary" disabled={!connected||busy||uncertain||!name.trim()||!document.trim()||!policy.trim()} onClick={()=>void save()}>Lưu draft</button>
      {uncertain&&<button disabled={busy} onClick={()=>void save()}>Thử lại đúng lệnh cũ</button>}
    </div>
    {selected&&<fieldset disabled={busy||uncertain}>
      <legend>Tạo revision của {selected.name} · v{selected.version}</legend>
      <p>Dùng UUID chứng từ CLEAN mới đã nhập ở trên; định dạng vẫn là {selected.format}.</p>
      <label>Lý do<textarea value={reason} maxLength={2048} onChange={e=>setReason(e.target.value)}/></label>
      <button disabled={!document.trim()||!reason.trim()} onClick={()=>void save(true)}>Lưu phiên bản tiếp theo</button>
    </fieldset>}
    <details><summary>Hướng dẫn mapping trong DOCX/XLSX</summary>
      <p>Placeholder phải nằm trọn trong một text node; không cho phép công thức, macro hoặc trường thực thi.</p>
      <table><tbody>
       <tr><th>Giá trị nguồn đã xác minh</th><td><code>{'{{request.amount}}'}</code></td></tr>
       <tr><th>Alias theo schema đã khóa</th><td><code>{'{{form.amount}}'}</code></td></tr>
       <tr><th>Giá trị khai báo (gắn nhãn)</th><td><code>{'{{declared.amount}}'}</code></td></tr>
       <tr><th>Số thập phân Việt Nam</th><td><code>{'{{request.amount|decimal_vi}}'}</code></td></tr>
       <tr><th>Ngày Việt Nam</th><td><code>{'{{request.date|date_vi}}'}</code></td></tr>
       <tr><th>VND có nguồn tiền tệ xác minh</th><td><code>{'{{request.amount|money_vnd}}'}</code></td></tr>
       <tr><th>Dòng bảng chứng từ DOCX</th><td><code>{'{{document.number}} — {{document.kind}}'}</code></td></tr>
      </tbody></table>
      <p>Chỉ dùng font được cấu hình và cài đặt trên converter. PDF tĩnh không hỗ trợ điền giá trị. Chưa có bản xem trước kết quả render.</p>
    </details>
    <p role="status">{status}</p>
    <div className="table-wrap"><table>
      <thead><tr><th>Tên</th><th>Format</th><th>Version</th><th>State</th><th>SHA-256</th><th/></tr></thead>
      <tbody>{items.map(row => <tr key={row.id}><td>{row.name}</td><td>{row.format}</td><td>{row.version}</td><td>{row.state}</td><td><code>{row.sha256.slice(0, 16)}…</code></td><td><button disabled={busy||uncertain||row.state!=='DRAFT'} onClick={()=>{setSelected(row);setPolicy(row.policy_id);setName(row.name);setDocument('');setReason('');}}>Sửa draft</button></td></tr>)}</tbody>
    </table></div>
  </section>;
}
