import assert from 'node:assert/strict'
import test from 'node:test'
import { OfficeTrace } from '../src/office-diagnostics.ts'

test('a Windows cleanup error keeps the primary stage and masks the spawn path', () => {
  const trace = new OfficeTrace()
  trace.stage = 'cli_get'
  const error = Object.assign(new Error('private-output'), {
    code: 'EPERM', syscall: 'spawn C:\\Users\\private-user\\OfficeCLI.exe',
  })
  const locked = { code: 'EBUSY', errno: -4082, syscall: 'unlink', path: 'private-file.docx' }
  trace.cleanupFailed(locked)
  const { line } = trace.failure('document_info', 'private-name.docx', new Error('读取失败', { cause: error }), false)
  assert.match(line, /stage=cli_get code=EPERM syscall=spawn cleanup=\(code=EBUSY errno=-4082 syscall=unlink\)/)
  assert.doesNotMatch(line, /private|Users|\.exe/)
  const other = new OfficeTrace()
  other.stage = 'temp_cleanup'
  const cleanup = other.failure('document_render', 'private-name.PPTX', locked, false)
  assert.match(cleanup.line, /format=pptx stage=temp_cleanup code=EBUSY/)
  assert.match(cleanup.fallback, /清理/)
  assert.doesNotMatch(cleanup.line, /cleanup=\(|private/)
  assert.equal(other.failure('document_info', 'file.pdf', locked, false), undefined)
})
