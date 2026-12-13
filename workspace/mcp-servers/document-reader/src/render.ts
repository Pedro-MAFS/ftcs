import wasmBinary from '@embedpdf/pdfium/pdfium.wasm'
import { decode, encode } from 'fast-png'
import type { Query } from './query.js'

export type RenderJob = {
  format: 'render'
  source: 'pdf' | 'png'
  bytes: Uint8Array
  options: Query
  image: boolean
  ocr: boolean
}

type Pixels = { width: number; height: number; data: Uint8Array; total?: number }
export type Rendered = {
  width: number
  height: number
  total?: number
  blank: boolean
  png?: Uint8Array
  ocr?: { text: string; language: string; confidence: number; truncated: boolean }
}

function viewport(width: number, height: number, job: RenderJob) {
  if (!Number.isFinite(width + height) || width <= 0 || height <= 0)
    throw new Error('文档页面尺寸异常。')
  const { x, y, width: w, height: h } = job.options.crop ?? { x: 0, y: 0, width: 100, height: 100 }
  const limit = job.options.size === 'thumbnail' ? 480 : job.ocr ? 2100 : 1600
  // Render PDF detail directly at the target scale, without allocating a
  // full-size intermediate bitmap. Office screenshots cannot add new detail.
  const scale = Math.min(limit / Math.max(width * w / 100, height * h / 100),
    (job.source === 'pdf' ? 16000 : Math.max(width, height)) / Math.max(width, height))
  const fullW = Math.max(1, Math.round(width * scale))
  const fullH = Math.max(1, Math.round(height * scale))
  return {
    fullW, fullH, left: Math.floor(fullW * x / 100), top: Math.floor(fullH * y / 100),
    width: Math.max(1, Math.round(fullW * w / 100)), height: Math.max(1, Math.round(fullH * h / 100)),
  }
}

async function pdfPixels(job: RenderJob): Promise<Pixels> {
  const { init } = await import('@embedpdf/pdfium')
  const lib = await init({ wasmBinary: wasmBinary.buffer, print() {}, printErr() {} })
  lib.FPDF_InitLibrary()
  const { pdfium } = lib
  const ptr = pdfium.wasmExports.malloc(job.bytes.length)
  let doc = 0, page = 0, bitmap = 0
  try {
    if (!ptr) throw new Error('PDF 渲染内存不足。')
    pdfium.HEAPU8.set(job.bytes, ptr)
    doc = lib.FPDF_LoadMemDocument(ptr, job.bytes.length, '')
    if (!doc) throw new Error('PDF 无法渲染，请检查是否加密或损坏。')
    const total = lib.FPDF_GetPageCount(doc)
    const index = job.options.page ?? 1
    if (index > total) throw new Error('PDF 页码越界，共 ' + total + ' 页。')
    page = lib.FPDF_LoadPage(doc, index - 1)
    if (!page) throw new Error('无法加载指定 PDF 页。')
    const { width, height, fullW, fullH, left, top } = viewport(lib.FPDF_GetPageWidth(page), lib.FPDF_GetPageHeight(page), job)
    bitmap = lib.FPDFBitmap_Create(width, height, 1)
    if (!bitmap) throw new Error('无法创建 PDF 页面图。')
    lib.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff)
    // FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER gives RGBA on white.
    lib.FPDF_RenderPageBitmap(bitmap, page, -left, -top, fullW, fullH, 0, 0x11)
    const start = lib.FPDFBitmap_GetBuffer(bitmap)
    return { width, height, total, data: pdfium.HEAPU8.slice(start, start + width * height * 4) }
  } finally {
    if (bitmap) lib.FPDFBitmap_Destroy(bitmap)
    if (page) lib.FPDF_ClosePage(page)
    if (doc) lib.FPDF_CloseDocument(doc)
    pdfium.wasmExports.free(ptr)
    lib.FPDF_DestroyLibrary()
  }
}

function officePixels(job: RenderJob): Pixels {
  const header = Buffer.from(job.bytes.buffer, job.bytes.byteOffset, job.bytes.byteLength)
  if (header.length < 24 || header.readUInt32BE(16) * header.readUInt32BE(20) > 12000000)
    throw new Error('Office 截图无效或范围过大，请缩小范围。')
  const src = decode(job.bytes)
  if (src.depth !== 8 || (src.channels !== 3 && src.channels !== 4))
    throw new Error('Office 截图格式无法识别。')
  if (src.data.every(c => c === src.data[0])) throw new Error('Office 页面空白或页码越界，请检查页码和区域。')
  const { width, height, fullW, fullH, left, top } = viewport(src.width, src.height, job)
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const row = Math.floor((top + y) * src.height / fullH) * src.width
    for (let x = 0; x < width; x++) {
      const i = (row + Math.floor((left + x) * src.width / fullW)) * src.channels
      const j = (y * width + x) * 4
      data[j] = src.data[i]
      data[j + 1] = src.data[i + 1]
      data[j + 2] = src.data[i + 2]
      data[j + 3] = src.channels === 4 ? src.data[i + 3] : 255
    }
  }
  return { width, height, data }
}

export async function render(job: RenderJob): Promise<Rendered> {
  const pixels = job.source === 'pdf' ? await pdfPixels(job) : officePixels(job)
  const { width, height, total, data } = pixels
  const blank = data.every(value => value === 255)
  const png = job.image ? encode({ width, height, data, channels: 4 }) : undefined
  if (png && png.length > 5 * 1024 * 1024)
    throw new Error('页面图超过 5 MB，请改用缩略图、局部区域或 OCR。')
  const ocr = job.ocr ? await (await import('./ocr.js')).recognize(pixels, job.options.language) : undefined
  return { width, height, total, blank, png, ocr }
}
