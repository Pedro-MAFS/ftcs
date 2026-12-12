import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { zipSync, strToU8 } from 'fflate'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { decode, encode } from 'fast-png'
import { PDFDocument } from 'pdf-lib'
import { TaskContext } from '../../../config/opencode/task-context.mjs'
import { openTaskBridge } from '../../../../desktop/electron/tasks/bridge.ts'
import { documentAccess } from '../../../../desktop/electron/opencode/document-access.ts'

async function start(t, vision = true, converter = process.env.FTCS_LIBREOFFICE_PATH) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-doc-'))
  // Reproduce a synced workspace: no access to the package's node_modules.
  const entry = path.join(root, 'dist', 'mcp.js')
  fs.mkdirSync(path.dirname(entry))
  fs.copyFileSync('dist/mcp.js', entry)
  fs.copyFileSync('package.json', path.join(root, 'package.json'))
  const folder = path.join(root, 'data/library/files/中文 目录')
  fs.mkdirSync(folder, { recursive: true })
  let reads = 0
  const bridge = await openTaskBridge(() => ({
    disconnect() {}, authorize(id) { assert.equal(id.sessionID, 'current') },
    documentGrant(_id, file) {
      return { ...documentAccess(root, file, undefined, []), officeCli: process.env.FTCS_OFFICECLI_PATH }
    },
    documentRead() { reads++ },
  }))
  const client = new Client({ name: 'test-reader', version: '1' })
  t.after(async () => {
    await client.close()
    bridge.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  process.env.FTCS_TASK_URL = bridge.url
  process.env.FTCS_TASK_PLUGIN_KEY = bridge.pluginKey
  const hook = await TaskContext()
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [entry], cwd: root,
    env: { FTCS_TASK_URL: bridge.url, FTCS_DOCUMENT_KEY: bridge.documentKey, FTCS_DOCUMENT_VISION: vision ? '1' : '0',
      FTCS_LIBREOFFICE_PATH: converter || '' },
  }))
  const call = async (name, file_path, params = {}, expectedError = null) => {
    const args = { file_path, ...params }
    await hook['tool.execute.before']({ tool: 'document-reader_' + name, sessionID: 'current', callID: randomUUID() }, { args })
    const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 90000 })
    const text = response.content[0].text
    if (expectedError) {
      assert.ok(response.isError)
      assert.match(text, expectedError)
      return
    }
    assert.ok(!response.isError, text)
    const value = JSON.parse(text)
    if (response.content.length > 1) {
      const image = response.content[1]
      assert.equal(image.type, 'image')
      assert.equal(image.mimeType, 'image/png')
      value.png = Buffer.from(image.data, 'base64')
      assert.equal(value.png.readUInt32BE(16), value.width)
      assert.equal(value.png.readUInt32BE(20), value.height)
    }
    return value
  }
  return { folder, call, client, reads: () => reads }
}

async function pdf(file, pages) {
  const doc = await PDFDocument.create()
  for (const text of pages) {
    const page = doc.addPage()
    if (text) page.drawText(text)
  }
  fs.writeFileSync(file, await doc.save({ useObjectStreams: false }))
}

test('PDF image and OCR reach the client on the selected page', async t => {
  const { folder, call, reads } = await start(t)
  const file = path.join(folder, 'image.pdf')
  const pdf = await PDFDocument.create()
  const first = pdf.addPage([600, 180])
  first.drawText('PRICE 12345', { x: 60, y: 78, size: 42 })
  fs.writeFileSync(file, await pdf.save({ useObjectStreams: false }))
  const view = await call('document_render', file, { page: 1 })
  assert.equal(view.width, 1600)
  assert.equal(reads(), 1)
  const scan = await PDFDocument.create()
  scan.addPage()
  const second = scan.addPage([600, 180])
  second.drawImage(await scan.embedPng(view.png), {width: 600, height: 180})
  fs.writeFileSync(file, await scan.save({ useObjectStreams: false }))
  assert.equal((await call('document_read', file)).coverage.unavailable, 2)
  const blank = await call('document_render', file, { page: 1 })
  assert.ok(blank.blank && blank.png)
  assert.equal(reads(), 1)
  const both = await call('document_render', file, { page: 2, mode: 'both', language: 'eng' })
  assert.equal(both.total, 2)
  assert.ok(both.png)
  assert.match(both.ocr.text, /12345/)
  const detail = await call('document_render', file, { page: 2, size: 'thumbnail', crop: { x: 0, y: 0, width: 50, height: 100 } })
  assert.equal(detail.width, 480)
  assert.equal(detail.height, 288)
  await call('document_render', file, { page: 3 }, /越界/)
  await call('document_render', file, { crop: { x: 50, y: 0, width: 60, height: 30 } }, /超出/)
  assert.equal(reads(), 3)
})

