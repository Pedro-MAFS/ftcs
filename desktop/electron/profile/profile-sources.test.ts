import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { mergeSourceInputs, type SourcesManifest } from '../../../workspace/mcp-servers/lead-store/src/profile-sources'

const manifest: SourcesManifest = {
  product_id: 'prod_20260818_001',
  created_at: '2026-08-18T00:00:00.000Z',
  files: ['data/products/prod_20260818_001/inputs/绿森/地板/说明.md'],
  source_inputs: [
    {
      type: 'website',
      library_path: '绿森/地板/www.example.com.md',
      url: 'https://www.example.com',
    },
    { type: 'file', library_path: '绿森/地板/说明.md' },
  ],
}

describe('mergeSourceInputs', () => {
  it('matches a bookmarked homepage and preserves distinct inner pages', () => {
    const url = 'https://www.lvsenwpc.com'
    const homepage = { type: 'website', url: url + '/', note: '公司简介', crawled_at: manifest.created_at }
    const pages = ['/catalog', '/catalog/', '/catalog?id=1', '/catalog?id=2', '/catalog#details']
      .map(path => ({ type: 'website', url: url + path }))
    const merged = mergeSourceInputs([homepage, ...pages, pages[0]], {
      source_inputs: [{ type: 'website', url }, { type: 'website', url: 'https://WWW.LVSENWPC.COM:443/' }],
    })
    assert.deepEqual(merged, [homepage, ...pages])
  })

  it('fills missing sources without treating bookmark selection as a website crawl', () => {
    const merged = mergeSourceInputs([], manifest)
    assert.deepEqual(merged, [
      {
        type: 'website',
        url: 'https://www.example.com',
      },
      {
        type: 'file',
        path: 'data/products/prod_20260818_001/inputs/绿森/地板/说明.md',
        uploaded_at: '2026-08-18T00:00:00.000Z',
      },
    ])
  })

  it('drops bookmark markdown recorded as a file and keeps extra crawled URLs', () => {
    const merged = mergeSourceInputs(
      [
        { type: 'website', url: 'https://www.example.com', crawled_at: 'keep-me' },
        { type: 'website', url: 'https://www.example.com/about', crawled_at: 'inner' },
        {
          type: 'file',
          path: 'data/products/prod_20260818_001/inputs/绿森/地板/www.example.com.md',
        },
      ],
      manifest,
    )
    assert.deepEqual(merged, [
      { type: 'website', url: 'https://www.example.com', crawled_at: 'keep-me' },
      { type: 'website', url: 'https://www.example.com/about', crawled_at: 'inner' },
      {
        type: 'file',
        path: 'data/products/prod_20260818_001/inputs/绿森/地板/说明.md',
        uploaded_at: '2026-08-18T00:00:00.000Z',
      },
    ])
  })

  it('leaves manual drafts unchanged', () => {
    const manual = [{ type: 'manual', note: '手工创建草稿' }]
    assert.deepEqual(mergeSourceInputs(manual, manifest), manual)
  })

  it('maps office library_path to original path despite old manifest', () => {
    const officeManifest: SourcesManifest = {
      product_id: 'prod_1',
      created_at: '2026-08-18T00:00:00.000Z',
      files: ['data/products/prod_1/inputs/绿森/地板/说明.docx.txt'],
      source_inputs: [{ type: 'file', library_path: '绿森/地板/说明.docx' }],
    }
    const merged = mergeSourceInputs([{ type: 'file', path: officeManifest.files![0] }], officeManifest)
    assert.deepEqual(merged, [
      {
        type: 'file',
        path: 'data/products/prod_1/inputs/绿森/地板/说明.docx',
        uploaded_at: '2026-08-18T00:00:00.000Z',
      },
    ])
  })

  it('maps pdf library_path to original path despite old manifest', () => {
    const pdfManifest: SourcesManifest = {
      product_id: 'prod_1',
      created_at: '2026-08-18T00:00:00.000Z',
      files: ['data/products/prod_1/inputs/绿森/目录.pdf.txt'],
      source_inputs: [{ type: 'file', library_path: '绿森/目录.pdf' }],
    }
    const merged = mergeSourceInputs([], pdfManifest)
    assert.deepEqual(merged, [
      {
        type: 'file',
        path: 'data/products/prod_1/inputs/绿森/目录.pdf',
        uploaded_at: '2026-08-18T00:00:00.000Z',
      },
    ])
  })

  it('maps image library_path to original image path', () => {
    const imageManifest: SourcesManifest = {
      product_id: 'prod_1',
      created_at: '2026-08-18T00:00:00.000Z',
      files: ['data/products/prod_1/inputs/绿森/样品图.jpg'],
      source_inputs: [{ type: 'file', library_path: '绿森/样品图.jpg' }],
    }
    const merged = mergeSourceInputs([], imageManifest)
    assert.deepEqual(merged, [
      {
        type: 'file',
        path: 'data/products/prod_1/inputs/绿森/样品图.jpg',
        uploaded_at: '2026-08-18T00:00:00.000Z',
      },
    ])
  })
})
