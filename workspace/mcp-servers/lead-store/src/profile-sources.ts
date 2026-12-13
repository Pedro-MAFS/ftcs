export interface SourcesManifest {
  product_id?: string
  created_at?: string
  files?: string[]
  source_inputs?: Array<{
    type?: string
    library_path?: string
    url?: string
  }>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function slashPath(value: unknown): string {
  return String(value ?? '').replace(/\\/g, '/')
}

// Compare normalized origins, retaining the original spelling for display.
// A slash on a non-root path, query string or fragment may identify another page.
export function websiteKey(value: unknown): string {
  const raw = String(value ?? '').trim()
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href
  } catch { /* Leave legacy non-URLs comparable by their original text. */ }
  return raw
}

export function dedupeWebsites<T extends Record<string, unknown>>(sources: T[]): T[] {
  const positions = new Map<string, number>()
  const result: T[] = []
  for (const source of sources) {
    const key = source.type === 'website' && websiteKey(source.url)
    const index = key ? positions.get(key) : undefined
    if (index === undefined) {
      if (key) positions.set(key, result.length)
      result.push(source)
    } else {
      // Keep the first URL and fill missing metadata from later citations.
      result[index] = { ...source, ...result[index] }
    }
  }
  return result
}

// source_inputs.library_path always identifies the original selected file.
export function inputsPathFor(manifest: SourcesManifest, libraryPath: string): string {
  return `data/products/${manifest.product_id || 'unknown'}/inputs/${slashPath(libraryPath)}`
}

function isBookmarkFilePath(
  filePath: string,
  bookmarkPaths: Set<string>,
  websiteLibraryPaths: string[],
): boolean {
  const n = slashPath(filePath)
  if (!n) return false
  if (bookmarkPaths.has(n)) return true
  return websiteLibraryPaths.some((lib) => n === lib || n.endsWith(`/${lib}`))
}

/**
 * 用 _sources.json 补齐画像 source_inputs：官网记 website，文本记 file；
 * 去掉把书签 md 误记成 file；保留 Agent 多写的爬取 URL。
 */
export function mergeSourceInputs(
  profileSourceInputs: unknown,
  manifest: SourcesManifest,
  documentsRead?: ReadonlySet<string>,
): Record<string, unknown>[] {
  const existing = Array.isArray(profileSourceInputs)
    ? dedupeWebsites(profileSourceInputs.filter(isRecord))
    : []
  if (existing.some((item) => item.type === 'manual')) return existing

  const sources = Array.isArray(manifest.source_inputs) ? manifest.source_inputs : []
  const websiteLibraryPaths = sources
    .filter((item) => item.type === 'website' && item.library_path)
    .map((item) => slashPath(item.library_path))
  const bookmarkPaths = new Set(
    websiteLibraryPaths.map((lib) => inputsPathFor(manifest, lib)),
  )
  const fallbackTime = manifest.created_at || new Date().toISOString()

  const requiredWebsites: Record<string, unknown>[] = []
  const seenUrls = new Set<string>()
  for (const item of sources) {
    if (item.type !== 'website') continue
    const url = String(item.url ?? '').trim()
    const key = websiteKey(url)
    if (!key || seenUrls.has(key)) continue
    seenUrls.add(key)
    const prev = existing.find((row) => row.type === 'website' && websiteKey(row.url) === key)
    // Selecting a bookmark alone does not establish that its page was read.
    requiredWebsites.push(prev ? { ...prev } : { type: 'website', url })
  }

  const extraWebsites = existing.filter((row) => {
    if (row.type !== 'website') return false
    const url = websiteKey(row.url)
    return Boolean(url) && !seenUrls.has(url)
  })

  const requiredFiles: Record<string, unknown>[] = []
  const seenPaths = new Set<string>()
  for (const item of sources) {
    if (item.type !== 'file' || !item.library_path) continue
    const filePath = inputsPathFor(manifest, item.library_path)
    if (isBookmarkFilePath(filePath, bookmarkPaths, websiteLibraryPaths)) continue
    if (seenPaths.has(filePath)) continue
    seenPaths.add(filePath)
    const prev = existing.find(
      (row) => row.type === 'file' && slashPath(row.path) === filePath,
    )
    const row = prev ? { ...prev, path: filePath } : { type: 'file', path: filePath, uploaded_at: fallbackTime }
    if (documentsRead && /\.(docx|xlsx|pptx|pdf)$/i.test(filePath) && (!prev?.note || prev.note === '已选择，未确认读取')) {
      Object.assign(row, { note: documentsRead.has(filePath) ? '已读取，未标注采用位置' : '已选择，未确认读取' })
    }
    requiredFiles.push(row)
  }

  const extraFiles = existing.filter((row) => {
    if (row.type !== 'file') return false
    const filePath = slashPath(row.path)
    if (!filePath || seenPaths.has(filePath)) return false
    // Derived or obsolete entries in files[] are not user-selected sources.
    if (seenPaths.size && manifest.files?.some(path => slashPath(path) === filePath)) return false
    return !isBookmarkFilePath(filePath, bookmarkPaths, websiteLibraryPaths)
  })

  const others = existing.filter(
    (row) => row.type && row.type !== 'website' && row.type !== 'file' && row.type !== 'manual',
  )

  return [...requiredWebsites, ...extraWebsites, ...requiredFiles, ...extraFiles, ...others]
}
