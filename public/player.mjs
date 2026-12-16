// Keep the media element independent of every view, including the queue drawer.
export function mix(ids) {
  const items = [...ids]
  for (let n = items.length - 1; n > 0; n--) {
    const i = Math.floor(Math.random() * (n + 1))
    ;[items[n], items[i]] = [items[i], items[n]]
  }
  return items
}

export function time(value) {
  return Number.isFinite(value) ?
    Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0') : '–:––'
}

export class Player {
  queue = []
  original = null
  repeat = 0 // stop at end, repeat all, repeat one
  current = ''
  format = ''
  pending = false
  waiting = false
  position = 0
  #request
  #lastSaved = 0
  #retry = false
  #ready = false

  constructor(audio, {update, progress, played, message, save}) {
    this.audio = audio
    this.update = update
    this.message = message
    this.save = save
    const on = (event, handler) => audio.addEventListener(event, handler)
    on('playing', () => {
      this.waiting = false
      if (!this.#ready) return
      played(this.current)
      update()
    })
    on('waiting', () => { this.waiting = true; update() })
    on('play', update)
    on('pause', () => { this.waiting = false; update() })
    on('durationchange', progress)
    on('loadedmetadata', () => {
      if (this.position > 0 && this.position < audio.duration - 1) audio.currentTime = this.position
      this.position = 0
      progress()
    })
    on('timeupdate', () => {
      progress()
      if (!audio.paused && Date.now() - this.#lastSaved > 5000) {
        save()
        this.#lastSaved = Date.now()
      }
    })
    on('error', () => {
      if (!this.#ready || !audio.error) return
      const pos = audio.currentTime
      this.#ready = this.waiting = false
      if (!this.#retry) {
        this.open(this.current, pos, true)
      } else {
        update()
        message('官方音源暂时无法播放，请重试或切换歌曲')
      }
    })
    on('ended', () => {
      if (this.repeat === 2) return this.open(this.current)
      if (!this.repeat && this.index === this.queue.length - 1) return update()
      this.step(1)
    })
  }

  get index() { return this.queue.indexOf(this.current) }
  get active() { return this.pending || (!this.audio.paused && !this.audio.ended) }
  get shuffle() { return !!this.original }

  restore(data, fallback, valid) {
    const filtered = ids => Array.isArray(ids) ? [...new Set(ids.filter(valid))] : []
    const queue = filtered(data.queue)
    this.queue = queue.length ? queue : fallback
    this.current = this.queue.includes(data.id) ? data.id : this.queue[0]
    if (this.current === data.id) this.position = Number(data.position) || 0
    this.repeat = [1,2].includes(data.repeat) ? data.repeat : 0
    const original = filtered(data.original)
    this.original = original.length === this.queue.length && original.every(id => this.queue.includes(id)) ? original : null
    this.audio.volume = (data.volume >= 0 && data.volume <= 1) ? data.volume : .7
    this.audio.muted = !!data.muted
  }

  snapshot() {
    const {current,queue,original,repeat,audio} = this
    return {id:current,queue,original,repeat,volume:audio.volume,muted:audio.muted,
      position:audio.ended ? 0 : this.position || audio.currentTime}
  }

  async #start(request) {
    try {
      await this.audio.play()
    } catch (e) {
      if (request !== this.#request || this.audio.error || e.name === 'AbortError') return
      this.waiting = false
      this.message(e.name === 'NotAllowedError' ? '浏览器需要确认播放，请再点一次播放' : '播放失败，请重新选择歌曲')
      this.update()
    }
  }

  async open(id, position = 0, retry = false) {
    if (!id) return
    this.#request?.abort()
    const request = this.#request = new AbortController()
    const audio = this.audio
    this.current = id
    this.#retry = retry
    this.#ready = false
    this.pending = true
    this.position = position
    this.waiting = false
    this.format = ''
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    this.update()
    this.save()
    try {
      const response = await fetch('/api/song/' + id, {cache:'no-store', signal:request.signal})
      if (!response.ok) throw new Error()
      const song = await response.json()
      const url = new URL(song.sourceUrl)
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.hycdn.cn')) throw new Error()
      if (request.signal.aborted) return
      this.format = url.pathname.match(/\.(mp3|wav|flac|aac|m4a|ogg)$/i)?.[1].toUpperCase() || '原音'
      this.#ready = true
      audio.src = song.sourceUrl
      this.pending = false
      await this.#start(request)
    } catch {
      if (request.signal.aborted) return
      this.pending = false
      this.message('未能获取官网音源，请检查网络后重新播放')
    }
    if (!request.signal.aborted) this.update()
  }

  toggle() {
    if (this.pending) {
      this.#request.abort()
      this.pending = false
      this.update()
    } else if (this.active) {
      this.audio.pause()
      this.save()
    } else if (!this.#ready || this.audio.ended) {
      this.open(this.current, this.position)
    } else {
      this.#start(this.#request)
    }
  }

  playFrom(ids, id) {
    this.queue = [...ids]
    if (this.shuffle) {
      this.original = this.queue
      this.queue = [id,...mix(this.queue.filter(item => item !== id))]
    }
    this.open(id)
  }

  step(delta) {
    const count = this.queue.length
    if (count) this.open(this.queue[(this.index + delta + count) % count])
  }

  toggleShuffle() {
    if (this.original) {
      this.queue = this.original
      this.original = null
    } else {
      this.original = this.queue
      this.queue = [this.current,...mix(this.queue.filter(id => id !== this.current))]
    }
    this.update()
    this.save()
  }

  editQueue(id, operation) {
    if (id === this.current) return this.message('这是当前曲目')
    const edit = list => {
      const result = list.filter(item => item !== id)
      if (operation === 'next') result.splice(result.indexOf(this.current) + 1, 0, id)
      if (operation === 'last') result.push(id)
      return result
    }
    this.queue = edit(this.queue)
    if (this.original) this.original = edit(this.original)
    this.update()
    this.save()
    if (operation !== 'remove') this.message(operation === 'last' ? '已加入队列末尾' : '已设为下一首')
  }
}

export function parseLyrics(text) {
  const rows = []
  const offset = Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0) / 1000
  for (const line of text.split(/\r?\n/)) {
    const pattern = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g
    const content = line.replace(pattern,'').trim()
    if (!content) continue
    for (const match of line.matchAll(pattern)) {
      rows.push({at:Number(match[1]) * 60 + Number(match[2].replace(':','.')) - offset, text:content})
    }
  }
  return rows.sort((a,b) => a.at - b.at)
}
