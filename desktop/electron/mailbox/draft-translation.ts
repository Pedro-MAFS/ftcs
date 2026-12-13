import { createRequire } from 'node:module'
import type { TranslationSection } from '../../shared/mail-translation'
import type { Draft, DraftInput } from './compose-types'

const requireModule = createRequire(import.meta.url)

// Keep the same plain-text representation as MailBodyEditor, including blank lines and table cells.
function plain(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? ''
  if (node.nodeName === 'BR') return '\n'
  if (node.nodeName === 'IMG') return '[图片]'
  if (node.nodeName === 'TABLE') {
    const rows = Array.from((node as HTMLTableElement).rows, row =>
      Array.from(row.cells, plain).join('\t')).join('\n')
    return rows.trim() ? rows : '[表格]'
  }
  const children = Array.from(node.childNodes)
  const block = children.some(child => ['P', 'UL', 'OL', 'LI', 'TABLE'].includes(child.nodeName))
  return children.map(plain).join(block ? '\n' : '')
}

export function prepareDraftTranslation(draft: Draft) {
  const original: DraftInput = {
    mode: draft.mode, quoted_message_id: draft.quoted_message_id,
    new_subject_override: draft.new_subject_override, reply_subject_override: draft.reply_subject_override,
    text_body: draft.text_body, html_body: draft.html_body, template_applied: draft.template_applied,
  }
  const sections: TranslationSection[] = []
  // Repeat the same traversal on commit. No DOM or image data is sent to the model.
  function mapText(translated?: TranslationSection[]) {
    const edit = { ...original }
    let index = 0
    function replace(value: string, kind: 'subject' | 'paragraph' = 'paragraph') {
      return value.replace(/[^\r\n]+/g, line => {
        const text = line.trim()
        if (!text) return line
        const id = 'b' + index
        const part = translated?.[index]
        index++
        if (!translated) {
          sections.push({ kind, id, text })
          return line
        }
        if (!part || part.kind !== kind || part.id !== id || /[\r\n\0]/.test(part.text))
          throw new Error('请按原文块提交单行译文：' + id)
        return line.replace(text, () => part.text)
      })
    }
    const subject = edit.mode === 'new' ? 'new_subject_override' : 'reply_subject_override'
    if (edit[subject]) edit[subject] = replace(edit[subject], 'subject')
    if (!edit.html_body) {
      edit.text_body = replace(edit.text_body)
    } else {
      const { JSDOM } = requireModule('jsdom') as typeof import('jsdom')
      const doc = new JSDOM('<body>' + edit.html_body).window.document
      try {
        const walker = doc.createTreeWalker(doc.body, doc.defaultView!.NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode())
          node.textContent = replace(node.textContent ?? '')
        if (translated) {
          edit.html_body = doc.body.innerHTML
          edit.text_body = plain(doc.body)
        }
      } finally { doc.defaultView?.close() }
    }
    return edit
  }
  mapText()
  if (!sections.length) throw new Error('请先输入要翻译的文字。')
  return { sections, original, apply: (translation: TranslationSection[]) => mapText(translation) }
}
