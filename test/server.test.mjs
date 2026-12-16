import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPlayerServer } from '../server.mjs'

async function fixture(t, request) {
  const root = await mkdtemp(join(tmpdir(), 'siren-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const cacheDir = join(root, 'cache')
  async function start() {
    const server = createPlayerServer({ request, publicDir: root, cacheDir })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    return (path, opts) => fetch('http://127.0.0.1:' + server.address().port + path, opts)
  }
  return { root, cacheDir, start, get: await start() }
}

const ok = data => Response.json({ code: 0, data })

test('catalog preserves order and leading zeros, refreshes on demand and falls back to disk', async t => {
  let offline = false, requests = 0
  const { get, start, cacheDir } = await fixture(t, async url => {
    if (offline) throw new Error('offline')
    requests++
    return url.endsWith('/albums')
      ? ok([{ cid: '07', name: 'Album', coverUrl: '', artistes: [] }])
      : ok({ list: ['002', '001'].map(cid => ({ cid, name: cid, artists: [], albumCid: '07', sourceUrl: 'discard' })) })
  })
  const first = await (await get('/api/library')).json()
  assert.equal(first.stale, false)
  assert.deepEqual(first.songs.map(s => s.cid), ['002', '001'])
  assert.equal(first.songs[1].albumCid, '07')
  assert.equal((await readFile(join(cacheDir, 'library.json'), 'utf8')).includes('sourceUrl'), false)
  await get('/api/library')
  assert.equal(requests, 2)
  await get('/api/library?refresh=1')
  assert.equal(requests, 4)
  offline = true
  assert.equal((await (await get('/api/library?refresh=1')).json()).stale, true)
  const restarted = await start()
  const fallback = await (await restarted('/api/library')).json()
  assert.equal(fallback.stale, true)
  assert.deepEqual(fallback.songs, first.songs)
})

test('song URLs are fresh, album details and lyrics use the correct endpoints', async t => {
  let signature = 0
  const { get } = await fixture(t, async url => {
    if (url.endsWith('/album/07/detail')) return ok({ cid: '07' })
    if (url.endsWith('/song/002')) return ok({ lyricUrl: null })
    if (url.endsWith('/song/001')) return ok({
      sourceUrl: 'https://res01.hycdn.cn/' + (++signature) + '.wav',
      lyricUrl: 'https://web.hycdn.cn/siren/lyric/1.lrc'
    })
    if (url === 'https://web.hycdn.cn/siren/lyric/1.lrc') return new Response('[00:00.01]开始')
    throw new Error('unexpected request')
  })
  const first = await get('/api/song/001')
  assert.equal(first.headers.get('cache-control'), 'no-store')
  assert.notEqual((await first.json()).sourceUrl, (await (await get('/api/song/001')).json()).sourceUrl)
  assert.equal((await (await get('/api/album/07')).json()).cid, '07')
  assert.equal(await (await get('/api/lyrics/001')).text(), '[00:00.01]开始')
  assert.equal((await get('/api/lyrics/002')).status, 404)
})

test('only public files and approved lyric hosts are served', async t => {
  let requests = 0
  const { root, get } = await fixture(t, async () => {
    requests++
    return ok({ lyricUrl: 'https://untrusted.invalid/example.lrc' })
  })
  await writeFile(join(root, 'index.html'), 'hello')
  await symlink(import.meta.filename ?? new URL(import.meta.url).pathname, join(root, 'outside.js'))
  assert.equal(await (await get('/')).text(), 'hello')
  assert.equal((await get('/outside.js')).status, 404)
  assert.equal((await get('/.cache/library.json')).status, 404)
  assert.equal((await get('/api/song/not-an-id')).status, 404)
  assert.equal((await get('/api/library', { method: 'POST' })).status, 405)
  assert.equal((await get('/api/lyrics/001')).status, 502)
  assert.equal(requests, 1)
})
