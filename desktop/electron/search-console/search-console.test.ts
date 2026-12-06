import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { coversProduction, type SearchAction, type SearchProperty } from '../../shared/search-console'
import { GoogleApiError, SearchGoogleApi } from './google'
import { SearchConsoleService } from './service'
import { checkSitemap, containsTag, mapsFromRobots, prepareHome, siteUrl } from './site-content'
import { productionAddresses } from './addresses'

const site = 'https://shop.example.com/'
const token = 'my_Google-token'
const tag = '<meta name="google-site-verification" content="' + token + '">'
const original = '<html><head><meta name="google-site-verification" content="another"></head><body>首页</body></html>'
const xml = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' + site + '</loc></url></urlset>'

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-search-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'website'))
  const home = path.join(root, 'website/index.html')
  fs.writeFileSync(home, original)
  const env = { sub: 'google-1', html: original, xml, addresses: [site], currentRoot: root, loseMapReply: false,
    failAdd: false, waitTag: async () => {}, verifyCount: 0, mapCount: 0, apiCount: 0 }
  const properties = new Map<string, string>()
  const maps = new Set<string>()
  const api = {
    properties: async () => [...properties].map(([siteUrl, permissionLevel]) => ({ siteUrl, permissionLevel })),
    property: async (siteUrl: string): Promise<SearchProperty> => {
      if (!properties.has(siteUrl)) throw new GoogleApiError(404, 'notFound', 'missing')
      return { siteUrl, permissionLevel: properties.get(siteUrl)! }
    },
    tag: async () => { await env.waitTag(); return tag },
    verify: async () => { env.verifyCount++ },
    add: async (siteUrl: string) => { if (env.failAdd) throw new Error('添加未确认'); properties.set(siteUrl, 'siteOwner') },
    maps: async () => [...maps].map(path => ({ path, lastSubmitted: '2026-12-06T00:00:00Z' })),
    submit: async (_site: string, url: string) => { env.mapCount++; maps.add(url); if (env.loseMapReply) throw new Error('提交结果未知') },
  }
  const credentials = {
    authorize: async () => ({ sub: env.sub, email: 'test@example.com', tokens: { accessToken: 'token1', refreshToken: 'token2', expiresAt: Date.now() } }),
    save() {}, clear() {}, api: async () => { env.apiCount++; return api },
  }
  function start() {
    return new SearchConsoleService(credentials, async () => ({ addresses: env.addresses }),
      r => { if (env.currentRoot !== r) throw new Error('工作区已切换') },
      async url => url === site ? env.html : url.endsWith('robots.txt') ? 'Sitemap: ' + site + 'store-map.xml' : env.xml)
  }
  let service = start()
  return { root, home, env, api, properties, maps, credentials,
    get service() { return service }, restart() { service = start() },
    run: (action: SearchAction) => service.run(root, service.snapshot(root).revision, action) }
}

test('绑定已有域资源，限制正式地址，受限用户可读，换账号和断开连接后停止使用旧绑定', async t => {
  const f = fixture(t)
  const domain = 'sc-domain:example.com'
  f.properties.set(domain, 'siteRestrictedUser')
  f.properties.set('sc-domain:badexample.com', 'siteOwner')
  const connected = await f.run({ kind: 'connect' })
  assert.deepEqual(connected.properties, [{ siteUrl: domain, permissionLevel: 'siteRestrictedUser' }])
  const result = await f.run({ kind: 'bind', property: domain, productionUrl: site })
  assert.equal(result.binding?.productionUrl, site)
  assert.equal(result.setup?.mapUrl, site + 'store-map.xml')
  assert.equal(fs.readFileSync(f.home, 'utf8'), original)
  f.restart()
  assert.equal((await f.service.getActiveBinding(f.root)).id, result.binding?.id)
  f.env.addresses = ['https://new.example.com/']
  await assert.rejects(f.service.getActiveBinding(f.root), /正式网址/)
  const changed = await f.run({ kind: 'refresh' })
  assert.match(changed.error!, /重新选择/)
  f.env.sub = 'google-2'
  assert.equal((await f.run({ kind: 'connect' })).binding, undefined)
  assert.equal((await f.run({ kind: 'disconnect' })).account, undefined)
  assert.doesNotMatch(fs.readFileSync(path.join(f.root, '.ftcs/search-console.json'), 'utf8'), /token1|token2/)
})

