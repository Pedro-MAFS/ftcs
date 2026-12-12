import { gunzipSync } from 'node:zlib'
import createCore from 'tesseract.js-core/tesseract-core-lstm.wasm.js'
import eng from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'
import chi from '@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz'

// LSTM only, no network or persistent traineddata cache. Feed the bitmap to
// the WASM engine directly so OCR can work without sending an image.
export async function recognize({ data, width, height }: { data: Uint8Array; width: number; height: number }, language = 'chi_sim+eng') {
  const core = await createCore({ print() {}, printErr() {} })
  if (language.includes('eng')) core.FS.writeFile('/eng.traineddata', gunzipSync(eng))
  if (language.includes('chi_sim')) core.FS.writeFile('/chi_sim.traineddata', gunzipSync(chi))
  const api = new core.TessBaseAPI()
  const ptr = core._malloc(data.length)
  try {
    if (!ptr || api.Init('/', language, 1) !== 0) throw new Error('本地 OCR 初始化失败。')
    core.HEAPU8.set(data, ptr)
    api.SetImage(ptr, width, height, 4, width * 4)
    api.SetSourceResolution(180)
    api.SetPageSegMode(11) // sparse text, including single lines in a catalog
    if (api.Recognize(null) !== 0) throw new Error('本地 OCR 识别失败，请缩小范围后重试。')
    const text = api.GetUTF8Text().trim()
    return { language, text: text.slice(0, 12000), confidence: api.MeanTextConf(), truncated: text.length > 12000 }
  } finally {
    api.End()
    core.destroy(api)
    core._free(ptr)
  }
}
