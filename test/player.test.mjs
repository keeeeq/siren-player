import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Player, parseLyrics, time} from '../public/player.mjs'

function prepare(ids=['0003','0002','0001']) {
  const audio = Object.assign(new EventTarget(), {
    paused:true, currentTime:0, duration:NaN, ended:false,
    pause(){ this.paused = true },
    play(){ this.paused = false; this.dispatchEvent(new Event('playing')) },
    removeAttribute(){ this.src = '' }, load(){}
  })
  const errors = [], played = []
  const player = new Player(audio,{update(){},progress(){},save(){},
    played:id=>played.push(id),message:msg=>errors.push(msg)})
  player.restore({},ids,id=>ids.includes(id))
  return {player,played,errors}
}

test('queue is a snapshot, shuffle and edits keep the current track',()=>{
  const ids = ['0003','0002','0001']
  const {player} = prepare(ids)
  player.current = '0002'
  player.toggleShuffle()
  assert.equal(player.queue[0],'0002')
  player.editQueue('0004','next')
  player.editQueue('0003','last')
  assert.equal(player.queue[1],'0004')
  assert.deepEqual(player.queue.toSorted(),['0001','0002','0003','0004'])
  player.toggleShuffle()
  assert.deepEqual(player.queue,['0002','0004','0001','0003'])
  player.editQueue('0001','remove')
  assert.deepEqual(player.queue,['0002','0004','0003'])
  assert.equal(player.current,'0002')
  assert.deepEqual(ids,['0003','0002','0001'])
})

test('restores valid IDs, volume, and paused position without saving audio links',()=>{
  const {player} = prepare()
  player.restore({id:'02',queue:['01','02','03','03'],original:['03','02','01'],
    volume:.4,position:70,repeat:1},[],id=>id!=='01')
  assert.deepEqual(player.queue,['02','03'])
  assert.deepEqual(player.original,['03','02'])
  assert.equal(player.current,'02')
  assert.equal(player.active,false)
  player.audio.src = 'https://res01.hycdn.cn/temp.wav'
  assert.equal(player.snapshot().position,70)
  assert.equal(player.snapshot().volume,.4)
  assert(!JSON.stringify(player.snapshot()).includes('hycdn'))
})

test('the most recent selection wins even if an earlier response is late',async t=>{
  const {player,played,errors} = prepare()
  let resolve
  const promise = new Promise(r=>{resolve=r})
  const slow = {resolve,promise}
  const details = id => Response.json({sourceUrl:'https://res01.hycdn.cn/'+id+'.wav?sig=test'})
  t.mock.method(globalThis,'fetch',url=>url.endsWith('0001')?slow.promise:details('0002'))
  const first = player.open('0001')
  await player.open('0002')
  slow.resolve(details('0001'))
  await first
  assert.deepEqual(played,['0002'])
  assert.equal(player.audio.src,'https://res01.hycdn.cn/0002.wav?sig=test')
  assert.equal(player.format,'WAV')
  assert.deepEqual(errors,[])
})

test('lyrics keep multiple timestamps, offsets and hundredths',()=>{
  assert.deepEqual(parseLyrics('[offset:150]\n[00:03.15][00:05.150] line\n[00:02.15] first'),[
    {at:2,text:'first'},{at:3,text:'line'},{at:5,text:'line'}
  ])
  assert.equal(time(242.087),'4:02')
  assert.equal(time(NaN),'–:––')
})
