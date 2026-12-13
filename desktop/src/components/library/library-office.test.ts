import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  hasOfficeGateFiles,
  isOfficeGateFile,
  isLegacyOfficeFile,
  legacyOfficeHint,
  listOfficeGateFiles,
  stripOfficeGateFiles,
} from './library-office'

describe('library-office', () => {
  it('only prompts for OfficeCLI for modern formats', () => {
    assert.equal(isOfficeGateFile('绿森/说明.DOCX'), true)
    assert.equal(isOfficeGateFile('a/报价.Xlsx'), true)
    assert.equal(isOfficeGateFile('deck.Pptx'), true)
    assert.equal(isOfficeGateFile('说明.pdf'), false)
    assert.equal(isOfficeGateFile('老.doc'), false)
    assert.equal(isOfficeGateFile('表.xls'), false)
    assert.equal(isOfficeGateFile('说明.md'), false)
  })

  it('explains each legacy format once without including unrelated files', () => {
    const paths = ['目录/旧.doc', '报价.XLS', '介绍.Ppt', '旧.DOC', '新.docx', '文档.pdf', 'a.doc/图片.png']
    assert.deepEqual(paths.filter(isLegacyOfficeFile), paths.slice(0, 4))
    assert.equal(hasOfficeGateFiles(paths.slice(0, 4)), false)
    assert.match(legacyOfficeHint(paths), /\.doc → \.docx、\.xls → \.xlsx、\.ppt → \.pptx）/)
    assert.equal(legacyOfficeHint(paths.slice(4)), '')
  })

  it('lists and strips mixed paths with Chinese names', () => {
    const paths = [
      '绿森/地板/说明.docx',
      '绿森/地板/readme.md',
      '绿森/地板/报价 xlsx.xlsx',
      '绿森/地板/图.jpg',
    ]
    assert.deepEqual(listOfficeGateFiles(paths), [
      '绿森/地板/说明.docx',
      '绿森/地板/报价 xlsx.xlsx',
    ])
    assert.equal(hasOfficeGateFiles(paths), true)
    assert.deepEqual(stripOfficeGateFiles(paths), [
      '绿森/地板/readme.md',
      '绿森/地板/图.jpg',
    ])
    assert.equal(hasOfficeGateFiles(stripOfficeGateFiles(paths)), false)
  })
})
