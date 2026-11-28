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

type Assessment = {
  event_id: string; revision_id: string; dossier_version: number;
  effective_policy: string | null; policy_version: number | null;
  business_day: string; outcome: string; missing_documents: string[];
  assessed_at: string; still_current: boolean;
};
const outcomes: Record<string, string> = {
  STALE_REVISION: 'Phiên bản đã thay đổi',
  RECONCILE_REQUIRED: 'Cần đối soát',
  NO_EFFECTIVE_POLICY: 'Chưa có chính sách hiệu lực',
  POLICY_CONFLICT: 'Xung đột chính sách',
  REQUIREMENTS_INCOMPLETE: 'Thiếu chứng từ bắt buộc đạt điều kiện',
  PREFLIGHT_REQUIRED: 'Cần preflight đầy đủ',
};

export function PolicyRecheck({ dossierId, version, token }: {
  dossierId: string; version: number; token: string;
}) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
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
        setAssessment(null);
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
        const evaluated = await fetch('/__diagnostics/dossiers/' + encodeURIComponent(dossierId) + '/policy-assessment', {
          headers: {Authorization: 'Bearer ' + token}, credentials: 'omit', cache: 'no-store',
          redirect: 'error', signal: controller.signal,
        });
        if (!evaluated.ok) throw new Error('Không tải được kết quả đánh giá tự động (HTTP ' + evaluated.status + ').');
        const result = await evaluated.json() as Assessment | null;
        if (controller.signal.aborted) return;
        if (result && !Array.isArray(result.missing_documents)) throw new Error('Kết quả đánh giá không hợp lệ.');
        setAssessment(result);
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
    let remaining = 100;
    async function poll() {
      if (remaining-- <= 0) { setMessage('Hết thời gian theo dõi tự động. Tải lại trạng thái khi cần.'); return; }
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
    {assessment && <div className="space-y-1">
      <p>Đánh giá tự động: {outcomes[assessment.outcome] ?? assessment.outcome} · {assessment.assessed_at}</p>
      <p>Phiên bản hồ sơ {assessment.dossier_version} · Chính sách {assessment.effective_policy ?? '—'} · {assessment.policy_version ?? '—'}</p>
      {(!assessment.still_current || assessment.dossier_version !== version || assessment.event_id !== notice?.event_id) &&
        <p role="status">Kết quả lịch sử, không còn xác nhận cho phiên bản hiện tại.</p>}
      {assessment.missing_documents.length > 0 && <p>Chứng từ cần bổ sung/kiểm tra: {assessment.missing_documents.join(', ')}</p>}
      <p>Đây là đánh giá cấu trúc, không phải kết quả kiểm tra tài chính đầy đủ hoặc phê duyệt.</p>
    </div>}
    {notice?.can_run && <button disabled={busy || !!job || notice.dossier_version !== version} onClick={()=>void run(true)}>Yêu cầu chạy lại kiểm tra</button>}
    {job && <p>Mã công việc: <code>{job}</code> · {jobState}</p>}
    <p role="status">{message}</p>
  </section>;
}