test('新增流程跨重启恢复；核对线上标签、验证和添加分开落盘；地图结果未知可核对', async t => {
  const f = fixture(t)
  await f.run({ kind: 'connect' })
  const prepare = () => f.run({ kind: 'prepare', productionUrl: site })
  assert.equal((await prepare()).setup?.onlineTag, false)
  assert.equal((await prepare()).setup?.localTag, 'ready')
  assert.equal(fs.readFileSync(f.home, 'utf8').split(token).length, 2)
  assert.match(fs.readFileSync(f.home, 'utf8'), /content="another"/)
  assert.equal((await f.run({ kind: 'verify' })).binding, undefined)
  assert.equal(f.env.verifyCount, 0)
  f.restart()
  f.env.html = fs.readFileSync(f.home, 'utf8')
  assert.equal((await f.run({ kind: 'refresh' })).setup?.onlineTag, true)
  f.env.failAdd = true
  assert.ok((await f.run({ kind: 'verify' })).setup?.verifiedAt)
  f.restart()
  f.env.failAdd = false
  assert.ok((await f.run({ kind: 'verify' })).binding)
  assert.equal(f.env.verifyCount, 1)
  const submit = () => f.run({ kind: 'submit', url: site + 'map.xml' })
  f.env.xml = '<html><body>fallback</body></html>'
  assert.match((await submit()).error!, /地图|sitemap/)
  assert.ok(await f.service.getActiveBinding(f.root))
  assert.equal(f.env.mapCount, 0)
  f.env.xml = xml
  f.env.loseMapReply = true
  assert.match((await submit()).error!, /结果未知/)
  f.restart()
  assert.ok((await submit()).setup?.submittedAt)
  assert.equal(f.env.mapCount, 1)
})

test('切换工作区时迟到的 Google 结果不会修改首页，重复运行和旧修订会拒绝', async t => {
  const f = fixture(t)
  await f.run({ kind: 'connect' })
  let release!: () => void
  let entered!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { entered = resolve })
  f.env.waitTag = async () => { entered(); await pending }
  const run = f.run({ kind: 'prepare', productionUrl: site })
  await started
  assert.equal((await f.run({ kind: 'prepare', productionUrl: site })).busy, 'prepare')
  await assert.rejects(f.run({ kind: 'verify' }), /正在执行/)
  f.env.currentRoot = 'other'
  release()
  await assert.rejects(run, /工作区/)
  assert.equal(fs.readFileSync(f.home, 'utf8'), original)
  f.env.currentRoot = f.root
  await assert.rejects(f.service.run(f.root, 0, { kind: 'disconnect' }), /已更新/)
})

test('只接受属于正式站点的地址和有效地图，自定义项目的手工标签入口保留文件原样', t => {
  const f = fixture(t)
  assert.ok(coversProduction('sc-domain:example.com', site))
  assert.ok(!coversProduction('sc-domain:example.com', 'https://badexample.com/'))
  assert.ok(!coversProduction(site + 'product', site + 'products/1'))
  assert.ok(!coversProduction('http://shop.example.com/', site))
  assert.throws(() => siteUrl('https://localhost/'))
  assert.throws(() => siteUrl('https://another.example.net/', site))
  assert.deepEqual(mapsFromRobots('Sitemap: https://other.example/s.xml\nSitemap: ' + site + 'a.xml', site), [site + 'a.xml'])
  assert.throws(() => checkSitemap(xml.replace(site, 'https://other.example/'), site))
  checkSitemap(xml, site)
  assert.equal(containsTag('<html><body>' + tag + '</body></html>', token), false)
  fs.writeFileSync(f.home, '<div>自定义项目</div>')
  assert.equal(prepareHome(f.root, token), 'manual')
  assert.equal(fs.readFileSync(f.home, 'utf8'), '<div>自定义项目</div>')
})

