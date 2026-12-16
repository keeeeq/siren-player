import {buildCatalog, searchSongs} from './catalog.mjs'
import {Player, mix, parseLyrics, time} from './player.mjs'
import {icon, initIcons} from './icons.mjs'

const $ = selector => document.querySelector(selector)
const $$ = selector => [...document.querySelectorAll(selector)]
const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const el = {
  scroll:$('#scroll'), content:$('#content'), search:$('#search'), audio:$('#audio'),
  toast:$('#toast'), panel:$('#panel'), dialog:$('#dialog'), pop:$('#popover'),
  progress:$('#progress'), volume:$('#volume')
}
initIcons()
$$('[data-icon]').forEach(node => {
  node.innerHTML = icon(node.dataset.icon)
  if (node.title) node.setAttribute('aria-label',node.title)
})
const control = (action, glyph, title, id='', size=18, cls='') =>
  `<button data-action="${action}" data-id="${escape(id)}" title="${escape(title)}" aria-label="${escape(title)}" class="${cls}">${icon(glyph,size)}</button>`
const img = (item,lazy=true) => item?.coverUrl ?
  `<img src="${escape(item.coverUrl)}" alt="" ${lazy?'loading="lazy"':''} decoding="async">` : ''
const artists = item => (item.artists || item.artistes).join('、') || '未标注艺人'
const eq = '<span class="eq"><i></i><i></i><i></i><i></i></span>'
const fav = (id, size=18, cls='') => control('favorite','heart','收藏歌曲',id,size,cls)
const smallPlay = (ids, action='play-all') => ids.length ?
  `<button class="pill" data-action="${action}">${icon('play',16)}播放全部</button>` : ''
let toastTimer
function toast(text) {
  clearTimeout(toastTimer)
  el.toast.textContent = text
  el.toast.hidden = false
  toastTimer = setTimeout(() => { el.toast.hidden = true }, 3000)
}

function read(key, fallback) {
  if (window.sirenStore) return window.sirenStore.get(key) ?? fallback
  try { return JSON.parse(localStorage.getItem('siren.'+key)) ?? fallback }
  catch { return fallback }
}
function save(key, value) {
  if (window.sirenStore) return window.sirenStore.set(key, value)
  try { localStorage.setItem('siren.'+key, JSON.stringify(value)) }
  catch { toast('浏览器无法保存本地记录') }
}
const likes = new Set(read('likes', []))
let recent = read('recent', [])
const lists = read('lists', [])
let catalog, features, selection, visible = [], slide = 0
let routes = [{type:'home'}], routeIndex = 0
const initialQuery = new URLSearchParams(location.search).get('q')?.trim().slice(0,160)
if (initialQuery) {
  routes.push({type:'search',q:initialQuery,field:'all'})
  routeIndex++
}
const route = () => routes[routeIndex]
const song = id => catalog?.byId.get(id)
const album = id => catalog?.byAlbum.get(id)
const listById = id => lists.find(i => i.id === id)
const playable = ids => ids.filter(id => song(id))
const player = new Player(el.audio, {
  update:sync, progress:updateProgress, message:toast,
  played(id) {
    if (recent[0] === id) return
    recent = [id,...recent.filter(cid => cid !== id)].slice(0,200)
    save('recent',recent)
    if (route().type === 'recent') render()
  },
  save:() => { if (player.current) save('player', player.snapshot()) }
})
window.addEventListener('pagehide',player.save)
if (window.sirenStore) {
  window.sirenStore.flush = player.save
  window.sirenStore.onImport = data => {
    for (const id of data.likes) likes.add(id)
    recent = [...new Set([...recent,...data.recent])].slice(0,200)
    for (const item of data.lists) {
      const existing = listById(item.id)
      if (existing) existing.ids = [...new Set([...existing.ids,...item.ids])]
      else lists.push(item)
    }
    save('likes',[...likes])
    save('recent',recent)
    save('lists',lists)
    // Never replace audio that's already playing, paused, or being resolved.
    if (data.player && !read('player',null) && !player.active && !el.audio.src) {
      save('player', data.player)
      if (catalog) player.restore(data.player,features,song)
    }
    render()
    toast('已合并网页版数据')
  }
}

