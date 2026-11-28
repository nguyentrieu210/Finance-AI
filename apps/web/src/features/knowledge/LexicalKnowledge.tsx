import { useEffect, useRef, useState } from 'react';

type Result = {
  policy_id: string | null;
  policy_version: number | null;
  hits: { clause_id: string; clause_key: string; excerpt: string; source_digest: string; source_page: number; match_kind: string; distance: number | null }[];
};

export function LexicalKnowledge({ token }: { token: string }) {
  const [kind, setKind] = useState('PAYMENT');
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function reset() { setResult(null); setStatus(''); }
  async function search() {
    if (!token || !query.trim() || !day || busy) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    reset();
    try {
      const params = new URLSearchParams({ kind, day, q: query.trim(), limit: '20' });
      const response = await fetch('/__diagnostics/knowledge/lexical?' + params, {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal,
      });
      if (!response.ok) throw new Error(response.status === 409 ? 'Xung đột chính sách đang hiệu lực.' : 'HTTP ' + response.status);
      const data = await response.json() as Result;
      if (controller.signal.aborted) return;
      if (!Array.isArray(data.hits)) throw new Error('Phản hồi không hợp lệ.');
      setResult(data);
      setStatus(!data.policy_id ? 'Không có chính sách đang hiệu lực.' : data.hits.length ? 'Kết quả từ điều khoản nguồn, không phải kết luận AI.' : 'Không tìm thấy điều khoản khớp từ khóa.');
    } catch (e) {
      if (!controller.signal.aborted) setStatus(e instanceof Error ? e.message : 'Không tải được kết quả.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="space-y-2">
    <div className="flex flex-wrap items-end gap-2">
      <label>Loại hồ sơ<select value={kind} disabled={busy} onChange={e => { setKind(e.target.value); reset(); }}>
        <option value="PAYMENT">Thanh toán</option><option value="ADVANCE">Tạm ứng</option><option value="SETTLEMENT">Quyết toán</option>
      </select></label>
      <label>Ngày nghiệp vụ (UTC)<input type="date" value={day} disabled={busy} onChange={e => { setDay(e.target.value); reset(); }} /></label>
      <label>Từ khóa điều khoản<input value={query} maxLength={256} disabled={busy} onChange={e => { setQuery(e.target.value); reset(); }} /></label>
      <button disabled={busy || !query.trim() || !day} onClick={() => void search()}>Tra cứu nguồn (hybrid cục bộ)</button>
    </div>
    <p role="status">{status}</p>
    {result?.policy_id && <p>Chính sách: {result.policy_id} · v{result.policy_version}</p>}
    {result && <div className="table-wrap"><table>
      <thead><tr><th>Điều khoản</th><th>Khớp</th><th>Trang</th><th>SHA-256</th><th>Trích dẫn</th></tr></thead>
      <tbody>{result.hits.map(hit => <tr key={hit.clause_id}><td>{hit.clause_key}</td><td>{({EXACT:'Nguyên văn', FULL_TEXT:'Từ khóa', LOCAL_VECTOR:'Tương đồng ký tự'} as Record<string,string>)[hit.match_kind] ?? hit.match_kind}{hit.distance !== null && <p>Khoảng cách {hit.distance.toFixed(3)}</p>}</td><td>{hit.source_page}</td>
        <td title={hit.source_digest}><code>{hit.source_digest.slice(0, 16)}…</code></td><td>{hit.excerpt}</td></tr>)}</tbody>
    </table></div>}
  </section>;
}