test('正式地址来自匹配的生产部署和已启用域名；待验证域名和以前的项目不可选', async t => {
  const f = fixture(t)
  const dir = path.join(f.root, '.ftcs')
  fs.mkdirSync(dir)
  const file = path.join(dir, 'site-release.json')
  const record = { version: 1, createdRepositories: [], target: { id: 7, branch: 'main' },
    cloudflare: { accountId: 'a', project: 'shop' }, lastOnline: { accountId: 'a', project: 'shop',
      target: { id: 7, branch: 'main' }, url: 'https://shop.pages.dev' } }
  const list = async () => ({ ...record.cloudflare, subdomain: 'shop.pages.dev',
    domains: [{ name: 'shop.example.com', status: 'active' }, { name: 'new.example.com', status: 'pending' }] })
  fs.writeFileSync(file, JSON.stringify(record))
  assert.deepEqual((await productionAddresses(f.root, list)).addresses, ['https://shop.pages.dev/', site])
  record.target.id = 9
  fs.writeFileSync(file, JSON.stringify(record))
  assert.deepEqual((await productionAddresses(f.root, list)).addresses, [])
})

test('Google API 的验证请求、资源和地图路径及无正文的 PUT 成功响应', async t => {
  const calls: { url: string; method: string; body?: string }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method!, body: init.body as string })
    return init.method === 'PUT' ? new Response(null, { status: 204 }) : Response.json({ token: tag })
  })
  const api = new SearchGoogleApi('test', new AbortController().signal)
  assert.equal(await api.tag(site), tag)
  await api.verify(site)
  await api.add(site)
  await api.submit(site, site + 'sitemap.xml')
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].url, 'https://www.googleapis.com/siteVerification/v1/token')
  assert.deepEqual(JSON.parse(calls[0].body!), { site: { type: 'SITE', identifier: site }, verificationMethod: 'META' })
  assert.equal(calls[1].method, 'POST')
  assert.equal(calls[1].url, 'https://www.googleapis.com/siteVerification/v1/webResource?verificationMethod=META')
  assert.ok(calls[2].url.endsWith('/sites/' + encodeURIComponent(site)))
  assert.ok(calls[3].url.endsWith('/sitemaps/' + encodeURIComponent(site + 'sitemap.xml')))
})

test('Search Console 申请两项业务权限并核对授权返回的 scopes 和 Google 身份', async t => {
  const { authorizeGoogle } = await import('../auth/google-desktop')
  const config = { label: 'Search Console' as const, clientId: 'test.apps.googleusercontent.com', secret: '',
    scopes: ['https://www.googleapis.com/auth/webmasters', 'https://www.googleapis.com/auth/siteverification.verify_only'],
    reauthCode: 'SEARCH_REAUTH', configKey: 'FTCS_SEARCH_CONSOLE_CLIENT_ID' }
  const localFetch = globalThis.fetch
  let allowed = config.scopes
  t.mock.method(globalThis, 'fetch', async (url: string) => url.includes('userinfo') ?
    Response.json({ email: 'owner@example.com', email_verified: true, sub: 'google-1' }) :
    Response.json({ access_token: 'test', refresh_token: 'offline', expires_in: 3600, scope: allowed.join(' ') }))
  async function open(url: string) {
    const params = new URL(url).searchParams
    assert.equal(params.get('scope'), ['openid', 'email', ...config.scopes].join(' '))
    assert.equal(params.get('code_challenge_method'), 'S256')
    const callback = new URL(params.get('redirect_uri')!)
    callback.searchParams.set('state', params.get('state')!)
    callback.searchParams.set('code', 'code')
    assert.equal((await localFetch(callback)).status, 200)
  }
  const signal = new AbortController().signal
  assert.equal((await authorizeGoogle(config, open, signal)).sub, 'google-1')
  allowed = [config.scopes[0]]
  await assert.rejects(authorizeGoogle(config, open, signal), { code: 'SEARCH_REAUTH' })
  await assert.rejects(authorizeGoogle({ ...config, clientId: '' }, open, signal), /尚未配置/)
})