const navLinks = [
  ['home','discover','发现音乐'],['songs','track','全部歌曲'],['albums','album','专辑库'],
  ['likes','heart','我喜欢的'],['recent','recent','最近播放']
]
const navBtn = ([id,glyph,text], action='nav') =>
  `<button class="nav-item" title="${escape(text)}" data-action="${action}" data-id="${escape(id)}">${icon(glyph,20)}<span class="truncate">${escape(text)}</span></button>`
$('#nav').innerHTML = navLinks.slice(0,3).map(i=>navBtn(i)).join('') +
  '<div class="nav-label">我的音乐</div>' + navLinks.slice(3).map(i=>navBtn(i)).join('')

let addressTimer
function syncNav() {
  $('#playlists').innerHTML = lists.length ?
    lists.map(({id,name})=>navBtn([id,'list',name],'list')).join('') :
    `<button class="create" title="新建歌单" data-action="new-list">${icon('add',17)}<span>新建歌单</span></button>`
  const state = route()
  const url = new URL(location.href)
  if (state.q) url.searchParams.set('q', state.q)
  else url.searchParams.delete('q')
  clearTimeout(addressTimer)
  if (url.href !== location.href) addressTimer = setTimeout(()=>{
    try { history.replaceState(null,'',url) } catch {}
  },300)
  $$('.nav-item').forEach(btn=>{
    const active = btn.dataset.id === (state.type === 'list' ? state.id : state.type === 'album' ? 'albums' : state.type)
    btn.classList.toggle('active',active)
  })
  $('#back').disabled = !routeIndex
  $('#forward').disabled = routeIndex >= routes.length-1
  if (el.search.value !== (state.q || '')) el.search.value = state.q || ''
  $('.search kbd').hidden = !!state.q
  $('.search button').hidden = !state.q
}

async function loadLibrary(refresh=false) {
  const btn = $('#refresh')
  btn.disabled = true
  try {
    const r = await fetch('/api/library'+(refresh?'?refresh=1':''))
    if (!r.ok) throw new Error()
    const data = await r.json()
    const first = !catalog
    const next = buildCatalog(data)
    if (!next.songs.length) throw new Error()
    // Keep playing even if a song disappears from the latest release list.
    if (!first && !next.byId.has(player.current)) {
      next.byId.set(player.current,song(player.current))
      next.byAlbum.set(song(player.current).albumCid,album(song(player.current).albumCid))
    }
    catalog = next
    features = playable(['306816','514547','779488','514515','461119'])
    if (!features.length) features = catalog.songs.slice(0,5).map(i=>i.cid)
    slide %= features.length
    selection = [...new Set([...playable(['048738','306846','125074','048706','461164','779480','514502','306803']),
      ...mix(catalog.songs.map(i=>i.cid))])].slice(0,8)
    if (first) player.restore(read('player',{}),features,song)
    else {
      player.queue = playable(player.queue)
      if (player.original) player.original = playable(player.original)
    }
    $('#counts').innerHTML = `${data.stale?'<span>本地快照</span> · ':''}${catalog.songs.length} 首歌曲 <b>·</b> ${catalog.albums.length} 张专辑`
    btn.title = '刷新曲库 · 上次更新 '+ new Date(data.updatedAt).toLocaleString('zh-CN')
    if (data.stale) toast('官网连接失败，当前使用本地曲库快照')
    else if (refresh) toast('曲库已更新')
    render()
  } catch (error) {
    console.warn(error)
    if (!catalog) el.content.innerHTML = `<div class="empty">无法获取曲库，请检查网络和本地服务<button class="pill" data-action="refresh">重新加载</button></div>`
    else toast('曲库更新失败，请稍后重试')
  } finally { btn.disabled = false }
}

