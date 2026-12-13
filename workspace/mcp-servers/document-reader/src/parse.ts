import { DocuText } from 'docutext'

export type Format = 'pdf' | 'xlsx' | 'docx' | 'pptx'
export type Block = {
  index: number
  text: string
  sheet?: string
  cell?: string
  type?: string
  issue?: string
}
export type Document = {
  format: Format
  unit: 'page' | 'slide' | 'block' | 'row'
  total: number
  blocks: Block[]
  sheets?: { name: string; lastRow: number }[]
}

type OfficeNode = {
  type: string
  path: string
  text?: string
  style?: string
  format?: { formula?: string; cachedValue?: string; computedValue?: string; styleId?: string }
  children?: OfficeNode[]
}

function tableText(table: OfficeNode) {
  if (!table.children?.some(row => row.children?.some(cell => cell.text?.trim()))) return ''
  return table.children.map((row, i) => {
    const cells = (row.children ?? []).map((cell, j) => `C${j + 1}=${cell.text ?? ''}`)
    return `R${i + 1} ${cells.join('\t')}`
  }).join('\n')
}

function slideText(node: OfficeNode): string {
  if (node.type === 'table') return tableText(node)
  if (node.text) return node.text
  return (node.children ?? []).map(slideText).filter(Boolean).join('\n')
}

// OfficeCLI 1.0.144 get --json. "view text" only reports the size of Word tables.
export function officeDocument(format: Exclude<Format, 'pdf'>, json: string): Document {
  const result = JSON.parse(json)
  const nodes: OfficeNode[] = result.data?.results?.[0]?.children
  if (!result.success || !Array.isArray(nodes)) throw new Error('OfficeCLI 未返回文档结构')
  const blocks: Block[] = []
  if (format === 'xlsx') {
    const sheets = []
    for (const sheet of nodes) {
      if (sheet.type !== 'sheet') continue
      const name = sheet.path.slice(1)
      let lastRow = 0
      for (const row of sheet.children ?? []) {
        for (const cell of row.children ?? []) {
          const address = cell.path.split('/').pop()!
          const match = /^[A-Z]+(\d+)$/.exec(address)
          if (cell.type !== 'cell' || !match) continue
          const index = Number(match[1])
          lastRow = Math.max(lastRow, index)
          const { formula, cachedValue, computedValue } = cell.format ?? {}
          const value = formula ? computedValue ?? cachedValue : cell.text
          if (!formula && !value) continue
          blocks.push({
            index, sheet: name, cell: address,
            text: formula ? `${value ?? ''} [=${formula}]` : String(value),
            ...(formula && value == null ? { issue: '公式无可用结果' } : {}),
          })
        }
      }
      sheets.push({ name, lastRow })
    }
    if (!sheets.length) throw new Error('没有可读取的工作表')
    return { format, unit: 'row', sheets, total: sheets.reduce((max, s) => Math.max(max, s.lastRow), 0), blocks }
  }
  for (const node of nodes) {
    const index = blocks.length + 1
    if (format === 'pptx') {
      if (node.type !== 'slide') continue
      const text = slideText(node)
      blocks.push({ index, text, ...(!text.trim() ? { issue: '无可提取文字' } : {}) })
    } else if (node.type !== 'section') {
      const type = node.type === 'table' ? 'table' : node.format?.styleId || node.style || node.type
      const text = node.type === 'table' ? tableText(node) : node.text ?? ''
      blocks.push({ index, type, text, ...(!text && node.type !== 'paragraph' ? { issue: '未提取内容' } : {}) })
    }
  }
  return { format, unit: format === 'docx' ? 'block' : 'slide', total: blocks.length, blocks }
}

export function pdfDocument(bytes: Uint8Array, start?: number, end?: number, info = false): Document {
  const doc = DocuText.fromBuffer(bytes)
  if (!doc.pageCount) throw new Error('没有可读取的页')
  const blocks: Block[] = []
  if (!info) {
    const last = Math.min(end ?? doc.pageCount, doc.pageCount)
    for (let index = start ?? 1; index <= last; index++) {
      try {
        const text = doc.pages[index - 1].text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim()
        blocks.push({ index, text, ...(!text ? { issue: '无可提取文字，可能是图片页或空白页' } : {}) })
      } catch {
        blocks.push({ index, text: '', issue: '本页解析失败' })
      }
    }
  }
  return { format: 'pdf', unit: 'page', total: doc.pageCount, blocks }
}
