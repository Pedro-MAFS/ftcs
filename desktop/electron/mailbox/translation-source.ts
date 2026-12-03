import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { replyPrefix } from '../../shared/mail-html-quote'
import type { TranslationSection, TranslationText } from '../../shared/mail-translation'
import type { MessageRow } from './conversations'
import { readableHtml } from './html-body'
import { splitQuotedText } from './reply-quote'

const requireModule = createRequire(import.meta.url)

export function translationSource(mail: Pick<MessageRow, 'subject' | 'text_body' | 'html_body'>) {
  const sections: TranslationSection[] = []
  function add(kind: 'subject' | 'paragraph' | 'item', text: string) {
    if (text.trim()) sections.push({ kind, id: 'b' + sections.length, text: text.trim() })
  }
  add('subject', mail.subject ?? '')
  if (mail.html_body?.trim()) {
    // Only load the DOM implementation when an HTML translation is requested.
    const { JSDOM } = requireModule('jsdom') as typeof import('jsdom')
    const doc = new JSDOM('<body>' + readableHtml(mail.html_body).fragment).window.document
    try {
      const content = replyPrefix(doc) ?? doc.body
      for (const el of content.querySelectorAll('style,script,img,[hidden]')) el.remove()
      for (const el of content.querySelectorAll<HTMLElement>('[style]')) if (el.style.display === 'none') el.remove()
      for (const br of content.querySelectorAll('br')) br.replaceWith('\n')
      let line = ''
      function flush() { add('paragraph', line); line = '' }
      function visit(node: Node) {
        if (node.nodeType === 3) { line += node.textContent ?? ''; return }
        if (node.nodeType !== 1) return
        const el = node as HTMLElement
        if (el.tagName === 'TABLE') {
          flush()
          const table = el as HTMLTableElement
          if (table.caption) add('paragraph', table.caption.textContent ?? '')
          const id = sections.length
          const rows = Array.from(table.rows, (row, r) => Array.from(row.cells, (cell, c) => ({
            id: 't' + id + '-' + r + '-' + c, text: cell.textContent?.trim() ?? '',
            colSpan: cell.colSpan, rowSpan: cell.rowSpan,
          })))
          if (rows.length) sections.push({ kind: 'table', rows })
        } else if (el.tagName === 'LI') {
          flush()
          add('item', el.textContent ?? '')
        } else {
          const block = /^(DIV|P|SECTION|ARTICLE|HEADER|FOOTER|H[1-6]|PRE|BLOCKQUOTE|HR)$/.test(el.tagName)
          if (block) flush()
          for (const child of el.childNodes) visit(child)
          if (block) flush()
        }
      }
      for (const child of content.childNodes) visit(child)
      flush()
    } finally { doc.defaultView?.close() }
  } else {
    for (const p of splitQuotedText(mail.text_body ?? '').body.split(/\n\s*\n/)) add('paragraph', p)
  }
  return { sections, hash: createHash('sha256').update(JSON.stringify(sections)).digest('hex') }
}

export function translatedSections(source: TranslationSection[], blocks: TranslationText[]) {
  if (!Array.isArray(blocks)) throw new Error('请按原文块编号提交译文')
  const texts = new Map<string, string>()
  for (const block of blocks) {
    if (!block || typeof block.id !== 'string' || typeof block.text !== 'string' || texts.has(block.id))
      throw new Error('译文编号重复或格式无效：' + block?.id)
    texts.set(block.id, block.text.trim())
  }
  function translate<T extends TranslationText>(part: T): T {
    const text = texts.get(part.id)
    if (text === undefined || (part.text && !text)) throw new Error('缺少译文：' + part.id)
    const tokens = part.text.match(/\b(?:[A-Z]{2,}[-/]\w*\d[\w-]*|(?:USD|EUR|GBP|CNY)\s*\d[\d,.]*(?:\/[a-z]+)?|FOB|CIF|EXW)\b/g) ?? []
    for (const token of tokens) if (!text.includes(token)) throw new Error(part.id + ' 请保留原值 ' + token)
    texts.delete(part.id)
    return { ...part, text }
  }
  const result = source.map(part => part.kind === 'table'
    ? { ...part, rows: part.rows.map(row => row.map(translate)) } : translate(part))
  if (texts.size) throw new Error('未知译文编号：' + texts.keys().next().value)
  return result
}