function go(state, replace=false) {
  dismiss()
  route().scroll = el.scroll.scrollTop
  if (!replace) routeIndex++
  routes.splice(routeIndex, Infinity, state)
  render(true)
}
function move(offset) {
  if (!routes[routeIndex+offset]) return
  dismiss()
  route().scroll = el.scroll.scrollTop
  routeIndex += offset
  render(true)
}
function search(q, field='all') {
  const wasSearch = route().type === 'search'
  if (!q.length) {
    if (wasSearch) move(-1)
    el.search.value = ''
    return
  }
  go({type:'search', q, field}, wasSearch)
}
el.search.addEventListener('input', () => search(el.search.value, route().field))
el.search.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.isComposing && visible.length && route().type === 'search') {
    e.preventDefault()
    el.search.blur()
    player.playFrom(visible,visible[0])
  }
})

const albumDetails = new Map()
async function getAlbum(id) {
  if (!albumDetails.has(id)) {
    albumDetails.set(id, fetch('/api/album/'+id)
      .then(r=>r.ok ? r.json() : null).catch(()=>null))
  }
  return albumDetails.get(id)
}

function hero() {
  const id = features[slide], item = song(id)
  const parts = item.name.match(/^(.*?)\s*\(([^)]+ Version)\)$/)
  const title = parts?.[1] || item.name
  const subtitle = parts?.[2] || artists(item)
  return `<section class="hero tone${slide}" data-hero="${id}">
    <div class="scene"></div>
    <div class="hero-copy">
      <div class="eyebrow">${icon('bars',17)} 精选单曲</div>
      <h1 class="truncate">${escape(title)}</h1>
      <div class="hero-meta truncate">${escape(subtitle)}<b>·</b><button data-action="album" data-id="${item.albumCid}">${escape(item.albumName)}</button></div>
      <div class="hero-actions">
        <button class="pill primary" data-action="feature" data-id="${id}">${icon('play',18)}立即播放</button>
        ${fav(id,19,'hero-heart')}
      </div>
    </div>
    <div class="steps">${features.map((_,i)=>`<button class="${i===slide?'selected':''}" data-action="slide" data-id="${i}" aria-label="第 ${i+1} 首精选单曲"></button>`).join('')}</div>
  </section>`
}
async function setHero() {
  const id = features[slide]
  const box = $('.scene')
  if (!box) return
  const detail = await getAlbum(song(id).albumCid)
  if (!box.isConnected) return
  const picture = new Image()
  picture.fetchPriority = 'high'
  picture.alt = ''
  picture.onload = () => box.classList.add('ready')
  picture.src = detail?.coverDeUrl || song(id).coverUrl
  box.append(picture)
}

function albumGrid(items, strip=false) {
  return `<div class="albums${strip?' strip':''}">${items.map(a=>`
    <article>
      <div class="album-art">
        <button class="cover" data-action="album" data-id="${a.cid}" aria-label="查看专辑 ${escape(a.name)}">${img(a,!strip)}</button>
        ${control('play-album','play','播放专辑 '+a.name,a.cid,19,'album-play')}
      </div>
      <button class="album-name truncate" title="${escape(a.name)}" data-action="album" data-id="${a.cid}">${escape(a.name)}</button>
      <p class="truncate">${escape(artists(a))}</p>
    </article>`).join('')}</div>`
}

function home() {
  visible = selection
  return hero()+`<div class="section-title"><h2>最新专辑</h2><button data-action="nav" data-id="albums">查看全部 ${icon('arrow',14)}</button></div>
    ${albumGrid(catalog.albums.slice(0,6),true)}
    <div class="section-title"><h2>推荐歌曲</h2><button data-action="mix">${icon('refresh',15)} 换一批</button></div>
    <div class="picks">${selection.map((id,i)=>row(song(id),i,true)).join('')}</div>`
}

function row(t,i,compact=false) {
  const {cid:id,name,albumName,albumCid}=t
  const playName = escape('播放 '+name)
  const sub = escape(artists(t))
  return `<div class="song-row${compact?' compact':''}" data-row="${id}">
    ${compact?'':`<button class="number" data-action="play" data-id="${id}" aria-hidden="true" tabindex="-1"><span>${String(i+1).padStart(2,'0')}</span>${eq}${icon('play',17)}</button>`}
    <button class="song-link" data-action="play" data-id="${id}" aria-label="${playName}" title="${escape(name)}">
      <span class="thumb">${img(t)}${compact?icon('play',19):''}</span>
      <span class="song-info"><strong class="truncate">${escape(name)}</strong><small class="truncate">${sub}</small></span>
    </button>
    ${compact?'':`<div class="row-artist truncate" title="${sub}">${t.artists.map(name=>`<button data-action="artist" data-id="${escape(name)}">${escape(name)}</button>`).join('、') || sub}</div>
    <button class="row-album truncate" data-action="album" data-id="${albumCid}" title="${escape(albumName)}">${escape(albumName)}</button>`}
    ${fav(id)}
    ${control('more','more','更多操作',id,19)}
  </div>`
}

