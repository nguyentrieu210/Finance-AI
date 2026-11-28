import { useEffect, useRef, useState } from 'react';
import { type Config } from '../financial/financeClient';
import { KnowledgeModelProbe } from './KnowledgeModelProbe';

type Item = {
  id: string; policy_id: string; base_version: number; target_clause: string;
  maker_id: string; kind: string; proposed_text: string; reason: string;
  source_quote: string; source_digest: string; source_page: number;
  decision: string; reviewer_id: string | null; review_reason: string | null;
};
const base = '/__diagnostics/knowledge/proposals';

async function call<T>(token: string, path: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + token, ...(body === undefined ? {} : {'Content-Type':'application/json'}) },
    credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });
  if (!res.ok) throw new Error(res.status === 403 ? 'Không đủ quyền hoặc không được tự xét duyệt.' : res.status === 409 ? 'Dữ liệu thay đổi hoặc yêu cầu trùng khác nội dung.' : 'HTTP ' + res.status);
  return await res.json() as T;
}

export function PolicyProposals({ token, config }: {token: string; config: Config}) {
  const [clauseId, setClauseId] = useState('');
  const [kind, setKind] = useState('CLAUSE_REVISION');
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [quote, setQuote] = useState('');
  const [items, setItems] = useState<Item[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState('');
  const [reviewReason, setReviewReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const request = useRef<AbortController | null>(null);
  const retry = useRef<{fingerprint: string; id: string} | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (busy || !token) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setStatus('');
    try { await task(controller.signal); }
    catch (e) { if (!controller.signal.aborted) setStatus(e instanceof Error ? e.message : 'Lỗi kết nối.'); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }

  async function load(signal: AbortSignal, after?: string) {
    const params = new URLSearchParams({limit: '50'});
    if (after) params.set('after', after);
    const page = await call<Item[]>(token, base + '?' + params, signal);
    if (signal.aborted) return;
    if (!Array.isArray(page)) throw new Error('Phản hồi không hợp lệ.');
    setItems(page);
    setCursor(page.length === 50 ? page[page.length - 1].id : null);
    setSelected('');
    setReviewReason('');
    setStatus('Đã tải đề xuất trong phạm vi được cấp quyền.');
  }

  const clause = config.clauses.find(c => c.id === clauseId);
  const valid = config.state === 'PUBLISHED' && !!clause && !!text.trim() && !!reason.trim() && !!quote.trim() && clause.excerpt.includes(quote);
  function submit() {
    if (!valid) return;
    const body = {policy_id: config.id, base_version: config.version, target_clause: clauseId,
      kind, proposed_text: text.trim(), reason: reason.trim(), quote};
    const fingerprint = JSON.stringify(body);
    if (retry.current?.fingerprint !== fingerprint) retry.current = {fingerprint, id: crypto.randomUUID()};
    const id = retry.current.id;
    void run(async signal => {
      await call(token, base, signal, {...body, id});
      if (signal.aborted) return;
      retry.current = null;
      setText(''); setReason(''); setQuote('');
      setItems(null); setCursor(null);
      setStatus('Đã gửi đề xuất để xét duyệt độc lập. Chính sách không thay đổi.');
    });
  }

  function review(decision: 'ACCEPT_FOR_DRAFT' | 'REJECT') {
    if (!selected || !reviewReason.trim()) return;
    const id = selected;
    void run(async signal => {
      await call(token, base + '/' + encodeURIComponent(id) + '/review', signal, {decision, reason: reviewReason.trim()});
      if (signal.aborted) return;
      await load(signal);
      if (!signal.aborted) setStatus('Đã ghi nhận kết quả xét duyệt đề xuất; không ban hành chính sách.');
    });
  }

  return <section className="space-y-2">
    <h4>Đề xuất thay đổi chính sách</h4>
    <KnowledgeModelProbe token={token}/>
    {config.state === 'PUBLISHED' && <fieldset disabled={busy} className="space-y-2">
      <label>Điều khoản nguồn<select value={clauseId} onChange={e => {setClauseId(e.target.value);setQuote('');}}>
        <option value="">Chọn điều khoản</option>{config.clauses.map(c => <option key={c.id} value={c.id}>{c.key}</option>)}
      </select></label>
      {clause && <p className="whitespace-pre-wrap break-words">{clause.excerpt}</p>}
      <label>Loại đề xuất<select value={kind} onChange={e=>setKind(e.target.value)}><option value="CLAUSE_REVISION">Sửa điều khoản</option><option value="RULE_DRAFT">Soạn quy tắc</option></select></label>
      <label>Trích dẫn nguyên văn<textarea value={quote} maxLength={8192} onChange={e=>setQuote(e.target.value)}/></label>
      <button type="button" disabled={!clause} onClick={()=>setQuote(clause?.excerpt ?? '')}>Dùng nguyên văn điều khoản</button>
      <label>Nội dung đề xuất<textarea value={text} maxLength={8192} onChange={e=>setText(e.target.value)}/></label>
      <label>Lý do<textarea value={reason} maxLength={2048} onChange={e=>setReason(e.target.value)}/></label>
      <button disabled={!valid} onClick={submit}>Gửi đề xuất</button>
    </fieldset>}
    <div className="flex flex-wrap gap-2">
      <button disabled={busy} onClick={()=>void run(signal=>load(signal))}>Tải danh sách đề xuất</button>
      <button disabled={busy||!cursor} onClick={()=>void run(signal=>load(signal,cursor??undefined))}>Trang tiếp</button>
    </div>
    {items && <div className="table-wrap"><table>
      <thead><tr><th>Chính sách</th><th>Đề xuất</th><th>Nguồn</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
      <tbody>{items.map(item=><tr key={item.id}><td>{item.policy_id} · v{item.base_version}</td><td className="whitespace-pre-wrap">{item.proposed_text}<p>{item.reason}</p></td>
        <td>{item.source_quote}<p title={item.source_digest}>Trang {item.source_page} · {item.source_digest.slice(0,16)}…</p></td><td>{item.decision}<p>{item.review_reason}</p></td>
        <td><button disabled={busy||item.decision!=='PENDING'} onClick={()=>{setSelected(item.id);setReviewReason('');}}>Xét duyệt</button></td></tr>)}</tbody>
    </table></div>}
    {selected && <fieldset disabled={busy} className="space-y-2">
      <label>Lý do xét duyệt<textarea value={reviewReason} maxLength={2048} onChange={e=>setReviewReason(e.target.value)}/></label>
      <button disabled={!reviewReason.trim()} onClick={()=>review('ACCEPT_FOR_DRAFT')}>Chấp nhận để soạn nháp</button>
      <button disabled={!reviewReason.trim()} onClick={()=>review('REJECT')}>Từ chối</button>
      <button onClick={()=>{setSelected('');setReviewReason('');}}>Hủy</button>
    </fieldset>}
    <p role="status">{status}</p>
  </section>;
}
