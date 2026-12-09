// Company Knowledge Base: link safety (SSRF), redirects, size limits and HTML
// to text. Run: node --test supabase/functions/_shared/knowledge/knowledge.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LinkError, checkUrl, fetchLink, htmlToText, isPrivateAddress, linkKind, type Fetch } from './link.ts'

test('only public http(s) addresses on default ports are accepted', () => {
  assert.equal(checkUrl('https://www.dmv.ca.gov/portal/lemon-law#top').toString(), 'https://www.dmv.ca.gov/portal/lemon-law')
  assert.ok(checkUrl('http://example.com/a'))
  for (const bad of [
    'ftp://example.com/x', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url',
    'http://localhost/admin', 'http://127.0.0.1/', 'http://10.0.0.5/', 'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0177.0.0.1/', 'http://db.internal/',
    'http://printer.local/', 'http://intranet/', 'https://user:pass@example.com/', 'https://example.com:8443/',
  ]) {
    assert.throws(() => checkUrl(bad), LinkError, bad)
  }
})

test('private and reserved IP ranges are recognised', () => {
  for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '127.0.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
    assert.equal(isPrivateAddress(ip), true, ip)
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '151.101.1.69', '2606:4700::6810:84e5']) assert.equal(isPrivateAddress(ip), false, ip)
})

const page = (status: number, body: string | Uint8Array, headers: Record<string, string> = {}) => () =>
  new Response(body as BodyInit, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } })

function fakeFetch(responses: Array<() => Response>) {
  const urls: string[] = []
  const fn: Fetch = async (url, init) => {
    urls.push(url)
    assert.equal(init?.redirect, 'manual', 'redirects are followed by hand')
    const next = responses.shift()
    if (!next) throw new Error('unexpected fetch ' + url)
    return next()
  }
  return { fn, urls }
}

test('names that resolve to internal addresses are refused (DNS check)', async () => {
  const f = fakeFetch([])
  await assert.rejects(fetchLink('https://evil.example.com/', f.fn, async () => ['10.0.0.7']), /internal addresses/)
  assert.equal(f.urls.length, 0, 'nothing is fetched')
  const ok = fakeFetch([page(200, '<html><body><p>Hello world</p></body></html>')])
  const r = await fetchLink('https://example.com/', ok.fn, async () => ['93.184.216.34'])
  assert.equal(r.contentType, 'text/html')
})

test('every redirect hop is re-checked, and redirect loops stop', async () => {
  const toMeta = fakeFetch([page(302, '', { location: 'http://169.254.169.254/latest/meta-data/' })])
  await assert.rejects(fetchLink('https://example.com/start', toMeta.fn), LinkError)
  assert.equal(toMeta.urls.length, 1)

  const hops = fakeFetch([page(301, '', { location: '/next' }), page(200, 'final page text')])
  const r = await fetchLink('https://example.com/start', hops.fn)
  assert.equal(r.url, 'https://example.com/next')

  const loop = fakeFetch(Array.from({ length: 7 }, () => page(302, '', { location: 'https://example.com/again' })))
  await assert.rejects(fetchLink('https://example.com/again', loop.fn), /too many/)
})

test('large pages and errors are refused', async () => {
  const big = fakeFetch([page(200, 'x'.repeat(2000))])
  await assert.rejects(fetchLink('https://example.com/', big.fn, undefined, 1000), /larger than/)
  const declared = fakeFetch([page(200, 'small', { 'content-length': String(50 * 1024 * 1024) })])
  await assert.rejects(fetchLink('https://example.com/', declared.fn), /larger than/)
  const missing = fakeFetch([page(404, 'nope')])
  await assert.rejects(fetchLink('https://example.com/', missing.fn), /answered 404/)
})

test('HTML becomes readable text without scripts, styles or navigation', () => {
  const { title, text } = htmlToText(`<!doctype html><html><head><title>Song-Beverly Act &amp; FAQ</title><style>p{color:red}</style>
    <script>steal()</script></head><body><nav>Home | About</nav><h1>Lemon Law</h1><p>A vehicle with&nbsp;repeated defects&hellip;</p>
    <ul><li>Four repair attempts</li><li>30 days out of service</li></ul><footer>© Firm</footer></body></html>`)
  assert.equal(title, 'Song-Beverly Act & FAQ')
  assert.match(text, /Lemon Law/)
  assert.match(text, /A vehicle with repeated defects…/)
  assert.match(text, /• Four repair attempts\n• 30 days out of service/)
  assert.doesNotMatch(text, /steal|color:red|Home \| About|© Firm/)
})

test('content types map to how the link is stored', () => {
  assert.equal(linkKind('text/html', 'https://a.com/x'), 'html')
  assert.equal(linkKind('application/pdf', 'https://a.com/x'), 'pdf')
  assert.equal(linkKind('application/octet-stream', 'https://a.com/rules.pdf'), 'pdf')
  assert.equal(linkKind('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'https://a.com/x'), 'docx')
  assert.equal(linkKind('text/plain', 'https://a.com/x'), 'text')
  assert.equal(linkKind('image/png', 'https://a.com/x.png'), null)
  assert.equal(linkKind('application/zip', 'https://a.com/x.zip'), null)
})
