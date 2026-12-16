const clean = value => String(value ?? '').trim()
const names = list => (list ?? []).map(clean).filter(Boolean)
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '')
const index = new WeakMap()

export function buildCatalog({ songs, albums }) {
  const byAlbum = new Map()
  for (const item of albums) {
    const cid = clean(item.cid)
    byAlbum.set(cid, {
      cid, name: clean(item.name), coverUrl: clean(item.coverUrl),
      artistes: names(item.artistes), ids: [],
    })
  }

  const byId = new Map()
  for (const item of songs) {
    const cid = clean(item.cid)
    const albumCid = clean(item.albumCid)
    // A new single can reach the song feed before its album is listed.
    if (!byAlbum.has(albumCid)) {
      byAlbum.set(albumCid, { cid: albumCid, name: '', coverUrl: '', artistes: [], ids: [] })
    }
    const album = byAlbum.get(albumCid)
    const song = {
      cid, name: clean(item.name), albumCid, artists: names(item.artists),
      albumName: album.name, coverUrl: album.coverUrl,
    }
    album.ids.push(cid)
    byId.set(cid, song)
    index.set(song, {
      title: [normalize(song.name)], album: [normalize(album.name)], artist: song.artists.map(normalize),
    })
  }
  // The site lists albums newest first, but tracks within each album in reverse play order.
  const orderedAlbums = [...byAlbum.values()]
  const orderedSongs = orderedAlbums.flatMap(album => album.ids.reverse().map(cid => byId.get(cid)))
  return { songs: orderedSongs, albums: orderedAlbums, byId, byAlbum }
}

export function searchSongs(catalog, input, field = 'all') {
  const terms = clean(input).split(/\s+/).map(normalize).filter(Boolean)
  if (!terms.length) return catalog.songs.slice()
  const query = terms.join('')
  const fields = field === 'all' ? ['title', 'album', 'artist'] : [field]
  const matches = []
  for (const song of catalog.songs) {
    const data = index.get(song)
    let score = -1
    for (const key of fields) {
      const values = data[key]
      if (values.includes(query)) score = 4
      else if (values.some(value => value.startsWith(query))) score = 3
      else if (values.some(value => value.includes(query))) score = 2
      else if (terms.every(term => values.some(value => value.includes(term)))) score = 1
      if (score !== -1) {
        if (key === 'title') score += 4
        break
      }
    }
    if (score === -1 && field === 'all' && terms.every(term =>
      fields.some(key => data[key].some(value => value.includes(term)))
    )) score = 0
    if (score !== -1) matches.push({ song, score })
  }
  return matches.sort((a, b) => b.score - a.score).map(match => match.song)
}
