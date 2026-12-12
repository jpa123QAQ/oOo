const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const Module = require('node:module')
const { buildSync } = require('esbuild')
function load(name, imports = {}) {
  const filename = path.resolve(__dirname, `../electron/services/${name}.ts`)
  const output = buildSync({ entryPoints: [filename], platform: 'node', bundle: true, format: 'cjs', external: ['koffi'], write: false }).outputFiles[0].text
  const m = new Module(filename, module); m.filename = filename; m.paths = module.paths
  m.require = id => Object.hasOwn(imports, id) ? imports[id] : Module.prototype.require.call(m, id)
  m._compile(output, filename); return m.exports
}
const history = load('officialHistoryCore'), media = load('encryptedMediaCore'), { OfficialHistoryJobs } = load('officialHistoryJobs'), common = load('rebuildTransferCommon')
const biz = 'MzA4ODUzNjAxOA=='
const articleUrl = n => `https://mp.weixin.qq.com/s?__biz=${encodeURIComponent(biz)}&mid=${n}&idx=1&sn=abc`
const payload = (n = 1, more = false) => ({ ret: 0, can_msg_continue: Number(more), next_offset: n * 10, general_msg_list: JSON.stringify({ list: [{ comm_msg_info: { datetime: 1700000000 + n, id: n }, app_msg_ext_info: { title: `文章${n}`, content_url: articleUrl(n), multi_app_msg_item_list: [{ title: `子文章${n}`, content_url: articleUrl(n + 100) }] } }] }) })
const response = (body, headers = {}, status = 200) => ({ status, headers, body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) })
const emptyPage = () => ({ ret: 0, can_msg_continue: 0, next_offset: 0, general_msg_list: '{"list":[]}' })
const temp = async fn => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alpha-transfer-')); try { return await fn(dir) } finally { await fs.rm(dir, { recursive: true, force: true }) } }
const credentials = { uin: '123', key: 'synthetic-key', pass_ticket: 'synthetic-ticket' }