test('text-only models receive offline OCR, never a PNG or false evidence on empty pages', async t => {
  const { folder, call, reads } = await start(t, false)
  const file = path.join(folder, '扫描.pdf')
  const sample = await PDFDocument.create()
  sample.addPage([480, 140]).drawText('MOQ 5200', { x: 40, y: 50, size: 50 })
  sample.addPage([480, 140])
  fs.writeFileSync(file, await sample.save({ useObjectStreams: false }))
  assert.deepEqual((await call('document_info', file)).render, { image: false, ocr: true, unit: 'page' })
  const view = await call('document_render', file)
  assert.equal(view.png, undefined)
  assert.match(view.ocr.text, /5200/)
  assert.match(view.notice, /未启用图片/)
  assert.equal((await call('document_render', file, { page: 2 })).ocr.text, '')
  assert.equal(reads(), 1)
})

test('missing legacy converter explains the dependency and never reads a sidecar', async t => {
  const { folder, call, reads } = await start(t, true, path.join(os.tmpdir(), randomUUID()))
  const file = path.join(folder, '规格.doc')
  fs.writeFileSync(file, 'legacy')
  fs.writeFileSync(file + '.txt', 'old')
  await call('document_render', file, {}, /LibreOffice/)
  await call('document_read', file, {}, /LibreOffice/)
  assert.equal(reads(), 0)
})

test('real stdio + plugin + bridge: short PDF, missing text, fresh authorization and content', async t => {
  const { folder, call, client, reads } = await start(t)
  const file = path.join(folder, '目录.pdf')
  await pdf(file, ['SF-3 140x22 mm MOQ 500 pcs', '', 'PRICE $9.99'])
  assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), ['document_info', 'document_read', 'document_render', 'document_search'])
  assert.ok((await client.callTool({ name: 'document_read', arguments: { file_path: file } })).isError)
  assert.equal((await call('document_info', file)).total, 3)
  const matches = await call('document_search', file, { query: '$9.99' })
  assert.equal(matches.coverage.unavailable, 1)
  assert.equal(matches.entries.find(b => !b.issue).index, 3)
  assert.equal(reads(), 1)
  const first = await call('document_read', file, { start: 1, end: 1 })
  assert.equal(first.entries.length, 1)
  assert.match(first.entries[0].text, /MOQ 500/)
  await call('document_read', file, { start: 4 }, /越界/)
  await pdf(file, ['updated'])
  assert.equal((await call('document_read', file)).entries[0].text, 'updated')
  fs.unlinkSync(file)
  fs.writeFileSync(file + '.txt', 'old')
  await assert.rejects(call('document_read', file), /原件缺失/)
  fs.writeFileSync(file, 'not a PDF')
  await call('document_read', file, {}, /无法解析/)
})

test('search reaches page 120 beyond 512 KiB and continuations preserve a long page', async t => {
  const { folder, call } = await start(t)
  const file = path.join(folder, '画册.pdf')
  await pdf(file, ['abc '.repeat(5000).trim(), ...Array(118).fill('Z'.repeat(4700)), 'NEEDLE'])
  const found = await call('document_search', file, { query: 'needle' })
  assert.equal(found.entries[0].index, 120)
  const range = { start: 1, end: 1 }
  const first = await call('document_read', file, range)
  assert.ok(first.next_cursor)
  const next = await call('document_read', file, { ...range, cursor: first.next_cursor })
  assert.equal(next.next_cursor, null)
  assert.equal([...first.entries, ...next.entries].map(b => b.text).join(''), 'abc '.repeat(5000).trim())
  await call('document_read', file, { start: 2, cursor: first.next_cursor }, /cursor/)
})

