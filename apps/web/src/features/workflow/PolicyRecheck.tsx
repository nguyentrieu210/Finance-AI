import { useEffect, useRef, useState } from 'react';

type Notice = {
  event_id: string;
  revision_id: string;
  dossier_version: number;
  action: string;
  current_state: string;
  effective_policy: string | null;
  can_run: boolean;
};

export function PolicyRecheck({ dossierId, version, token }: {
  dossierId: string; version: number; token: string;
}) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<string | null>(null);
  const [jobState, setJobState] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const base = '/v1/dossiers/' + encodeURIComponent(dossierId);
  async function run(submit: boolean) {
    if (busy || !token || (submit && (!notice?.can_run || !notice.effective_policy || notice.dossier_version !== version))) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage('');
    try {
      if (!submit) {
        setNotice(null);
        setJob(null);
        setJobState(null);
        const res = await fetch('/__diagnostics/dossiers/' + encodeURIComponent(dossierId) + '/policy-recheck', {
          headers: {Authorization: 'Bearer ' + token}, credentials: 'omit', cache: 'no-store',
          redirect: 'error', signal: controller.signal,
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json() as Notice | null;
        if (controller.signal.aborted) return;
        setNotice(data);
        setMessage(!data ? 'Không có thông báo thay đổi chính sách cho phiên bản hiện tại.' :
          data.can_run ? 'Có thể yêu cầu kiểm tra lại bằng chính sách đang hiệu lực.' :
          'Không thể tự chạy lại trên trạng thái hiện tại. Cần đối soát hoặc kiểm tra kết quả hiện có.');
      } else if (notice?.effective_policy) {
        // Stable key for exact retry; version and policy are bound by the existing command contract.
        const key = 'recheck-' + notice.event_id + '-' + version + '-' + notice.effective_policy;
        const res = await fetch(base + '/checks', {
          method: 'POST', headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
            'Idempotency-Key': key, 'If-Finance-Version': '"v1:dossier:' + dossierId + ':' + version + '"'},
          body: JSON.stringify({policy_version_id: notice.effective_policy}),
          credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal,
        });
        if (!res.ok) throw new Error(res.status === 409 ? 'Phiên bản hoặc chính sách đã thay đổi. Tải lại hồ sơ.' : 'HTTP ' + res.status);
        const receipt = await res.json() as {id: string};
        if (controller.signal.aborted) return;
        if (!receipt.id) throw new Error('Thiếu mã công việc.');
        setJob(receipt.id);
        setJobState('QUEUED');
        setMessage('Đã yêu cầu worker chạy preflight. Chưa phải kết quả kiểm tra.');
      }
    } catch (e) {
      if (!controller.signal.aborted) setMessage(e instanceof Error ? e.message : 'Lỗi kết nối.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    if (!job || !token) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const res = await fetch('/v1/jobs/' + encodeURIComponent(job!), {
          headers: {Authorization: 'Bearer ' + token}, credentials: 'omit',
          cache: 'no-store', redirect: 'error', signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (res.status === 404) {
          timer = setTimeout(() => void poll(), 3000);
          return;
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const state = await res.json() as {state: string; error_code?: string};
        if (controller.signal.aborted) return;
        setJobState(state.state);
        if (state.state === 'SUCCEEDED') {
          setMessage('Worker đã hoàn tất. Tải lại hồ sơ và kết quả kiểm tra để xem kết luận nghiệp vụ.');
          return;
        }
        if (state.state === 'DEAD' || state.state === 'FAILED') {
          setMessage('Công việc không thành công. Kiểm tra trạng thái hồ sơ trước khi gửi lại.');
          return;
        }
        timer = setTimeout(() => void poll(), 3000);
      } catch (e) {
        if (!controller.signal.aborted) setMessage(e instanceof Error ? e.message : 'Không đọc được trạng thái công việc.');
      }
    }
    void poll();
    return () => { controller.abort(); if (timer !== undefined) clearTimeout(timer); };
  }, [job, token]);

  return <section className="space-y-2">
    <h4>Kiểm tra lại khi chính sách thay đổi</h4>
    <button disabled={busy} onClick={()=>void run(false)}>Kiểm tra thông báo chính sách</button>
    {notice && <p>{notice.current_state} · {notice.action} · {notice.effective_policy ?? 'Chưa có chính sách hiệu lực'}</p>}
    {notice?.can_run && <button disabled={busy || !!job || notice.dossier_version !== version} onClick={()=>void run(true)}>Yêu cầu chạy lại kiểm tra</button>}
    {job && <p>Mã công việc: <code>{job}</code> · {jobState}</p>}
    <p role="status">{message}</p>
  </section>;
}
