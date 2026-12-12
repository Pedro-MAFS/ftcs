import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { PDFDocument } from 'pdf-lib'
import { TaskContext } from '../../../config/opencode/task-context.mjs'
import { openTaskBridge } from '../../../../desktop/electron/tasks/bridge.ts'
import { documentAccess } from '../../../../desktop/electron/opencode/document-access.ts'

async function start(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-doc-'))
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
    command: process.execPath, args: ['dist/mcp.js'],
    env: { FTCS_TASK_URL: bridge.url, FTCS_DOCUMENT_KEY: bridge.documentKey },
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
    return JSON.parse(text)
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

test('real stdio + plugin + bridge: short PDF, missing text, fresh authorization and content', async t => {
  const { folder, call, client, reads } = await start(t)
  const file = path.join(folder, '目录.pdf')
  await pdf(file, ['SF-3 140x22 mm MOQ 500 pcs', '', 'PRICE $9.99'])
  assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), ['document_info', 'document_read', 'document_search'])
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
})
