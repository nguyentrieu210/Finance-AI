import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, isUuid, type Config } from '../financial/financeClient';
import { comparePolicies, type PolicyChange } from './policyDiff';

export function PolicyDiff({ token, current }: { token: string; current: Config }) {
  const [baseline, setBaseline] = useState('');
  const [changes, setChanges] = useState<PolicyChange[] | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function compare() {
    const id = baseline.trim();
    if (!isUuid(id) || id === current.id || busy) return;
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setChanges(null);
    setBusy(true);
    setStatus('');
    try {
      const { data } = await api<Config>(token, '/v1/policies/' + id + '/configuration', { signal: controller.signal });
      if (controller.signal.aborted) return;
      const diff = comparePolicies(data, current);
      setChanges(diff);
      setStatus(diff.length + ' thay đổi cấu hình. Chưa mô phỏng hoặc đánh giá hồ sơ bị ảnh hưởng.');
    } catch (e) {
      if (!controller.signal.aborted) setStatus(errorMessage(e));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="space-y-2">
    <div className="flex flex-wrap items-end gap-2">
      <label>UUID chính sách đối chiếu<input aria-label="UUID chính sách đối chiếu" value={baseline} disabled={busy}
        onChange={e => { setBaseline(e.target.value); setChanges(null); setStatus(''); }} /></label>
      <button disabled={busy || !isUuid(baseline.trim()) || baseline.trim() === current.id} onClick={() => void compare()}>So sánh phiên bản</button>
    </div>
    <p role="status">{status}</p>
    {changes !== null && <div className="table-wrap"><table>
      <thead><tr><th>Nhóm</th><th>Khóa</th><th>Trước</th><th>Sau</th></tr></thead>
      <tbody>{changes.map(row => <tr key={JSON.stringify([row.section,row.key])}>
        <td>{row.section}</td><td>{row.key}</td><td className="whitespace-pre-wrap break-all">{row.before ?? '—'}</td>
        <td className="whitespace-pre-wrap break-all">{row.after ?? '—'}</td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}