let fillSearch
function table(ids, empty='这里还没有歌曲') {
  visible = ids
  if (!ids.length) return `<div class="empty">${icon('track',36)}${empty}<button data-action="nav" data-id="songs">浏览全部歌曲 ${icon('arrow',15)}</button></div>`
  // A first letter can match almost every MSR credit. Keep the full queue
  // immediately available, but skip creating offscreen rows while typing.
  const initial = route().type==='search' && !route().scroll ? 60 : ids.length
  if (ids.length>initial) fillSearch = setTimeout(()=>{
    if (visible!==ids) return
    $('.tracks').insertAdjacentHTML('beforeend',ids.slice(initial).map((id,i)=>row(song(id),initial+i)).join(''))
    sync()
  },180)
  return `<div class="tracks">
    <div class="columns"><span>#</span><span>歌曲</span><span class="row-artist">艺人</span><span class="row-album">专辑</span><span></span><span></span></div>
    ${ids.slice(0,initial).map((id,i)=>row(song(id),i)).join('')}</div>`
}

function collection(title,ids,extra='',empty) {
  return `<div class="collection"><h1>${escape(title)}</h1><span>${ids.length} 首</span>${extra}${smallPlay(ids)}</div>`+table(ids,empty)
}

function view(state) {
  visible = []
  switch (state.type) {
    case 'home': return home()
    case 'songs': return collection('全部歌曲',catalog.songs.map(i=>i.cid))
    case 'likes': return collection('我喜欢的',playable([...likes].reverse()),'','点击歌曲旁的爱心，把喜欢的歌留在这里')
    case 'recent': return collection('最近播放',playable(recent),'','播放过的歌曲会出现在这里')
    case 'list': {
      const list = listById(state.id)
      if (!list) return '<div class="empty">这个歌单已删除</div>'
      return collection(list.name,playable(list.ids),control('edit-list','edit','重命名歌单',list.id)+control('delete-list','remove','删除歌单',list.id),'在歌曲的更多操作中选择「加入歌单」')
    }
    case 'search': {
      const ids = searchSongs(catalog,state.q,state.field).map(i=>i.cid)
      const tabs = [['all','综合'],['title','歌曲'],['album','专辑'],['artist','艺人']]
      return `<div class="collection"><h1>搜索结果</h1><span aria-live="polite">${ids.length} 首</span>${smallPlay(ids)}</div>
        <div class="tabs">${tabs.map(([key,title])=>`<button class="${key===state.field?'active':''}" data-action="field" data-id="${key}">${title}</button>`).join('')}</div>`+
        table(ids,'没有找到匹配的歌曲，试试缩短关键词或切换搜索范围')
    }
    case 'albums': return `<div class="collection"><h1>专辑库</h1><span>${catalog.albums.length} 张</span></div>`+albumGrid(catalog.albums)
    case 'album': {
      const a = album(state.id)
      if (!a) return '<div class="empty">官网已下架这张专辑</div>'
      return `<div class="album-heading"><div class="cover">${img(a,false)}</div><div>
        <div class="eyebrow">${icon('album',16)} 专辑</div><h1>${escape(a.name)}</h1>
        <p>${escape(artists(a))} · ${a.ids.length} 首歌曲</p>${smallPlay(a.ids)}
      </div></div>`+table(a.ids)
    }
  }
}
function render(reset=false) {
  clearTimeout(fillSearch)
  syncNav()
  if (!catalog) return
  el.content.innerHTML = view(route())
  if (route().type === 'home') setHero()
  if (reset) el.scroll.scrollTop = route().scroll || 0
  sync()
}