test('OfficeCLI real documents: headings, tables, sheets, sparse prices and slide ranges', {
  skip: !process.env.FTCS_OFFICECLI_PATH,
}, async t => {
  const { folder, call } = await start(t)
  const cli = (...args) => execFileSync(process.env.FTCS_OFFICECLI_PATH, args, { windowsHide: true, timeout: 30000 })
  const [word, excel, ppt] = ['docx', 'xlsx', 'pptx'].map(ext => {
    const file = path.join(folder, '测试.' + ext)
    cli('create', file)
    return file
  })
  cli('add', word, '/body', '--type', 'paragraph', '--prop', 'text=规格', '--prop', 'style=Heading1')
  cli('add', word, '/body', '--type', 'paragraph', '--prop', 'text=SF-3 MOQ 500')
  cli('add', word, '/body', '--type', 'table', '--prop', 'rows=2', '--prop', 'cols=2')
  cli('set', word, '/body/table[1]/tr[1]/tc[1]', '--prop', 'text=厚度')
  cli('set', word, '/body/table[1]/tr[2]/tc[1]', '--prop', 'text=22mm')
  if (process.env.FTCS_TEST_OFFICE_RENDER) {
    const png = path.join(folder, '嵌图.png')
    const data = new Uint8Array(64 * 64 * 3)
    for (let i = 0; i < data.length; i += 3) data[i] = 255
    fs.writeFileSync(png, encode({ width: 64, height: 64, channels: 3, data }))
    cli('add', word, '/body', '--type', 'picture', '--prop', 'src=' + png, '--prop', 'width=1in')
  }
  cli('set', excel, '/Sheet1/B5', '--prop', 'value=SF-3')
  cli('set', excel, '/Sheet1/E5', '--prop', 'value=22')
  cli('set', excel, '/Sheet1/F5', '--prop', 'formula=E5*2')
  cli('add', excel, '/', '--type', 'sheet', '--prop', 'name=报价')
  cli('set', excel, '/报价/C18', '--prop', 'value=7.60')
  cli('add', ppt, '/', '--type', 'slide', '--prop', 'title=标题A')
  cli('add', ppt, '/', '--type', 'slide', '--prop', 'title=标题B')
  cli('add', ppt, '/slide[2]', '--type', 'shape', '--prop', 'text=SF-3')
  // Flush any auto-started OfficeCLI residents before the reader takes its copy.
  for (const file of [word, excel, ppt]) cli('close', file)
  assert.equal((await call('document_info', word)).outline[0].text, '规格')
  assert.match((await call('document_read', word, { start: 3 })).entries[0].text, /R1 C1=厚度.*\nR2 C1=22mm/)
  assert.deepEqual((await call('document_info', excel)).outline.map(b => b.sheet), ['Sheet1', '报价'])
  assert.deepEqual((await call('document_read', excel, { sheet: 'Sheet1', range: 'B5:E6' })).entries.map(b => b.cell), ['B5', 'E5'])
  assert.match((await call('document_read', excel, { sheet: 'Sheet1', range: 'F5' })).entries[0].text, /44/)
  assert.equal((await call('document_search', excel, { query: '7.60' })).entries[0].cell, 'C18')
  await call('document_read', excel, { range: 'B5:E6' }, /sheet/)
  const slides = await call('document_read', ppt, { start: 2, end: 2 })
  assert.equal(slides.entries.length, 1)
  assert.match(slides.entries[0].text, /标题B\nSF-3/)
  const linked = path.join(folder, 'linked.docx')
  fs.writeFileSync(linked, zipSync({ 'word/_rels/document.xml.rels': strToU8('<Relationship Type="image" TargetMode="External" />') }))
  await call('document_render', linked, {}, /外部资源/)
  await call('document_render', excel, { sheet: 'Sheet1', range: 'A1:A80' }, /60 行/)
  await call('document_render', excel, { page: 1 }, /sheet/)
  if (process.env.FTCS_TEST_OFFICE_RENDER) {
    const doc = await call('document_render', word, { page: 1 })
    const bitmap = decode(doc.png)
    assert.ok(bitmap.data.some((r, i, data) =>
      i % 4 === 0 && r > 240 && data[i + 1] < 10 && data[i + 2] < 10), 'Word screenshot must include the embedded red square')
    const sheet = await call('document_render', excel, { sheet: '报价', range: 'B17:D19' })
    assert.ok(sheet.png && sheet.width < 800)
    const slide = await call('document_render', ppt, { page: 2, mode: 'both' })
    assert.ok(slide.png)
    assert.equal(slide.page, 2)
    assert.match(slide.ocr.text, /SF.?3/i)
    await call('document_render', ppt, { page: 10 }, /越界/)
  }
  if (process.env.FTCS_LIBREOFFICE_PATH) {
    for (const [file, ext, needle] of [[word, 'doc', 'MOQ'], [excel, 'xls', 'SF-3'], [ppt, 'ppt', 'SF-3']]) {
      const profile = pathToFileURL(path.join(folder, 'lo-test')).href
      execFileSync(process.env.FTCS_LIBREOFFICE_PATH, ['-env:UserInstallation=' + profile, '--headless',
        '--convert-to', ext, '--outdir', folder, file], { windowsHide: true, timeout: 30000 })
      const old = file.slice(0, -1)
      const original = fs.readFileSync(old)
      const result = await call('document_search', old, { query: needle })
      assert.equal(result.converted_by, 'LibreOffice')
      assert.equal(result.original_format, ext)
      assert.ok(result.entries.some(b => b.text.includes(needle)), JSON.stringify(result).slice(0, 500))
      if (ext === 'doc') {
        const contents = await call('document_read', old)
        assert.ok(contents.entries.some(b => b.type === 'table' && b.text.includes('22mm')))
      }
      assert.deepEqual(fs.readFileSync(old), original)
      if (ext === 'ppt' && process.env.FTCS_TEST_OFFICE_RENDER)
        assert.ok((await call('document_render', old, { page: 2 })).png)
    }
  }
})
