import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { resolveHorizontalWheelDelta } from './horizontal-wheel'

describe('resolveHorizontalWheelDelta', () => {
  it('横向溢出时将纵向鼠标滚轮转换为水平像素增量', () => {
    assert.equal(
      resolveHorizontalWheelDelta({
        deltaX: 0,
        deltaY: 100,
        deltaMode: 0,
        scrollWidth: 900,
        clientWidth: 400,
      }),
      100,
    )
    assert.equal(
      resolveHorizontalWheelDelta({
        deltaX: 0,
        deltaY: -3,
        deltaMode: 1,
        scrollWidth: 900,
        clientWidth: 400,
      }),
      -72,
    )
    assert.equal(
      resolveHorizontalWheelDelta({
        deltaX: 0,
        deltaY: 1,
        deltaMode: 2,
        scrollWidth: 900,
        clientWidth: 400,
      }),
      400,
    )
  })

  it('未溢出、缩放手势或本来就是横向滑动时不拦截', () => {
    assert.equal(
      resolveHorizontalWheelDelta({
        deltaX: 0,
        deltaY: 100,
        scrollWidth: 400,
        clientWidth: 400,
      }),
      null,
    )
    assert.equal(
      resolveHorizontalWheelDelta({
        deltaX: 0,
        deltaY: 100,
        ctrlKey: true,
        scrollWidth: 900,
        clientWidth: 400,
      }),
      null,
    )
    assert.equal(
      resolveHorizontalWheelDelta({
        deltaX: 40,
        deltaY: 10,
        scrollWidth: 900,
        clientWidth: 400,
      }),
      null,
    )
  })
})

describe('邮件审核联系人栏防压缩布局约束', () => {
  it('recipient-chips 保持单行横向滚动且禁止被纵向压缩，下方内容独立滚动', () => {
    const css = readFileSync(new URL('../styles/main.css', import.meta.url), 'utf8')
    const previewBlock = css.slice(
      css.indexOf('.email-preview {'),
      css.indexOf('.email-preview--empty {'),
    )
    assert.match(previewBlock, /overflow:\s*hidden;/)

    const contentBlock = css.slice(
      css.indexOf('.email-preview__content {'),
      css.indexOf('.email-preview__toolbar {'),
    )
    assert.match(contentBlock, /min-height:\s*0;/)
    assert.match(contentBlock, /overflow-y:\s*auto;/)

    const chipsBlock = css.slice(
      css.indexOf('.recipient-chips {'),
      css.indexOf('.recipient-chips::-webkit-scrollbar'),
    )
    assert.match(chipsBlock, /flex:\s*0\s+0\s+auto;|flex-shrink:\s*0;/)
    assert.match(chipsBlock, /flex-wrap:\s*nowrap;/)
    assert.match(chipsBlock, /overflow-x:\s*auto;/)
    assert.match(chipsBlock, /overflow-y:\s*hidden;/)
  })
})
