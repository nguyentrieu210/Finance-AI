// SHA-256 measured directly from the two supplied RAR archives. QTTU occurs twice with identical bytes.
export const originalSources=[
  {
    "key": "DNTU.docx",
    "name": "060826__NVETC_T6 có dấu_ĐNTU-TCKT_Đề nghị tạm ứng.dotx",
    "size": 259318,
    "sha256": "9d7c0205bcb5a12918c7e479b6d11ae36bec832b381e43bb7c1677dac51046c6"
  },
  {
    "key": "DNTT.docx",
    "name": "060826_2_NVETC_T6 có dấu_ĐNTT-TCKT_Đề nghị thanh toán.dotx",
    "size": 253908,
    "sha256": "e796248e9848d025bc65e0a64c085ab5b49215847e5590eb294fd5150732e38e"
  },
  {
    "key": "QTTU.docx",
    "name": "060826_2_NVETC_T6 có dấu_ĐNQT-TCKT_Đề nghị quyết toán tạm ứng.dotx",
    "size": 261535,
    "sha256": "e647883c51d41e5c47b4c7336418e280493069d9f92fcb3dcaab0898d2ff4abc"
  },
  {
    "key": "M04.xlsx",
    "name": "M04 BK PC CÔNG TÁC PHÍ.xlsx",
    "size": 641354,
    "sha256": "fbac9c99f38a3e96e5250b44223aaf7e10bf1b4e88a1778ba15434bc39274523"
  },
  {
    "key": "M05.xlsx",
    "name": "M05 BK MUA HÀNG.xlsx",
    "size": 253857,
    "sha256": "f6673b9700317367c2ede85bb57be450709b4f461be9ad297f48e8123b3510e3"
  },
  {
    "key": "M06.xlsx",
    "name": "BANG KE DU TRU CHI PHI.xlsx",
    "size": 254520,
    "sha256": "ca6dc3030d8952cd5ffe42c77231348231df278d4e3d38bf609ea12292aaf059"
  },
  {
    "key": "QT2025",
    "name": "1. QT TẠM ỨNG THANH TOÁN FN.docx",
    "size": 180690,
    "sha256": "c9fee768c85a5d4c1edd8314d8d5a6eeed3d1a3a6784d60abe1526eb3effadbb"
  },
  {
    "key": "PL2025",
    "name": "2. PHU LUC 1 VA PHU LUC 2 FN.xlsx",
    "size": 34075,
    "sha256": "693bd8541e3d49b06143cf9035466e03fa3ce261fb978248f6db5ddd56e5a2d0"
  },
  {
    "key": "BM2025",
    "name": "3. BIEU MAU DE NGHI THANH TOAN.xlsm",
    "size": 1437621,
    "sha256": "ca6b182f2b6641bba198f28c22417cd547992cd91ff12f41d63012b994e4be12"
  },
  {
    "key": "SCAN2025",
    "name": "QUY TRINH THANH TOAN 2025 - SCANN.pdf",
    "size": 7120030,
    "sha256": "e6c34051f9acdf4642f20ca92c71408e7d92588e64be999219f14197f2353384"
  }
] as const;
export function matchOriginal(size:number,sha256:string){return originalSources.find(s=>s.size===size&&s.sha256===sha256.toLowerCase());}
export async function verifyOriginal(file:Blob){const bytes=await file.arrayBuffer();const digest=await crypto.subtle.digest('SHA-256',bytes);return matchOriginal(file.size,Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join(''));}
