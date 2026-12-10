import { readRelease } from '../site/site-publish'
import { siteUrl } from './site-content'

type Domains = { accountId: string; project: string; subdomain: string; domains: Array<{ name: string; status: string }> }
export async function productionAddresses(root: string, listDomains: (root: string) => Promise<Domains>) {
  const { lastOnline, cloudflare, target } = readRelease(root)
  const addresses: string[] = []
  if (!lastOnline || !target || lastOnline.target.id !== target.id || lastOnline.target.branch !== target.branch ||
      lastOnline.project !== cloudflare?.project || lastOnline.accountId !== cloudflare?.accountId) return { addresses }
  const published = siteUrl(lastOnline.url)
  if (!/^[a-z0-9-]+\.pages\.dev$/i.test(published.hostname)) return { addresses }
  addresses.push(published.origin + '/')
  let addressNotice: string | undefined
  try {
    const current = await listDomains(root)
    if (current.project !== lastOnline.project || current.accountId !== lastOnline.accountId ||
        current.subdomain !== published.hostname) return { addresses: [], addressNotice: '发布项目已变化，请刷新。' }
    for (const domain of current.domains) {
      if (domain.status === 'active') addresses.push(siteUrl('https://' + domain.name).origin + '/')
    }
  } catch {
    addressNotice = '暂时无法确认自有域名，请检查 Cloudflare 连接后刷新。'
  }
  const latest = readRelease(root)
  if (latest.cloudflare?.accountId !== lastOnline.accountId || latest.cloudflare.project !== lastOnline.project ||
      latest.target?.id !== target.id || latest.target.branch !== target.branch)
    return { addresses: [], addressNotice: '发布目标已变化，请刷新。' }
  return { addresses: [...new Set(addresses)], addressNotice }
}
