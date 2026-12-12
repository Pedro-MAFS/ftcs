declare module '*.wasm' {
  const bytes: Uint8Array<ArrayBuffer>
  export default bytes
}
declare module '*.gz' {
  const bytes: Uint8Array<ArrayBuffer>
  export default bytes
}

declare module 'tesseract.js-core/tesseract-core-lstm.wasm.js' {
  interface API {
    Init(dir: string, languages: string, engine: number): number
    SetImage(ptr: number, width: number, height: number, channels: number, stride: number): void
    SetSourceResolution(dpi: number): void
    SetPageSegMode(mode: number): void
    Recognize(monitor: null): number
    GetUTF8Text(): string
    MeanTextConf(): number
    End(): void
  }
  export default function createCore(options: { print(): void; printErr(): void }): Promise<{
    FS: { writeFile(path: string, bytes: Uint8Array): void }
    TessBaseAPI: new () => API
    _malloc(length: number): number
    _free(ptr: number): void
    HEAPU8: Uint8Array
    destroy(api: API): void
  }>
}
