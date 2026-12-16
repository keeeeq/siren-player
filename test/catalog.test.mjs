import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCatalog, searchSongs } from '../public/catalog.mjs'

const albums = [
  { cid: '7775', name: '火山旅梦OST', artistes: ['塞壬唱片-MSR'], coverUrl: 'cover.jpg' },
  { cid: '8947', name: '火蓝之心原声带', artistes: [' Emperor', ' D.D.D.'] },
]
const songs = [
  { cid: '125019', albumCid: '8947', name: ' Ready？ ', artists: [' D.D.D.'] },
  { cid: '953920', albumCid: '8947', name: 'Not Your Business', artists: [' Emperor'] },
  ...[['880333', 'Acoustic'], ['306816', 'Night'], ['048708', 'Day']].map(([cid, version]) => ({
    cid, albumCid: '7775', name: `Misty Memory (${version} Version)`, artists: ['塞壬唱片-MSR'],
  })),
]
const catalog = buildCatalog({ songs, albums })
const result = (query, field) => searchSongs(catalog, query, field).map(song => song.cid)
const versions = ['048708', '306816', '880333']

test('preserves string IDs, restores track order by album and trims metadata', () => {
  assert.deepEqual(catalog.byAlbum.get('7775').ids, versions)
  assert.equal(catalog.byId.get('048708').coverUrl, 'cover.jpg')
  assert.deepEqual(result(''), [...versions, '953920', '125019'])
  assert.equal(catalog.byId.get('125019').name, 'Ready？')
  assert.deepEqual(catalog.byAlbum.get('8947').artistes, ['Emperor', 'D.D.D.'])
  assert.equal(songs[0].name, ' Ready？ ')
})

test('title search retains Day, Night, Acoustic order and accepts alternate spacing and punctuation', () => {
  for (const query of ['Misty Memory', 'mistymemory', 'Misty　 MEMORY', 'ＭＩＳＴＹ－Ｍｅｍｏｒｙ']) {
    assert.deepEqual(result(query), versions)
  }
  assert.deepEqual(result('Misty Night', 'title'), ['306816'])
  assert.deepEqual(result('火山旅梦 night'), ['306816'])
  assert.deepEqual(result('不存在的歌'), [])
})

test('field filters use the actual track credits', () => {
  assert.deepEqual(result('火山旅梦', 'album'), versions)
  assert.deepEqual(result('火山旅梦', 'title'), [])
  assert.deepEqual(result('emperor', 'artist'), ['953920'])
  assert.deepEqual(result('ddd', 'artist'), ['125019'])
  assert.deepEqual(result('塞壬唱片 msr'), versions)
  assert.deepEqual(result('Misty Memory', 'album'), [])
})

test('a title match outranks matching album names, including with missing metadata', () => {
  const catalog = buildCatalog({
    albums, songs: [...songs, { cid: '007', name: '再访火山旅梦', albumCid: '0004', artists: [] }],
  })
  assert.deepEqual(searchSongs(catalog, '火山旅梦').map(song => song.cid), ['007', ...versions])
})