test('history includes main and multi-article entries and canonicalizes secrets away', () => {
  const raw = payload(); const parsed = JSON.parse(raw.general_msg_list); parsed.list[0].app_msg_ext_info.content_url += '&key=secret&pass_ticket=secret'; raw.general_msg_list = JSON.stringify(parsed)
  const page = history.parseHistoryPage(raw, biz, 0)
  assert.equal(page.items.length, 2); assert.equal(page.more, true); assert.ok(page.items.every(item => !item.url.includes('secret')))
})
test('missing terminal marker, malformed lists and non-advancing pages cannot finish history', () => {
  assert.throws(() => history.parseHistoryPage({ ...payload(), can_msg_continue: undefined }, biz, 0))
  assert.throws(() => history.parseHistoryPage({ ...payload(), general_msg_list: 'broken' }, biz, 0))
  assert.throws(() => history.parseHistoryPage({ ...emptyPage(), can_msg_continue: 1 }, biz, 0))
  assert.throws(() => history.parseHistoryPage({ ...payload(), ret: undefined }, biz, 0))
})
test('authentication errors pause; a verification HTML page is never an empty successful list', async () => {
  const provider = new history.OfficialHistoryProvider(async () => response('<html>verification</html>'))
  await assert.rejects(provider.page(biz, credentials, 0), error => error.code === 'auth_required')
  assert.throws(() => history.parseHistoryPage({ ret: -3 }, biz, 0), error => error.code === 'auth_required')
})
test('history refuses cross-account articles and unsafe URLs', () => {
  const raw = payload(); const parsed = JSON.parse(raw.general_msg_list); parsed.list[0].app_msg_ext_info.content_url = 'https://mp.weixin.qq.com/s?__biz=OtherAccount'; raw.general_msg_list = JSON.stringify(parsed)
  assert.throws(() => history.parseHistoryPage(raw, biz, 0))
  assert.throws(() => common.publicArticleUrl('https://mp.weixin.qq.com.evil.test/s'))
  assert.throws(() => common.publicArticleUrl('https://name@mp.weixin.qq.com/s'))
  assert.equal(common.safeAssetUrl('http://127.0.0.1/private'), undefined)
  assert.equal(common.safeAssetUrl('https://mmbiz.qpic.cn.evil.test/pic'), undefined)
})
test('article authentication stays on the platform and is never passed to a CDN', async () => {
  const requests = []
  const fetch = history.authenticatedArticleFetch(async (url, options) => { requests.push({ url, headers: options.headers }); return response('') }, credentials)
  await fetch(articleUrl(1), { maxBytes: 1000 })
  await fetch('https://mmbiz.qpic.cn/pic', { maxBytes: 1000 })
  assert.equal(new URL(requests[0].url).searchParams.get('key'), credentials.key)
  assert.ok(!requests[1].url.includes('synthetic')); assert.equal(requests[1].headers.Cookie, undefined)
})
test('credential capture reads only the selected account, skips links and never returns request URLs', () => temp(async dir => {
  const make = selected => `https://mp.weixin.qq.com/mp/profile_ext?__biz=${encodeURIComponent(selected)}&uin=123&key=test-key&pass_ticket=test-ticket&clientversion=f2541c37`
  await fs.writeFile(path.join(dir, 'cache'), `${make('AnotherBiz')} ${make(biz)}`)
  const result = await history.captureHistoryCredentials(biz, [dir]); assert.equal(result.candidates.length, 1); assert.equal(result.candidates[0].clientversion, 'f2541c37'); assert.ok(!JSON.stringify(result.summary).includes('test-key'))
  const truncated = await history.captureHistoryCredentials(biz, [dir], { maxBytes: 10 }); assert.equal(truncated.candidates.length, 0); assert.equal(truncated.summary.truncated, true)
}))
test('offline HTML removes active content, remote CSS/media and event handlers', () => temp(async dir => {
  const html = '<h1 id="activity-name">标题</h1><div id="js_content" style="visibility:hidden"><p onclick="alert(1)">正文</p><script>SECRET_SCRIPT</script><iframe src="http://127.0.0.1"></iframe><img data-src="https://mmbiz.qpic.cn/test" onerror="alert(2)"><img src="http://127.0.0.1/private"><a href="javascript:alert(3)">链接</a><svg onload="alert(4)"></svg></div>'
  const item = history.parseHistoryPage(payload(), biz, 0).items[0]
  const result = await history.exportHistoryArticle(item, dir, async url => url === item.url ? response(html) : response(Buffer.from([255, 216, 255]), { 'content-type': 'image/jpeg' }))
  const saved = await fs.readFile(path.join(result.directory, 'article.html'), 'utf8')
  assert.ok(saved.includes('Content-Security-Policy')); assert.ok(saved.includes('media/')); assert.ok(!/onclick|onerror|javascript:|SECRET_SCRIPT|127.0.0.1|visibility:hidden/.test(saved)); assert.equal(result.assetErrors, 1)
  const json = JSON.parse(await fs.readFile(path.join(result.directory, 'article.json'))); assert.ok(json.markdown.includes('正文'))
}))
test('full history reaches explicit last page, exports all child articles and persists completion', () => temp(async dir => {
  const offsets = []
  const fetch = async url => {
    if (url.includes('/mp/profile_ext')) { const offset = Number(new URL(url).searchParams.get('offset')); offsets.push(offset); return response(offset >= 20 ? emptyPage() : payload(offset ? 2 : 1, offset === 0)) }
    return response('<h1 id="activity-name">测试文章</h1><div id="js_content"><p>合成正文</p></div>')
  }
  let jobs = new OfficialHistoryJobs(path.join(dir, 'profile'), fetch, async () => credentials, 0)
  const job = jobs.create(biz, '测试账号', dir); const done = await jobs.run(job.id)
  assert.equal(done.state, 'completed'); assert.equal(done.historyComplete, true); assert.equal(done.indexed, 4); assert.equal(done.exported, 4); assert.deepEqual(offsets, [0, 10, 20]); jobs.close()
  jobs = new OfficialHistoryJobs(path.join(dir, 'profile'), fetch, async () => credentials, 0); assert.equal(jobs.get(job.id).exported, 4); jobs.close()
  const index = JSON.parse(await fs.readFile(path.join(done.root, 'index.json'))); assert.equal(index.historyComplete, true); assert.equal(index.articles.length, 4)
}))
test('expired login keeps offset and resumes without dropping or duplicating indexed articles', () => temp(async dir => {
  let expired = true; const offsets = []
  const fetch = async url => {
    if (!url.includes('/mp/profile_ext')) return response('<div id="js_content">正文</div>')
    const offset = Number(new URL(url).searchParams.get('offset')); offsets.push(offset)
    if (offset && expired) return response({ ret: -3 })
    return response(offset >= 20 ? emptyPage() : payload(offset ? 2 : 1, offset === 0))
  }
  const jobs = new OfficialHistoryJobs(path.join(dir, 'profile'), fetch, async () => credentials, 0), job = jobs.create(biz, '测试', dir)
  const paused = await jobs.run(job.id); assert.equal(paused.state, 'needs_login'); assert.equal(paused.offset, 10); assert.equal(paused.historyComplete, false); assert.equal(paused.indexed, 2)
  expired = false; const done = await jobs.run(job.id); assert.equal(done.state, 'completed'); assert.equal(done.indexed, 4); assert.deepEqual(offsets, [0, 10, 10, 20]); jobs.close()
}))
test('failed article prevents full export success and can be retried', () => temp(async dir => {
  let unavailable = true
  const fetch = async url => url.includes('/mp/profile_ext') ? response(Number(new URL(url).searchParams.get('offset')) ? emptyPage() : payload()) : unavailable ? response('not available', {}, 404) : response('<div id="js_content">恢复正文</div>')
  const jobs = new OfficialHistoryJobs(path.join(dir, 'profile'), fetch, async () => credentials, 0), job = jobs.create(biz, '=测试', dir)
  const failed = await jobs.run(job.id); assert.equal(failed.state, 'completed_with_errors'); assert.equal(failed.failed, 2)
  unavailable = false; const done = await jobs.run(job.id); assert.equal(done.state, 'completed'); assert.equal(done.exported, 2); jobs.close()
  assert.ok(common.csvCell('=cmd').startsWith('"\'='))
}))
test('real Windows false-next-page flag does not truncate older history', () => temp(async dir => {
  const offsets = []
  const fetch = async url => {
    if (!url.includes('/mp/profile_ext')) return response('<div id="js_content">正文</div>')
    const offset = Number(new URL(url).searchParams.get('offset')); offsets.push(offset)
    return response(offset >= 30 ? emptyPage() : { ...payload(offset / 10 + 1, false), next_offset: 0 })
  }
  // The provider's offsets count broadcasts, independently of article count.
  const first = history.parseHistoryPage({ ...payload(1, false), next_offset: 0 }, biz, 0)
  assert.equal(first.more, true); assert.equal(first.nextOffset, 1)
  const providerFetch = async url => {
    if (!url.includes('/mp/profile_ext')) return response('<div id="js_content">正文</div>')
    const offset = Number(new URL(url).searchParams.get('offset')); offsets.push(offset)
    return response(offset >= 3 ? emptyPage() : { ...payload(offset + 1, false), next_offset: offset + 1 })
  }
  const jobs = new OfficialHistoryJobs(path.join(dir, 'profile'), providerFetch, async () => credentials, 0), job = jobs.create(biz, '测试', dir)
  const result = await jobs.run(job.id); assert.equal(result.state, 'completed'); assert.equal(result.exported, 6); assert.deepEqual(offsets, [0, 1, 2, 3]); jobs.close()
}))
test('repeated advancing pages are detected without marking history complete', () => temp(async dir => {
  const fetch = async url => response({ ...payload(1, true), next_offset: Number(new URL(url).searchParams.get('offset')) + 10 })
  const jobs = new OfficialHistoryJobs(path.join(dir, 'profile'), fetch, async () => credentials, 0), job = jobs.create(biz, '测试', dir)
  const result = await jobs.run(job.id); assert.equal(result.state, 'error'); assert.equal(result.historyComplete, false); assert.equal(result.pages, 1); jobs.close()
}))

