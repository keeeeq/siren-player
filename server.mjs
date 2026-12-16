import { createServer } from 'node:http'
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const official = 'https://monster-siren.hypergryph.com/api'
const cacheLifetime = 15 * 60 * 1000
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8'
}

function problem(status, message) {
  return Object.assign(new Error(message), { status })
}

function checkLibrary(data) {
  for (const items of [data.songs, data.albums]) {
    if (!Array.isArray(items) || !items.length ||
        items.some(i => typeof i.cid !== 'string' || typeof i.name !== 'string')) {
      throw new Error('Invalid catalog')
    }
  }
  if (!Number.isFinite(Date.parse(data.updatedAt))) throw new Error('Invalid update time')
  return data
}

export function createPlayerServer({
  cacheDir = join(here, '.cache'), publicDir = join(here, 'public'), request = fetch
} = {}) {
  const snapshot = join(cacheDir, 'library.json')
  let library, refreshing, validUntil = 0
  const lyrics = new Map()

  async function fetchOfficial(url) {
    const response = await request(url, {
      redirect: 'error', signal: AbortSignal.timeout(9000), cache: 'no-store'
    })
    if (response.status === 404) throw problem(404, '官网暂无此内容')
    if (!response.ok) throw new Error('Upstream HTTP ' + response.status)
    return response
  }

  async function api(path) {
    const item = await (await fetchOfficial(official + path)).json()
    if (item.code !== 0 || !item.data) throw problem(404, '官网暂无此内容')
    return item.data
  }

  // Only the catalog goes to disk. Never persist or reuse signed media URLs.
  async function updateLibrary() {
    try {
      const [songs, albums] = await Promise.all([api('/songs'), api('/albums')])
      library = checkLibrary({
        songs: songs.list.map(({ cid, name, albumCid, artists }) =>
          ({ cid: String(cid), name, albumCid: String(albumCid), artists })),
        albums: albums.map(({ cid, name, coverUrl, artistes }) =>
          ({ cid: String(cid), name, coverUrl, artistes })),
        updatedAt: new Date().toISOString()
      })
    } catch (error) {
      validUntil = 0
      if (!library) {
        try { library = checkLibrary(JSON.parse(await readFile(snapshot, 'utf8'))) }
        catch { throw error }
      }
      return { ...library, stale: true }
    }

    validUntil = Date.now() + cacheLifetime
    try {
      await mkdir(cacheDir, { recursive: true })
      const temporary = snapshot + '.' + process.pid + '.tmp'
      await writeFile(temporary, JSON.stringify(library))
      await rename(temporary, snapshot)
    } catch (error) {
      console.warn('无法保存曲库快照，仍可在线使用。', error.code)
    }
    return { ...library, stale: false }
  }

  function getLibrary(refresh) {
    if (refreshing) return refreshing
    if (!refresh && library && Date.now() < validUntil) {
      return { ...library, stale: false }
    }
    refreshing = updateLibrary().finally(() => { refreshing = null })
    return refreshing
  }

  async function getLyrics(id) {
    if (lyrics.has(id)) return lyrics.get(id)
    const { lyricUrl } = await api('/song/' + id)
    if (!lyricUrl) throw problem(404, '暂无歌词')
    const url = new URL(lyricUrl)
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.hycdn.cn') || url.port ||
        url.username || url.password) throw problem(502, '歌词地址不可用')
    const body = await (await fetchOfficial(url.href)).text()
    if (!body.trim()) throw problem(404, '暂无歌词')
    if (lyrics.size >= 100) lyrics.delete(lyrics.keys().next().value)
    lyrics.set(id, body)
    return body
  }

  return createServer(async (req, res) => {
    function send(data, type = 'application/json; charset=utf-8', status = 200) {
      res.writeHead(status, {
        'Content-Type': type, 'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'DENY'
      })
      res.end(type.startsWith('application/json') && !Buffer.isBuffer(data)
        ? JSON.stringify(data) : data)
    }

    try {
      const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1')
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host ?? '') ||
          (req.headers['sec-fetch-site'] === 'cross-site' && pathname.startsWith('/api/'))) {
        throw problem(403, '仅支持本机访问')
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw problem(405, '不支持该请求方法')
      if (pathname === '/api/health') return send({ app: 'siren-player' })
      if (pathname === '/api/library') return send(await getLibrary(searchParams.get('refresh') === '1'))
      const match = /^\/api\/(song|album|lyrics)\/(\d{1,16})$/.exec(pathname)
      if (match) {
        const [, kind, id] = match
        if (kind === 'lyrics') return send(await getLyrics(id), 'text/plain; charset=utf-8')
        return send(await api(kind === 'album' ? '/album/' + id + '/detail' : '/song/' + id))
      }

      const path = pathname === '/' ? '/index.html' : pathname
      if (!/^\/[a-zA-Z0-9_./-]+$/.test(path) || path.includes('/.') || !mime[extname(path)]) {
        throw problem(404, '找不到页面')
      }
      try {
        const root = await realpath(publicDir)
        const file = await realpath(join(root, path))
        if (!file.startsWith(root + sep)) throw new Error('Invalid path')
        return send(await readFile(file), mime[extname(path)])
      } catch {
        throw problem(404, '找不到文件')
      }
    } catch (error) {
      const timeout = error.name === 'TimeoutError'
      const message = error.status ? error.message : timeout ? '官网响应超时，请重试' : '与官网连接失败，请稍后重试'
      send({ error: message }, undefined, error.status || (timeout ? 504 : 502))
    }
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 17337)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 应为 1 至 65535 的整数')
  const server = createPlayerServer()
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? '端口 ' + port + ' 正在使用，可设置 PORT 更换端口。' : error.message)
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', () => console.log('Siren Player  http://127.0.0.1:' + port))
}
