import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { documentVisionEnabled } from '../config/model-vision'
import { applyUserPrefsToOpenCodeConfig } from '../config/user-opencode-prefs'
import { ensureOfficialModelsCacheForStartup } from './official-models-bootstrap'
import {
  clearOfficialModelsCache,
  getOfficialModelsCachePath,
  readPersistedOfficialModelsCache,
} from './official-models-cache'

const tempDirs: string[] = []

function makeWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-official-models-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  clearOfficialModelsCache()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('ensureOfficialModelsCacheForStartup', () => {
  it('fetches gateway models on cold start, persists cache, and enables document vision', async () => {
    const workspaceRoot = makeWorkspace()
    let calls = 0
    const env = {
      FTCS_CHANNEL_MODE: 'official',
      FTCS_GATEWAY_API_KEY: 'sk-test',
      FTCS_MODEL: 'deepseek/deepseek-flash',
      FTCS_SMALL_MODEL: 'deepseek/deepseek-flash',
      FTCS_TOKEN_GATEWAY_BASE_URL: 'https://token.example.com/v1',
    }

    const result = await ensureOfficialModelsCacheForStartup({
      workspaceRoot,
      env,
      fetchModels: async () => {
        calls++
        return {
          ok: true,
          models: [
            {
              id: 'deepseek-flash',
              ownedBy: 'deepseek',
              inputTypes: ['txt', 'image'],
              outputTypes: ['txt'],
            },
          ],
        }
      },
    })

    assert.equal(result.source, 'gateway')
    assert.equal(result.count, 1)
    assert.equal(calls, 1)
    assert.ok(fs.existsSync(getOfficialModelsCachePath(workspaceRoot)))

    const config = applyUserPrefsToOpenCodeConfig({}, env)
    assert.equal(documentVisionEnabled(config), true)

    // Warm restart reuses in-memory cache without re-fetching
    const warm = await ensureOfficialModelsCacheForStartup({
      workspaceRoot,
      env,
      fetchModels: async () => {
        calls++
        throw new Error('should not fetch when memory cache is warm')
      },
    })
    assert.equal(warm.source, 'memory')
    assert.equal(calls, 1)
  })

  it('hydrates persisted disk cache when cold start cannot reach gateway', async () => {
    const workspaceRoot = makeWorkspace()
    const env = {
      FTCS_CHANNEL_MODE: 'official',
      FTCS_GATEWAY_API_KEY: 'sk-test',
      FTCS_MODEL: 'deepseek/deepseek-flash',
      FTCS_TOKEN_GATEWAY_BASE_URL: 'https://token.example.com/v1',
    }

    await ensureOfficialModelsCacheForStartup({
      workspaceRoot,
      env,
      fetchModels: async () => ({
        ok: true,
        models: [
          {
            id: 'deepseek-flash',
            ownedBy: 'deepseek',
            inputTypes: ['txt', 'image'],
            outputTypes: ['txt'],
          },
        ],
      }),
    })

    // Simulate fresh app restart with empty memory cache and offline network
    clearOfficialModelsCache()

    const offline = await ensureOfficialModelsCacheForStartup({
      workspaceRoot,
      env,
      fetchModels: async () => ({
        ok: false,
        code: 'network',
        message: '暂时联系不上官方服务，请检查网络后重试',
      }),
    })

    assert.equal(offline.source, 'disk-cache')
    assert.equal(offline.count, 1)

    const config = applyUserPrefsToOpenCodeConfig({}, env)
    assert.equal(documentVisionEnabled(config), true)

    // Different gateway baseUrl must not reuse stale cache
    assert.equal(
      readPersistedOfficialModelsCache(workspaceRoot, 'https://other.example.com/v1'),
      null,
    )
  })

  it('skips priming for custom channel or missing gateway key', async () => {
    const workspaceRoot = makeWorkspace()
    let calls = 0
    const fetchModels = async () => {
      calls++
      return { ok: true as const, models: [] }
    }

    const custom = await ensureOfficialModelsCacheForStartup({
      workspaceRoot,
      env: { FTCS_CHANNEL_MODE: 'custom', FTCS_GATEWAY_API_KEY: 'sk-test' },
      fetchModels,
    })
    const unprovisioned = await ensureOfficialModelsCacheForStartup({
      workspaceRoot,
      env: { FTCS_CHANNEL_MODE: 'official' },
      fetchModels,
    })

    assert.equal(custom.source, 'skipped')
    assert.equal(unprovisioned.source, 'skipped')
    assert.equal(calls, 0)
  })
})