let panel='', panelKey='', lyrics=[], activeLine=-1, followAfter=0
function dismiss() {
  $('#app').classList.remove('menu-open')
  el.pop.hidden = true
  showPanel('')
}
function showPanel(name) {
  panel = name
  el.panel.hidden = !name
  $('.queue').classList.toggle('active',name==='queue')
  $('.lyric').classList.toggle('active',name==='lyrics')
  panelKey = ''
  if (name) renderPanel()
}
async function renderPanel() {
  if (!panel || !player.current) return
  const id = player.current, item = song(id)
  const key = panel + id + (panel==='queue' ? player.queue.join(',') : '')
  if (panelKey===key) return
  panelKey = key
  const heading = `<div class="panel-head"><h2>${panel==='queue'? '播放队列 <span>'+player.queue.length+' 首</span>' : '歌词'}</h2>${control('dismiss','clear','关闭面板','','20')}</div>`
  if (panel==='queue') {
    el.panel.innerHTML = heading+'<div class="panel-scroll">'+player.queue.map((cid,i)=>{
      const t = song(cid)
      return `<div class="qrow ${id===cid?'current':''}" data-row="${cid}">
        <button data-action="queue-play" data-id="${cid}" title="${escape(t.name)}">
          <span class="q-index">${id===cid?eq:i+1}</span>
          <span class="thumb">${img(t)}</span>
          <span class="song-info"><strong class="truncate">${escape(t.name)}</strong><small class="truncate">${escape(artists(t))}</small></span>
        </button>${id===cid?'':control('dequeue','clear','移出队列',cid,16)}
      </div>`
    }).join('')+'</div>'
    $('.qrow.current')?.scrollIntoView({block:'nearest'})
    return
  }
  lyrics = []
  activeLine = -1
  followAfter = 0
  el.panel.innerHTML = heading+`<div class="lyric-title">${img(item,false)}<h3>${escape(item.name)}</h3><p>${escape(artists(item))}</p></div><div id="lines" class="panel-scroll">正在加载歌词…</div>`
  const lines = $('#lines')
  try {
    const r = await fetch('/api/lyrics/'+id)
    if (!r.ok && r.status!==404) throw new Error()
    const text = r.ok ? await r.text() : ''
    if (!lines.isConnected) return
    lyrics = parseLyrics(text)
    if (!lyrics.length) {
      lines.textContent = text || '这首歌暂无歌词'
      return
    }
    lines.innerHTML = lyrics.map(({at,text})=>`<button data-action="seek" data-id="${at}" title="跳到 ${time(at)}">${escape(text)}</button>`).join('')
    for (const event of ['wheel','touchstart']) lines.addEventListener(event,()=>{followAfter=Date.now()+4000},{passive:true})
    updateLyrics()
  } catch { lines.textContent = '歌词获取失败，稍后重新打开试试' }
}
function updateLyrics() {
  if (panel!=='lyrics' || !lyrics.length) return
  const index = lyrics.findLastIndex(item=>item.at <= (player.position || el.audio.currentTime)+.15)
  if (index===activeLine) return
  activeLine = index
  const lines = $('#lines')
  lines.querySelectorAll('.active').forEach(b=>b.classList.remove('active'))
  if (index<0) return
  for (let i=index; i>=0 && lyrics[i].at===lyrics[index].at; i--) lines.children[i].classList.add('active')
  if (Date.now()>followAfter) lines.children[index].scrollIntoView({block:'center',behavior:'smooth'})
}
function setRange(input,value) {
  input.value = value
  input.style.setProperty('--fill',100*value/input.max+'%')
}
let seeking = false
function updateProgress() {
  const {audio,progress} = el
  const ready = Number.isFinite(audio.duration) && audio.duration>0
  progress.disabled = !ready
  if (!seeking) {
    progress.max = ready ? audio.duration : 1
    setRange(progress, ready ? audio.currentTime : 0)
  }
  $('#elapsed').textContent = time(seeking ? +progress.value : player.position || audio.currentTime)
  $('#duration').textContent = time(ready ? audio.duration : NaN)
  progress.setAttribute('aria-valuetext',$('#elapsed').textContent+' / '+$('#duration').textContent)
  updateLyrics()
}
function updateVolume() {
  const vol = el.audio.muted ? 0 : el.audio.volume
  setRange(el.volume,vol)
  el.volume.title = '音量 '+Math.round(vol*100)+'%'
  const mute = $('[data-action="mute"]')
  mute.innerHTML = icon(vol?'volume':'mute')
  mute.title = vol ? '静音' : '取消静音'
  mute.setAttribute('aria-label',mute.title)
}
function syncHearts() {
  $$('[data-action="favorite"]').forEach(b=>{
    const liked = likes.has(b.dataset.id || player.current)
    b.classList.toggle('liked',liked)
    b.title = liked ? '取消收藏' : '收藏歌曲'
    b.setAttribute('aria-label',b.title)
    b.setAttribute('aria-pressed',liked)
  })
}
function sync() {
  const id = player.current, item = song(id)
  if (!item) return
  const title = $('#songtitle')
  if (title.dataset.cid !== id) {
    title.dataset.cid = id
    title.title = title.textContent = item.name
    $('#art').innerHTML = img(item,false)
    $('#artist').textContent = artists(item)
    if ('mediaSession' in navigator && window.MediaMetadata) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title:item.name, artist:artists(item),album:item.albumName,
        artwork:item.coverUrl ? [{src:item.coverUrl}] : []
      })
    }
    seeking = false
  }
  document.title = (player.active?'♫ '+item.name+' · ':'')+'Siren Player'
  $('#format').textContent = player.format
  $('#format').hidden = !player.format
  $('#qcount').textContent = player.queue.length
  $('#toggle').innerHTML = icon(player.pending || (player.waiting && player.active) ? 'loading' : player.active ? 'pause':'play',24)
  $('#toggle').title = player.active ? '暂停' : '播放'
  $('#toggle').setAttribute('aria-label',$('#toggle').title)
  $('[data-action="shuffle"]').classList.toggle('active',player.shuffle)
  const repeat = $('[data-action="repeat"]')
  repeat.classList.toggle('active',!!player.repeat)
  repeat.innerHTML = icon(player.repeat===2 ? 'one':'repeat')
  repeat.title = ['顺序播放','列表循环','单曲循环'][player.repeat]
  repeat.setAttribute('aria-label',repeat.title)
  const feature = $('[data-action="feature"]')
  if (feature) {
    const playing = feature.dataset.id===id && player.active
    feature.innerHTML = icon(playing?'pause':'play',18)+(playing?'暂停播放':'立即播放')
  }
  document.body.classList.toggle('playing',player.active)
  $$('.song-row.current').forEach(node=>node.classList.remove('current'))
  if (player.active || el.audio.currentSrc) {
    $$('.song-row[data-row="'+id+'"]').forEach(node=>node.classList.add('current'))
  }
  syncHearts()
  updateVolume()
  updateProgress()
  renderPanel()
}
el.progress.addEventListener('input',()=>{
  seeking = true
  setRange(el.progress,+el.progress.value)
  updateProgress()
})
el.progress.addEventListener('change',()=>{
  seeking = false
  el.audio.currentTime = +el.progress.value
  updateProgress()
})
el.progress.addEventListener('pointercancel',()=>{seeking=false;updateProgress()})
el.volume.addEventListener('input',()=>{
  el.audio.muted = false
  el.audio.volume = +el.volume.value
  updateVolume()
  player.save()
})
function mute() {
  const audio = el.audio
  if (!audio.volume) { audio.volume = .7; audio.muted = false }
  else audio.muted = !audio.muted
  updateVolume()
  player.save()
}

