// Small, shared line icons. Text labels live on the controls.
const paths = {
  discover:'<circle cx="12" cy="12" r="9.3"/><path d="m16 8-2.4 5.6L8 16l2.4-5.6Z" fill="currentColor"/>',
  track:'<path d="M9 17.5V5l12-2v12.5M9 9l12-2"/><ellipse cx="5.7" cy="18" rx="3.3" ry="2.8"/><ellipse cx="17.7" cy="16" rx="3.3" ry="2.8"/>',
  album:'<circle cx="12" cy="12" r="9.25"/><circle cx="12" cy="12" r="2.2"/><path d="M6 12a6 6 0 0 1 6-6m6 6a6 6 0 0 1-6 6"/>',
  heart:'<path d="M20.3 5.6A5.45 5.45 0 0 0 12 6.2a5.45 5.45 0 0 0-8.3-.6C-1 10.6 5.5 16 12 21c6.5-5 13-10.4 8.3-15.4Z"/>',
  recent:'<path d="M3 11a9 9 0 1 1 2.35 7M3 5.8v5.3h5.3M12 7.2V12l3.2 2"/>',
  list:'<path d="M3 5h15M3 10h10M3 15h6M19 17.7V9l3-1"/><ellipse cx="15.9" cy="18.2" rx="3.1" ry="2.6"/>',
  add:'<path d="M5 12h14M12 5v14"/>',
  arrow:'<path d="m9 5 7 7-7 7"/>',
  back:'<path d="m15 5-7 7 7 7"/>',
  external:'<path d="M7 17 18 6M8 6h10v10"/>',
  search:'<circle cx="10.7" cy="10.7" r="7.6"/><path d="m17 17 4.5 4.5"/>',
  clear:'<path d="m6 6 12 12m0-12L6 18"/>',
  refresh:'<path d="M3.5 11a8.5 8.5 0 0 1 15.8-3.3l1 1.8m.2-5v5h-5M20.5 13a8.5 8.5 0 0 1-15.8 3.3l-1-1.8m-.2 5v-5h5"/>',
  keyboard:'<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M9 15.5h6"/>',
  bars:'<path d="M3 10v4M7.5 6v12M12 3v18M16.5 8v8M21 10v4" stroke-width="2.5"/>',
  play:'<path d="M6 4.6C6 3.2 7 2.7 8.3 3.4l12 7.2q2.2 1.4 0 2.8l-12 7.2C7 21.3 6 20.8 6 19.4Z" stroke="none" fill="currentColor"/>',
  pause:'<path d="M7.8 5v14m8.4-14v14" stroke-width="5" stroke-linecap="round"/>',
  prev:'<path fill="currentColor" d="M4 4h1.6q.8 0 .8 1v14q0 1-.8 1H4q-.8 0-.8-1V5Q3.2 4 4 4Zm15.8 1.2q0-1.8-1.7-.85L7.8 11q-1.6 1 0 2l10.3 6.65q1.7.95 1.7-.85Z" stroke="none"/>',
  next:'<g transform="translate(24 0) scale(-1 1)"><use href="#i-prev"/></g>',
  shuffle:'<path d="M3 6h2.2c5.7 0 7 12 12.6 12H21m-3-3 3 3-3 3M3 18h2.2c1.8 0 3-1.2 4.3-3.3M14.5 9c1.2-1.8 2-3 4-3H21m-3-3 3 3-3 3"/>',
  repeat:'<path d="M3 12v-1.6A4.4 4.4 0 0 1 7.4 6H20m-3-3 3 3-3 3M21 12v1.6a4.4 4.4 0 0 1-4.4 4.4H4m3-3-3 3 3 3"/>',
  one:'<path d="M3 12V9a3 3 0 0 1 3-3h14m-3-3 3 3-3 3M21 12v3a3 3 0 0 1-3 3H4m3-3-3 3 3 3m3.5-11 2-1v6"/>',
  volume:'<path d="M3 9h4l5-4v14l-5-4H3ZM16 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  mute:'<path d="M3 9h4l5-4v14l-5-4H3Zm13 1 5 5m-5 0 5-5"/>',
  queue:'<path d="M3 5h17M3 11h10M3 17h7"/><path fill="currentColor" d="M15 11v9l7-4.5Z"/>',
  more:'<path d="M5 12h.1m6.9 0h.1m6.9 0h.1" stroke-linecap="round" stroke-width="3.6"/>',
  menu:'<path d="M3 5h18M3 12h18M3 19h18"/>',
  remove:'<path d="M4 6h16m-11 0V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7"/>',
  edit:'<path d="M13 6 4 15l-1 6 6-1 9-9Zm0 0 3-3q1-1 2.5.5l2 2Q22 7 21 8l-3 3"/>',
  upcoming:'<path d="M3 5h18M3 10h10M3 15h7m8-3v9m-4.5-4.5h9"/>',
  check:'<path d="m4 12 5 5L20 6"/>',
  loading:'<path d="M21 12a9 9 0 1 1-9-9"/>'
}
export function initIcons() {
  document.body.insertAdjacentHTML('afterbegin','<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>'+
    Object.entries(paths).map(([name,path])=>'<symbol viewBox="0 0 24 24" id="i-'+name+'">'+path+'</symbol>').join('')+'</defs></svg>')
}
export function icon(name, size=20) {
  return '<svg aria-hidden="true" class="icon i-'+name+'" width="'+size+'" height="'+size+'"><use href="#i-'+name+'"/></svg>'
}
