import fs from 'node:fs'
import path from 'node:path'
import https from 'node:https'
import dns from 'node:dns/promises'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { gunzipSync } from 'node:zlib'
import { randomUUID } from 'node:crypto'
import { JSDOM } from 'jsdom'

export function siteUrl(raw: string, origin?: string) {
  const url = new URL(raw)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname) || isIP(url.hostname) ||
    (origin && url.origin !== new URL(origin).origin)) throw new Error('请使用当前正式站点的 HTTPS 地址。')
  return url
}

const privateV4 = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) privateV4.addSubnet(address, prefix)
const publicV6 = new BlockList()
publicV6.addSubnet('2000::', 3, 'ipv6')
const transitionV6 = new BlockList()
transitionV6.addSubnet('2002::', 16, 'ipv6')
transitionV6.addSubnet('2001::', 32, 'ipv6')

// Supply only public DNS answers to the socket, including both families for dual-stack sites.
const publicLookup: LookupFunction = (host, options, done) => {
  dns.lookup(host, { ...options, all: true }).then(answers => {
    const allowed = answers.filter(({ address, family }) => family === 4 ? !privateV4.check(address) :
      publicV6.check(address, 'ipv6') && !transitionV6.check(address, 'ipv6'))
    if (!allowed.length) return done(new Error('正式网址未解析到公网地址。'), [])
    if (options.all) done(null, allowed)
    else done(null, allowed[0].address, allowed[0].family)
  }, error => done(error, []))
}

export async function readPublicSite(raw: string, origin: string, signal: AbortSignal, limit = 4 * 1024 * 1024): Promise<string> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12000)])
  let url = siteUrl(raw, origin)
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      const request = https.get(url, { lookup: publicLookup, agent: false, signal: deadline }, resolve)
      request.on('error', reject)
    })
    if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0) && response.headers.location) {
      response.destroy()
      url = siteUrl(new URL(response.headers.location, url).href, origin)
      continue
    }
    if (response.statusCode !== 200) {
      response.destroy()
      throw new Error('线上地址返回 HTTP ' + response.statusCode + '。')
    }
    const parts = []
    let length = 0
    for await (const chunk of response) {
      length += chunk.length
      if (length > limit) { response.destroy(); throw new Error('线上文件超出检查大小限制。') }
      parts.push(Buffer.from(chunk))
    }
    const bytes = Buffer.concat(parts)
    return (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes, { maxOutputLength: limit }) : bytes).toString('utf8')
  }
  throw new Error('正式网址重定向次数过多。')
}

const tagName = 'google-site-verification'
export function verificationToken(markup: string): string {
  const token = JSDOM.fragment(markup).querySelector('meta[name="google-site-verification"]')?.getAttribute('content')
  if (!token || !/^[A-Za-z0-9_=-]{1,512}$/.test(token)) throw new Error('Google 返回的验证标签格式无效。')
  return token
}

export function containsTag(html: string, token: string) {
  const doc = new JSDOM(html).window.document
  return [...doc.head.querySelectorAll('meta')].some(meta => meta.name === tagName && meta.content === token)
}

export function prepareHome(root: string, token: string): 'manual' | 'ready' {
  const dir = path.join(root, 'website')
  const file = path.join(dir, 'index.html')
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ||
      !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return 'manual'
  const source = fs.readFileSync(file, 'utf8')
  const dom = new JSDOM(source, { includeNodeLocations: true })
  const head = dom.window.document.head
  if ([...head.querySelectorAll('meta')].some(meta => meta.name === tagName && meta.content === token)) return 'ready'
  const location = dom.nodeLocation(head) as { endTag?: { startOffset: number } } | null
  const end = location?.endTag
  if (!end) return 'manual'
  const markup = '<meta name="google-site-verification" content="' + token + '" />'
  const updated = source.slice(0, end.startOffset) + '  ' + markup + '\n  ' + source.slice(end.startOffset)
  const temp = path.join(dir, '.seo-' + randomUUID() + '.tmp')
  try {
    fs.writeFileSync(temp, updated, { flag: 'wx', mode: fs.statSync(file).mode })
    if (!fs.lstatSync(file).isFile() || fs.readFileSync(file, 'utf8') !== source)
      throw new Error('首页已被修改，请重新准备验证标签。')
    fs.renameSync(temp, file)
  } finally { fs.rmSync(temp, { force: true }) }
  return 'ready'
}

export function mapsFromRobots(text: string, origin: string) {
  const maps = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const value = /^\s*sitemap:\s*([^#\s]+)/i.exec(line)?.[1]
    if (value) try { maps.add(siteUrl(value, origin).href) } catch { /* another site */ }
  }
  return [...maps]
}

export function checkSitemap(xml: string, origin: string) {
  let doc: Document
  try { doc = new JSDOM(xml, { contentType: 'text/xml' }).window.document }
  catch { throw new Error('该地址未返回有效的 XML 站点地图。') }
  const root = doc.documentElement
  const child = root.localName === 'sitemapindex' ? 'sitemap' : 'url'
  if (!['urlset', 'sitemapindex'].includes(root.localName) || root.namespaceURI !== 'http://www.sitemaps.org/schemas/sitemap/0.9')
    throw new Error('该地址未返回有效的 sitemap 或 sitemap index。')
  if (!root.children.length) throw new Error('线上 sitemap 为空，请检查构建时的 SITE_URL 和公开路由。')
  for (const entry of Array.from(root.children)) {
    if (entry.localName !== child) throw new Error('地图条目格式无效。')
    const loc = Array.from(entry.children).find(e => e.localName === 'loc')?.textContent?.trim()
    if (!loc) throw new Error('地图条目缺少网址。')
    siteUrl(loc, origin)
  }
}
