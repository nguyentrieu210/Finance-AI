import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Button } from './primitives';
import { SignatureLayoutDraft } from './SignatureLayoutDraft';
import type { LayoutSurface } from './SignatureLayoutDraft';
import { validRect } from '../product/signatureGeometry.mjs';

// Local, version-matched Vite asset. Never send financial documents to a CDN.
GlobalWorkerOptions.workerSrc = workerUrl;
const MAX_FILE = 25 * 1024 * 1024;
const MAX_PIXELS = 12_000_000;
const MAX_PAGES = 200;
const LOAD_TIMEOUT = 30_000;
const RENDER_TIMEOUT = 25_000;

type Props = { blob: Blob; initialPage?: number; allowLayoutDraft?: boolean };
type Loaded = { source: Blob; pdf: PDFDocumentProxy };

export default function PdfCanvasViewer({ blob, initialPage = 1, allowLayoutDraft = false }: Props) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [renderError, setRenderError] = useState('');
  const host = useRef<HTMLDivElement>(null);
  const [layout,setLayout]=useState<LayoutSurface & {source:Blob;zoom:number;rotation:number}>();
  const surface=layout?.source===blob&&layout.page===page&&layout.zoom===zoom&&layout.rotation===rotation?layout:undefined;
  const pdf = loaded?.source === blob ? loaded.pdf : undefined;

  useEffect(() => {
    let active = true;
    let task: ReturnType<typeof getDocument> | undefined;
    setLoaded(undefined);
    setLoading(true);
    setLoadError('');
    setRenderError('');
    setZoom(1);
    setRotation(0);

    const timeout = window.setTimeout(() => {
      if (!active) return;
      active = false;
      setLoadError('Quá thời hạn đọc PDF. Hãy kiểm tra tài liệu.');
      setLoading(false);
      void task?.destroy().catch(() => {});
    }, LOAD_TIMEOUT);

    void (async () => {
      try {
        if (blob.type !== 'application/pdf' || blob.size < 5 || blob.size > MAX_FILE) {
          throw new Error('invalid input');
        }
        const data = new Uint8Array(await blob.arrayBuffer());
        if (!active) return;
        if (new TextDecoder().decode(data.slice(0, 5)) !== '%PDF-') {
          throw new Error('invalid PDF');
        }
        task = getDocument({
          data,
          enableXfa: false,
          stopAtErrors: true,
          useWasm: false,
          maxImageSize: 25_000_000,
          canvasMaxAreaInBytes: 48_000_000,
          isOffscreenCanvasSupported: false,
          isImageDecoderSupported: false,
          useWorkerFetch: false,
          useSystemFonts: true,
        });
        const document = await task.promise;
        if (!active) return;
        if (!Number.isSafeInteger(document.numPages) || document.numPages < 1 || document.numPages > MAX_PAGES) {
          throw new Error('page limit');
        }
        setPage(Math.min(document.numPages, Math.max(1, Number.isSafeInteger(initialPage) ? initialPage : 1)));
        setLoaded({ source: blob, pdf: document });
      } catch {
        if (active) {
          setLoadError('Không thể hiển thị PDF hoặc tài liệu vượt giới hạn xử lý.');
          void task?.destroy().catch(() => {});
        }
      } finally {
        window.clearTimeout(timeout);
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      window.clearTimeout(timeout);
      void task?.destroy().catch(() => {});
    };
  }, [blob, initialPage]);

  useEffect(() => {
    const target = host.current;
    if (!target || !pdf) return;
    let active = true;
    let render: RenderTask | undefined;
    let canvas: HTMLCanvasElement | undefined;
    target.replaceChildren();
    setLayout(undefined);
    setRendering(true);
    setRenderError('');

    const timeout = window.setTimeout(() => {
      if (!active) return;
      active = false;
      render?.cancel();
      setRenderError('Quá thời hạn kết xuất trang PDF.');
      setRendering(false);
    }, RENDER_TIMEOUT);

    void (async () => {
      try {
        const pdfPage = await pdf.getPage(page);
        if (!active) return;
        const viewport = pdfPage.getViewport({ scale: zoom, rotation: (pdfPage.rotate + rotation) % 360 });
        if (!Number.isFinite(viewport.width) || !Number.isFinite(viewport.height) ||
            viewport.width < 1 || viewport.height < 1 ||
            viewport.width > 8192 || viewport.height > 8192 ||
            viewport.width * viewport.height > MAX_PIXELS) {
          throw new Error('viewport limit');
        }
        const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1),
          Math.sqrt(MAX_PIXELS / (viewport.width * viewport.height)),
          8192 / Math.max(viewport.width, viewport.height));
        canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = viewport.width + 'px';
        canvas.style.height = viewport.height + 'px';
        canvas.className = 'block mx-auto bg-white';
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', 'Trang PDF ' + page);
        const context = canvas.getContext('2d', { alpha: false });
        if (!context) throw new Error('canvas unavailable');
        // Canvas only: no executable form, external link or annotation DOM.
        // Existing annotation appearances may render, but never as proof of signing.
        render = pdfPage.render({
          canvas,
          canvasContext: context,
          viewport,
          transform: [dpr, 0, 0, dpr, 0, 0],
          background: '#ffffff',
        });
        await render.promise;
        if (active && canvas) {
          const frame=document.createElement('div');
          frame.className='relative mx-auto';
          frame.style.width=viewport.width+'px';
          frame.style.height=viewport.height+'px';
          frame.append(canvas);
          target.replaceChildren(frame);
          const crop=pdfPage.view.map(n=>Math.round(n*1000));
          if(validRect(crop))setLayout({target:frame,page,crop,viewport,source:blob,zoom,rotation});
        }
      } catch {
        if (active) setRenderError('Không thể kết xuất trang này ở mức thu phóng hiện tại.');
      } finally {
        window.clearTimeout(timeout);
        if (active) setRendering(false);
      }
    })();

    return () => {
      active = false;
      window.clearTimeout(timeout);
      render?.cancel();
      target.replaceChildren();
      // A detached canvas is no longer visible; releasing its dimensions
      // after cancellation bounds memory when navigating long documents.
      if (canvas) {
        const old = canvas;
        const release = () => { old.width = 0; old.height = 0; };
        if (render) void render.promise.catch(() => {}).then(release);
        else release();
      }
    };
  }, [pdf, page, rotation, zoom, blob]);

  return <div className="min-w-0 space-y-2">
    <div className="nv-row flex-wrap" role="toolbar" aria-label="Công cụ PDF">
      <Button disabled={!pdf || page <= 1} onClick={() => setPage(p => p - 1)}>Trang trước</Button>
      <span aria-live="polite">{pdf ? page + ' / ' + pdf.numPages : '—'}</span>
      <Button disabled={!pdf || page >= pdf.numPages} onClick={() => setPage(p => p + 1)}>Trang sau</Button>
      <Button disabled={!pdf || zoom <= 0.5} onClick={() => setZoom(z => Math.max(0.5, z - 0.25))} aria-label="Thu nhỏ">−</Button>
      <span>{Math.round(zoom * 100)}%</span>
      <Button disabled={!pdf || zoom >= 2.5} onClick={() => setZoom(z => Math.min(2.5, z + 0.25))} aria-label="Phóng to">+</Button>
      <Button disabled={!pdf} onClick={() => setRotation(r => (r + 90) % 360)}>Xoay</Button>
      <Button disabled={!pdf} onClick={() => { setZoom(1); setRotation(0); }}>Mặc định</Button>
    </div>
    {allowLayoutDraft&&pdf&&<SignatureLayoutDraft surface={surface}/>}
    {loading && <p role="status">Đang đọc cấu trúc PDF…</p>}
    {rendering && !loading && <p role="status">Đang hiển thị trang…</p>}
    {loadError && <p role="alert">{loadError}</p>}
    {renderError && <p role="alert">{renderError}</p>}
    <div ref={host} className="max-h-[70vh] min-h-24 overflow-auto border border-current/20 p-2" aria-label="Nội dung PDF" />
    <p className="text-xs">Bản xem trước có giới hạn xử lý; chưa xác thực chữ ký số. Tải bản gốc để đối chiếu nếu nội dung hiển thị không đầy đủ.</p>
  </div>;
}
