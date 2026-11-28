import { useEffect, useRef, useState } from 'react';

type Item = {
  dossier_id: string;
  revision_id: string;
  dossier_version: number;
  dossier_state: string;
  binding: 'SEALED' | 'CHECKED' | 'UNBOUND_KIND';
  action: string;
};
type Page = { items: Item[]; next_after: string | null };
const actions: Record<string, string> = {
  REEVALUATE_OPEN_REVISION: 'Cần tái kiểm tra phiên bản mở',
  RECONCILE_AND_REVISE_SEALED: 'Đối soát và tạo phiên bản mới',
  RECONCILE_EXTERNAL_HANDOFF: 'Đối soát bàn giao bên ngoài',
  PRESERVE_TERMINAL_HISTORY: 'Giữ nguyên lịch sử',
};
const bindings: Record<Item['binding'], string> = {
  SEALED: 'Snapshot đã khóa',
  CHECKED: 'Đã kiểm tra với chính sách',
  UNBOUND_KIND: 'Ứng viên cùng loại, chưa gắn chính sách',
};

export function PolicyImpact({ token, policy }: { token: string; policy: string }) {
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function load(after?: string) {
    if (!token || busy) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setPage(null);
    setStatus('');
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (after) params.set('after', after);
      const result = await fetch('/__diagnostics/policies/' + encodeURIComponent(policy) + '/impact?' + params, {
        headers: { Authorization: 'Bearer ' + token },
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal,
      });
      if (!result.ok) throw new Error(result.status === 403 ? 'Chỉ người có quyền phê duyệt tài chính được xem.' : 'HTTP ' + result.status);
      const data = await result.json() as Page;
      if (controller.signal.aborted) return;
      if (!Array.isArray(data.items)) throw new Error('Phản hồi không hợp lệ');
      setPage(data);
      setStatus(data.items.length ? 'Danh sách tại thời điểm truy vấn; không tự sửa hồ sơ.' : 'Không tìm thấy hồ sơ trong trang này.');
    } catch (e) {
      if (!controller.signal.aborted) setStatus(e instanceof Error ? e.message : 'Không tải được danh sách.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="space-y-2">
    <div className="flex flex-wrap gap-2">
      <button disabled={busy} onClick={() => void load()}>Xem hồ sơ chịu tác động</button>
      <button disabled={busy || !page?.next_after} onClick={() => void load(page?.next_after ?? undefined)}>Trang tiếp</button>
    </div>
    <p role="status">{status}</p>
    {page && <div className="table-wrap"><table>
      <thead><tr><th>Hồ sơ</th><th>Phiên bản</th><th>Trạng thái</th><th>Liên kết</th><th>Hướng xử lý</th></tr></thead>
      <tbody>{page.items.map(item => <tr key={item.dossier_id}>
        <td><code>{item.dossier_id}</code></td><td title={item.revision_id}>{item.dossier_version}</td>
        <td>{item.dossier_state}</td><td>{bindings[item.binding]}</td><td>{actions[item.action] ?? 'Cần kiểm tra thủ công'}</td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}