function vint(input) { let n = BigInt.asUintN(64, BigInt(input)), out = []; do { let b = Number(n & 127n); n >>= 7n; out.push(b | (n ? 128 : 0)) } while (n); return Buffer.from(out) }
const proto = fields => Buffer.concat(fields.flatMap(([n, value]) => Buffer.isBuffer(value) ? [vint(n * 8 + 2), vint(value.length), value] : [vint(n * 8), vint(value)]))
function cache(ip = '1.1.1.1', duplicate = false) {
  const address = Buffer.from(ip.split('.').map(Number)).readUInt32LE()
  const config = proto([[1, 10], [3, address], [7, 443], [8, Buffer.from('synthetic-auth')]])
  const rule = proto([[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 10]])
  const table = proto([[1, 99], [2, 12345], [7, config], [8, rule], ...(duplicate ? [[8, rule]] : [])])
  return proto([[1, proto([[7, table]])]])
}
const route = { version: 99, uin: '12345', auth: Buffer.from('synthetic-auth'), ips: ['1.1.1.1'], clientVersion: 0xf2541c37, clientOs: 'UnifiedPCWindows' }
test('CDN cache is bound to selected account and rejects private endpoints or ambiguous routes', () => {
  const key = crypto.createHash('md5').update('12345wxid_test').digest('hex').slice(0, 16)
  const result = media.parseCachedRoutes(cache(), ['wxid_test'], key, 1, route.clientVersion); assert.equal(result.uin, '12345'); assert.deepEqual(result.ips, ['1.1.1.1'])
  assert.throws(() => media.parseCachedRoutes(cache(), ['other-account'], key, 1, route.clientVersion))
  assert.throws(() => media.parseCachedRoutes(cache('127.0.0.1'), ['wxid_test'], key, 1, route.clientVersion))
  assert.throws(() => media.parseCachedRoutes(cache('1.1.1.1', true), ['wxid_test'], key, 1, route.clientVersion))
  assert.throws(() => media.parseCachedRoutes(cache(), ['wxid_test'], key, 1, 0))
})
test('CDN protobuf rejects oversized, truncated and unsupported wire formats', () => {
  for (const input of [Buffer.alloc(512 * 1024 + 1), Buffer.from([10, 127, 1]), Buffer.from([9, 1]), Buffer.from([8, ...Array(10).fill(255)])]) assert.throws(() => media.protobuf(input))
})
test('CDN framed map preserves binary bytes, rejects duplicates and prototype fields safely', () => {
  const binary = Buffer.from([0, 255, 12]); const packed = media.packCdn({ authkey: binary, seq: 1 }); const result = media.unpackCdn(packed)
  assert.deepEqual(result.authkey, binary); assert.equal(Object.getPrototypeOf(result), null)
  assert.throws(() => media.unpackCdn(Buffer.concat([packed, packed]))); assert.throws(() => media.unpackCdn(packed.subarray(0, packed.length - 1)))
})
test('message parser preserves independent original image/video/file AES tuples', () => {
  const keyA = '01'.repeat(16), keyB = '02'.repeat(16)
  const xml = `<msg><img cdnbigimgurl="image-id" aeskey="${keyA}" hdlength="123" md5="${'a'.repeat(32)}"/><videomsg cdnrawvideourl="video-id" cdnrawvideoaeskey="${keyB}" rawlength="456" rawmd5="${'b'.repeat(32)}"/><appmsg><title>../../unsafe.exe</title><appattach><cdnattachurl>file-id</cdnattachurl><aeskey>${keyA}</aeskey><totallen>789</totallen></appattach></appmsg></msg>`
  const parsed = media.mediaDescriptors(xml); assert.equal(parsed.length, 3); assert.equal(parsed[1].aesKey[0], 2); assert.equal(parsed[2].filetype, 5); assert.equal(parsed[1].fileId, 'video-id')
  assert.throws(() => media.mediaDescriptors(`<!DOCTYPE msg [<!ENTITY x SYSTEM "file:///private">]><msg/>`))
  assert.throws(() => media.mediaDescriptors('<msg><img cdnbigimgurl="x" aeskey="bad" hdlength="12"/></msg>'))
})
test('live-photo XML keeps video ID and size separate from the still image', () => {
  const xml = `<msg><img cdnbigimgurl="still-id" aeskey="${'01'.repeat(16)}" hdlength="123" md5="${'a'.repeat(32)}"><live><fileid>motion-id</fileid><size>456</size><duration>3</duration><aeskey>${'02'.repeat(16)}</aeskey></live></img></msg>`
  const plans = media.mediaDescriptors(xml)
  assert.equal(plans.length, 2); assert.equal(plans[1].kind, 'live'); assert.equal(plans[1].fileId, 'motion-id'); assert.equal(plans[1].size, 456); assert.equal(plans[1].aesKey[0], 2)
})
function transferFixture(length = 130001, filetype = 1) {
  const raw = Buffer.alloc(length, 0x61), aesKey = Buffer.alloc(16, 7), cipher = crypto.createCipheriv('aes-128-ecb', aesKey, null)
  const encrypted = Buffer.concat([cipher.update(raw), cipher.final()]), md5 = crypto.createHash('md5').update(raw).digest('hex')
  const descriptor = { kind: filetype === 1 ? 'image' : 'file', variant: '测试原件', fileId: 'synthetic-only', aesKey, filetype, size: length, md5 }
  const post = async (_route, _path, fields) => {
    const start = Number(fields.rangestart), end = Number(fields.rangeend), data = encrypted.subarray(start, end + 1)
    const result = { ver: '0', videoformat: '0', retcode: '0', seq: String(fields.seq), rangestart: String(start), rangeend: String(start + data.length - 1), totalsize: String(encrypted.length), rawfilesize: String(raw.length), rawfilemd5: md5, filedata: data }
    return Object.fromEntries(Object.entries(result).map(([k, v]) => [k, Buffer.isBuffer(v) ? v : Buffer.from(v)]))
  }
  return { raw, descriptor, post }
}
test('encrypted download streams all blocks, validates AES padding, byte count and MD5', () => temp(async dir => {
  const fixture = transferFixture(), destination = path.join(dir, 'output'), progress = []
  const result = await media.downloadEncryptedMedia(route, fixture.descriptor, destination, { post: fixture.post, progress: n => progress.push(n) })
  assert.deepEqual(await fs.readFile(destination), fixture.raw); assert.equal(result.bytes, fixture.raw.length); assert.equal(progress.length, 2); assert.equal((await fs.readdir(dir)).filter(s => s.endsWith('.part')).length, 0)
}))
test('large attachments use downloadbig, larger blocks and source metadata checks', () => temp(async dir => {
  const fixture = transferFixture(1100001, 7); let blocks = 0
  await media.downloadEncryptedMedia(route, fixture.descriptor, path.join(dir, 'large'), { post: async (route, endpoint, fields) => { assert.equal(endpoint, '/downloadbig'); assert.ok(Number(fields.rangeend) - Number(fields.rangestart) < 512 * 1024); blocks++; return fixture.post(route, endpoint, fields) } })
  assert.equal(blocks, 3)
}))
test('volumes without hard links publish verified bytes and never replace an existing file', t => temp(async dir => {
  t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('Hard links unavailable'), { code: 'EPERM' }) })
  const fixture = transferFixture(), destination = path.join(dir, '已核验原件')
  const run = () => media.downloadEncryptedMedia(route, fixture.descriptor, destination, { post: fixture.post })
  const result = await run()
  assert.deepEqual(await fs.readFile(destination), fixture.raw)
  assert.equal((await run()).sha256, result.sha256)
  const different = Buffer.alloc(fixture.raw.length, 0x62)
  await fs.writeFile(destination, different)
  await assert.rejects(run(), /目标位置已有不同文件/)
  assert.deepEqual(await fs.readFile(destination), different)
  assert.deepEqual(await fs.readdir(dir), ['已核验原件'])
}))
test('exclusive copy works when native no-overwrite move is unavailable', t => temp(async dir => {
  t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('Hard links unavailable'), { code: 'ENOTSUP' }) })
  const copies = t.mock.method(fs, 'copyFile')
  const fallback = load('encryptedMediaCore', { koffi: { load() { throw new Error('Native move unavailable') } } })
  const fixture = transferFixture(), destination = path.join(dir, 'output')
  const run = () => fallback.downloadEncryptedMedia(route, fixture.descriptor, destination, { post: fixture.post })
  await run()
  assert.equal(copies.mock.calls[0].arguments[2], constants.COPYFILE_EXCL)
  assert.deepEqual(await fs.readFile(destination), fixture.raw)
  await fs.writeFile(destination, 'untouched')
  await assert.rejects(run(), /目标位置已有不同文件/)
  assert.equal(await fs.readFile(destination, 'utf8'), 'untouched')
  assert.deepEqual(await fs.readdir(dir), ['output'])
}))
test('cancellation after receiving the final block leaves no completed or partial file', () => temp(async dir => {
  const fixture = transferFixture(), controller = new AbortController()
  await assert.rejects(media.downloadEncryptedMedia(route, fixture.descriptor, path.join(dir, 'output'), {
    post: fixture.post, signal: controller.signal,
    progress(received, expected) { if (received === expected) controller.abort() }
  }), /任务已暂停/)
  assert.deepEqual(await fs.readdir(dir), [])
}))
for (const corruption of ['seq', 'rangestart', 'totalsize', 'filedata', 'rawfilemd5', 'rawfilesize']) test(`tampered CDN ${corruption} leaves no completed or partial file`, () => temp(async dir => {
  const fixture = transferFixture(), destination = path.join(dir, 'output')
  await assert.rejects(media.downloadEncryptedMedia(route, fixture.descriptor, destination, { post: async (...args) => { const reply = await fixture.post(...args); reply[corruption] = corruption === 'filedata' ? Buffer.alloc(reply.filedata.length, 1) : Buffer.from(corruption === 'rawfilemd5' ? 'a'.repeat(32) : '999999'); return reply } }))
  assert.deepEqual(await fs.readdir(dir), [])
}))
test('wrong AES key, expired media and cancellation never publish a file', () => temp(async dir => {
  const fixture = transferFixture(), destination = path.join(dir, 'output')
  await assert.rejects(media.downloadEncryptedMedia(route, { ...fixture.descriptor, aesKey: Buffer.alloc(16, 3) }, destination, { post: fixture.post }))
  await assert.rejects(media.downloadEncryptedMedia(route, { ...fixture.descriptor, expires: 1 }, destination, { post: fixture.post }))
  const controller = new AbortController(); controller.abort(); await assert.rejects(media.downloadEncryptedMedia(route, fixture.descriptor, destination, { post: fixture.post, signal: controller.signal }))
  assert.deepEqual(await fs.readdir(dir), [])
}))
