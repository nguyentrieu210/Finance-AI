import { useEffect, useRef, useState } from 'react';

type ProposalReport = {synthetic_only: boolean; model: string; proposal: {
  proposed_text: string; reason: string; requires_human_review: boolean;
  guidance: {advisory_only: boolean; citations: {quote: string; source_digest: string}[]};
}};
type EmbeddingReport = {synthetic_only: boolean; model: string; dimensions: number; related_similarity: number; unrelated_similarity: number};

export function KnowledgeModelProbe({ token }: {token: string}) {
  const [proposal, setProposal] = useState<ProposalReport | null>(null);
  const [embedding, setEmbedding] = useState<EmbeddingReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function probe(kind: 'model' | 'embedding') {
    if (busy || !token) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setStatus('');
    if (kind === 'model') setProposal(null); else setEmbedding(null);
    try {
      const response = await fetch('/__diagnostics/knowledge/' + kind + '-fixture', {
        method: 'POST', headers: {Authorization: 'Bearer ' + token},
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal,
      });
      if (!response.ok) throw new Error(response.status === 503 ? 'Model nội bộ chưa được bật hoặc cấu hình.' : 'HTTP ' + response.status);
      const report = await response.json() as ProposalReport | EmbeddingReport;
      if (controller.signal.aborted) return;
      if (report.synthetic_only !== true) throw new Error('Không phải dữ liệu mẫu.');
      if (kind === 'model' && 'proposal' in report && report.proposal.requires_human_review && report.proposal.guidance.advisory_only) setProposal(report);
      else if (kind === 'embedding' && 'dimensions' in report && Number.isFinite(report.related_similarity) && Number.isFinite(report.unrelated_similarity)) setEmbedding(report);
      else throw new Error('Kết quả không đúng hợp đồng.');
      setStatus('Đã nhận phản hồi thử nghiệm. Không đánh giá đạt chuẩn sản xuất.');
    } catch(e) {
      if (!controller.signal.aborted) setStatus(e instanceof Error ? e.message : 'Lỗi model.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <section className="space-y-2">
    <h4>Kiểm tra mô hình AI nội bộ (dữ liệu mẫu)</h4>
    <p>Không gửi chính sách thực, không tự lưu đề xuất mẫu vào hồ sơ.</p>
    <button disabled={busy} onClick={()=>void probe('model')}>Thử sinh đề xuất</button>
    <button disabled={busy} onClick={()=>void probe('embedding')}>Thử semantic embedding</button>
    <p role="status">{status}</p>
    {proposal && <div><p>Model: {proposal.model}</p><p>{proposal.proposal.proposed_text}</p><p>{proposal.proposal.reason}</p>
      {proposal.proposal.guidance.citations.map(c=><blockquote key={c.source_digest+c.quote}>{c.quote}</blockquote>)}</div>}
    {embedding && <div><p>Model: {embedding.model} · {embedding.dimensions} chiều</p>
      <p>Cosine liên quan: {embedding.related_similarity.toFixed(4)}; không liên quan: {embedding.unrelated_similarity.toFixed(4)}</p>
      <p>Chỉ là phép thử ba câu mẫu, không phải benchmark nghiệm thu.</p></div>}
  </section>;
}