function popover(btn,id,chooseList=false) {
  const option = (action,glyph,text,target=id) => `<button data-action="${action}" data-id="${target}" data-song="${id}">${icon(glyph,17)}<span class="truncate">${escape(text)}</span></button>`
  const t = song(id)
  if (chooseList) {
    el.pop.innerHTML = option('new-list','add','新建歌单')+
      lists.map(l=>option('add-list','list',l.name,l.id)).join('')
  } else {
    el.pop.innerHTML = (id===player.current ? '' : option('up-next','upcoming','下一首播放')+option('append','queue','加入播放队列'))+
      option('choose-list','list','加入歌单')+option('album','album','查看专辑',t.albumCid)+
      (route().type==='list' ? option('unlist','remove','移出歌单') : '')
  }
  el.pop.hidden=false
  const r = btn.getBoundingClientRect()
  el.pop.style.left = Math.max(8,Math.min(innerWidth-216,r.right-203))+'px'
  el.pop.style.top = Math.max(8,Math.min(innerHeight-el.pop.offsetHeight-8,r.bottom+4))+'px'
}

function dialog(title,body,submitLabel,callback) {
  const d = el.dialog
  d.innerHTML = `<form>
    <div class="panel-head"><h2 id="dialog-title">${title}</h2><button type="button" data-action="close-dialog" aria-label="关闭">${icon('clear',18)}</button></div>
    ${body}
    ${submitLabel?`<div class="form-actions"><button type="button" data-action="close-dialog">取消</button><button class="pill" type="submit">${submitLabel}</button></div>`:''}
  </form>`
  d.querySelector('form').onsubmit = event=>{
    event.preventDefault()
    if (callback?.(d.querySelector('input')?.value.trim()) !== false) d.close()
  }
  d.showModal()
  d.querySelector('input')?.select()
}
function editList(list,addId) {
  dialog(list?'重命名歌单':'新建歌单',`<input required maxlength="42" placeholder="歌单名称" aria-label="歌单名称" value="${escape(list?.name)}">`,list?'保存':'创建',name=>{
    if (!name) return false
    if (list) list.name = name
    else lists.push({id:crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'),name,ids:addId?[addId]:[]})
    save('lists',lists)
    render()
    if (addId) toast('已加入「'+name+'」')
  })
}
function shortcuts() {
  const keys = [['/ 或 ⌘ K','搜索'],['回车','播放第一条搜索结果'],['空格','播放或暂停'],['← / →','快退或快进 5 秒'],
    ['⇧ ← / ⇧ →','上一首或下一首'],['M','静音或取消静音'],['Q','播放队列'],['L','歌词'],['Esc','关闭面板或清空搜索']]
  dialog('快捷键',keys.map(([k,t])=>`<p>${t}<kbd>${k}</kbd></p>`).join(''))
}

let anchor
document.addEventListener('click', e=>{
  const btn = e.target.closest('[data-action]')
  if (!el.pop.contains(e.target)) el.pop.hidden = true
  if (!btn) return
  // After a pointer click, Space controls playback. Keep native activation for Tab users.
  if (e.detail > 0 && btn === document.activeElement) btn.blur()
  const {action,id,song:addId} = btn.dataset
  if (action!=='choose-list' && action!=='more') el.pop.hidden = true
  if (action==='refresh') return loadLibrary(true)
  if (action==='dismiss') return dismiss()
  if (action==='close-dialog') return el.dialog.close()
  if (action==='menu') return $('#app').classList.toggle('menu-open')
  if (action==='shortcuts') return shortcuts()
  if (!catalog) return
  switch (action) {
    case 'nav': go({type:id}); break
    case 'back': move(-1); break
    case 'forward': move(1); break
    case 'album': go({type:'album',id}); break
    case 'current': go({type:'album',id:song(player.current).albumCid}); break
    case 'clear': e.preventDefault(); search(''); el.search.focus(); break
    case 'field': search(el.search.value,id); break
    case 'artist': if(id) search(id,'artist'); break
    case 'mix':
      selection = mix(catalog.songs.map(i=>i.cid)).slice(0,8)
      visible = selection
      $('.picks').innerHTML = selection.map((cid,i)=>row(song(cid),i,true)).join('')
      sync()
      break
    case 'slide':
      slide = +id
      $('.hero').outerHTML = hero()
      setHero()
      sync()
      break
    case 'play-all': player.playFrom(visible,visible[0]); break
    case 'play-album': {
      const ids = album(id).ids
      if (ids.length) player.playFrom(ids,ids[0])
      break
    }
    case 'feature':
      if (id===player.current && (player.active || el.audio.currentSrc)) player.toggle()
      else player.playFrom(features,id)
      break
    case 'play': player.playFrom(visible,id); break
    case 'prev': player.step(-1); break
    case 'next': player.step(1); break
    case 'queue-play': id===player.current ? player.toggle() : player.open(id); break
    case 'toggle': player.toggle(); break
    case 'mute': mute(); break
    case 'repeat':
      player.repeat = (player.repeat+1)%3
      sync()
      player.save()
      toast(btn.title)
      break
    case 'shuffle':
      player.toggleShuffle()
      toast(player.shuffle ? '随机播放已开启' : '已恢复原曲序')
      break
    case 'lyrics': case 'queue': showPanel(panel===action?'':action); break
    case 'seek':
      if (Number.isFinite(el.audio.duration)) el.audio.currentTime = Math.max(0,+id)
      else player.open(player.current,Math.max(0,+id))
      break
    case 'dequeue': player.editQueue(id,'remove'); break
    case 'up-next': player.editQueue(id,'next'); break
    case 'append': player.editQueue(id,'last'); break
    case 'favorite': {
      const cid = id || player.current
      if (likes.has(cid)) likes.delete(cid)
      else likes.add(cid)
      save('likes',[...likes])
      if (route().type==='likes') render()
      else syncHearts()
      break
    }
    case 'more': anchor = btn; popover(anchor,id); break
    case 'choose-list': popover(anchor,id,true); break
    case 'list': go({type:'list',id}); break
    case 'new-list': editList(null,addId); break
    case 'edit-list': editList(listById(id)); break
    case 'delete-list': {
      const list = listById(id)
      dialog('删除歌单',`<p>确认删除「${escape(list.name)}」？</p>`,'删除',()=>{
        lists.splice(lists.indexOf(list),1)
        save('lists',lists)
        go({type:'home'},true)
      })
      break
    }
    case 'add-list': {
      const list = listById(id)
      if (list.ids.includes(addId)) return toast('歌单已包含这首歌')
      list.ids.push(addId)
      save('lists',lists)
      toast('已加入「'+list.name+'」')
      if (route().id===id) render()
      break
    }
    case 'unlist': {
      const list = listById(route().id)
      list.ids = list.ids.filter(i=>i!==id)
      save('lists',lists)
      render()
      break
    }
  }
})
el.scroll.addEventListener('scroll',()=>{el.pop.hidden=true},{passive:true})
document.addEventListener('keydown',e=>{
  if (e.isComposing || el.dialog.open) return
  const key = e.key.toLowerCase()
  if (key==='escape') {
    if (!el.pop.hidden || panel || $('#app').classList.contains('menu-open')) dismiss()
    else if (route().type==='search') search('')
    else el.search.blur()
    return
  }
  const editing = e.target.matches('input:not([type=range])')
  if ((key==='/' && !editing) || (key==='k' && (e.metaKey || e.ctrlKey))) {
    e.preventDefault()
    dismiss()
    el.search.focus()
    el.search.select()
    return
  }
  if (!catalog || editing || e.metaKey || e.ctrlKey || e.altKey) return
  if (key===' ' && e.target.matches('button:focus-visible')) return
  if (key===' ') player.toggle()
  else if (key==='q' || key==='l') {
    const name = key==='q' ? 'queue' : 'lyrics'
    showPanel(panel===name?'':name)
  } else if (key==='m') mute()
  else if ((key==='arrowleft'||key==='arrowright') && e.target.type!=='range') {
    const direction = key==='arrowleft'?-1:1
    if (e.shiftKey) player.step(direction)
    else if (Number.isFinite(el.audio.duration)) el.audio.currentTime = Math.max(0,el.audio.currentTime+direction*5)
  } else return
  e.preventDefault()
})
if ('mediaSession' in navigator) {
  const handlers = {play:()=>!player.active && player.toggle(),pause:()=>player.active && player.toggle(),
    nexttrack:()=>player.step(1),previoustrack:()=>player.step(-1),
    seekto:({seekTime})=>{if (Number.isFinite(seekTime)) el.audio.currentTime=seekTime}}
  for (const [name,handler] of Object.entries(handlers)) {
    try { navigator.mediaSession.setActionHandler(name,handler) } catch {}
  }
}
document.addEventListener('error',e=>{
  if (e.target.tagName==='IMG') e.target.style.visibility='hidden'
},true)
syncNav()
loadLibrary()
