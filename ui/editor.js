'use strict'
const $ = (q) => document.querySelector(q),
  $$ = (q) => Array.from(document.querySelectorAll(q)),
  esc = (v) =>
    String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;'),
  ico = (name, size = 17) => `<svg class="i" style="--size:${size}px"><use href="#i-${name}"/></svg>`,
  btn = (cmd, icon, title, cl = '', caption = '', size = 17, disabled = false) =>
    `<button data-c="${esc(cmd)}" class="${caption ? '' : 'icon'} ${cl}" title="${esc(title)}" aria-label="${esc(title)}" ${disabled ? 'disabled' : ''}>${icon ? ico(icon, size) : ''}${caption}</button>`,
  sp = '<span class="spacer"></span>',
  vl = '<span class="vline"></span>',
  stage = $('#stage'),
  plane = $('#plane'),
  world = $('#world'),
  marks = $('#marks'),
  modal = $('#modal'),
  popup = $('#popup'),
  round = (v) => Math.round(v * 100) / 100,
  clamp = (n, a, b) => Math.max(a, Math.min(n, b)),
  clone = (o) => JSON.parse(JSON.stringify(o)),
  uid = () => 'u' + Math.random().toString(36).slice(2),
  cmdKey = (e) => e.metaKey || e.ctrlKey,
  px = (x, y, w, h) => `left:${x}px;top:${y}px;width:${w}px;height:${h}px;`,
  types = {
    frame: 'Фрейм',
    group: 'Группа',
    rect: 'Прямоугольник',
    ellipse: 'Эллипс',
    star: 'Звезда',
    line: 'Линия',
    arrow: 'Стрелка',
    polygon: 'Многоугольник',
    path: 'Контур',
    image: 'Изображение',
    component: 'Компонент',
    instance: 'Экземпляр',
    text: 'Текст',
    select: 'Выделение',
    hand: 'Рука',
    pen: 'Перо',
    pencil: 'Карандаш',
    comment: 'Комментарий',
  },
  icons = {
    frame: 'hash',
    group: 'square-dashed',
    rect: 'square',
    ellipse: 'circle',
    star: 'star',
    line: 'minus',
    arrow: 'arrow-up-right',
    polygon: 'triangle',
    path: 'pen-tool',
    component: 'component',
    instance: 'diamond',
    image: 'image',
    text: 'type',
    select: 'mouse-pointer-2',
    pen: 'pen-tool',
    pencil: 'pencil',
    comment: 'message-square',
    hand: 'hand',
  },
  keys = {
    select: 'V',
    frame: 'F',
    rect: 'R',
    ellipse: 'O',
    line: 'L',
    arrow: '⇧L',
    text: 'T',
    pen: 'P',
    pencil: '⇧P',
    comment: 'C',
    hand: 'H',
    image: '⇧⌘K',
  },
  shapes = ['rect', 'ellipse', 'line', 'arrow', 'polygon', 'star'],
  presets = [
    ['iPhone 14', 390, 844],
    ['iPhone 16 Pro', 402, 874],
    ['Android', 360, 800],
    ['iPad', 834, 1194],
    ['Desktop', 1440, 1024],
    ['Full HD', 1920, 1080],
    ['Пост', 1080, 1080],
  ]
const mac = /Mac/.test(navigator.platform)
document.body.classList.toggle('mac', mac && !!window.ipc)
let seq = 0,
  pending = new Map(),
  toastTimer
window.receive = (n, v) => {
  const waiter = pending.get(n)
  if (!waiter) return
  pending.delete(n)
  v.error ? waiter.reject(Error(v.error)) : waiter.resolve(v.data)
}
function rpc(action, opts = {}) {
  const q = { ...opts, action, trackScene: true, seq: ++seq }
  if (
    doc?.images &&
    opts.file === doc.id &&
    ['edit', 'undo', 'redo', 'restore', 'poll', 'load'].includes(action)
  )
    q.knownImages = Object.keys(doc.images)
  return new Promise((resolve, reject) => {
    pending.set(q.seq, { resolve, reject })
    window.ipc.postMessage(JSON.stringify(q))
  })
}
function toast(text, ms = 2450) {
  const el = $('#toast')
  el.textContent = text
  el.classList.add('visible')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('visible'), ms)
}
window.addEventListener('unhandledrejection', (e) => toast(e.reason.message || String(e.reason), 4200))
window.addEventListener('error', (e) => toast(e.message, 5000))
let state,
  doc,
  page,
  sel = [],
  index = new Map(),
  items = [],
  frames = [],
  expanded = new Set(),
  tool = 'select',
  shape = 'rect',
  pathTool = 'pen',
  tab = 'design',
  leftTab = 'layers',
  hover = '',
  search = '',
  searching = false
let z = 1,
  ox = 0,
  oy = 0,
  drag = null,
  space = false,
  ratio = false,
  dots = true,
  snap = true,
  showGrid = true,
  pen = [],
  buffer = [],
  lastPoint = { x: 0, y: 0 },
  preview = '',
  inFlight = 0,
  queue = Promise.resolve(),
  cfg,
  autoFit = true,
  editingPath = '',
  menuCallback = null
const obj = (id) => index.get(id)?.n,
  parent = (id) => index.get(id)?.p,
  chosen = () => sel.map(obj).filter(Boolean),
  one = () => animatedSelection(),
  box = (id) => {
    let it = index.get(id)
    return it && { x: it.x, y: it.y, w: it.n.w, h: it.n.h }
  },
  union = (arr) => {
    if (!arr.length) return { x: 0, y: 0, w: 1, h: 1 }
    const x = Math.min(...arr.map((r) => r.x)),
      y = Math.min(...arr.map((r) => r.y))
    return {
      x,
      y,
      w: Math.max(...arr.map((r) => r.x + r.w)) - x,
      h: Math.max(...arr.map((r) => r.y + r.h)) - y,
    }
  },
  selectedBox = () => union(sel.map(poseBox).filter(Boolean)),
  descendant = (id, ancestor) => {
    while (parent(id)) {
      if (parent(id).id === ancestor) return true
      id = parent(id).id
    }
    return false
  },
  worldPoint = (clientX, clientY) => {
    const b = stage.getBoundingClientRect()
    return { x: (clientX - b.left - ox) / z, y: (clientY - b.top - oy) / z }
  },
  center = () => ({ x: (stage.clientWidth / 2 - ox) / z, y: (stage.clientHeight / 2 - oy) / z }),
  local = (pt, p) => ({
    x: round(pt.x - (index.get(p?.id)?.x || 0)),
    y: round(pt.y - (index.get(p?.id)?.y || 0)),
  }),
  walk = (n) => [n, ...(n.children || []).flatMap(walk)],
  update = (id, props) => ({ op: 'update', id, props }),
  resolveColor = (c) => (c?.startsWith('$') ? doc.colors[c.slice(1)] || '#999999' : c || 'none'),
  auto = (n) => ['row', 'column', 'grid'].includes(n?.layout)
function reindex() {
  index.clear()
  items = []
  frames = []
  function visit(p, x, y, locked, hidden) {
    for (const n of p.children || []) {
      const it = { n, p, x: x + n.x, y: y + n.y, locked: locked || n.locked, hidden: hidden || n.hidden }
      index.set(n.id, it)
      items.push(it)
      if (n.type === 'frame') frames.push(it)
      visit(n, it.x, it.y, it.locked, it.hidden)
    }
  }
  visit(page, 0, 0, false, false)
}
function remember() {
  return rpc('select', { file: doc.id, page: page.id, selection: sel })
}
function select(ids, save = true, keepTimelineKeys = false) {
  const next = [...new Set(ids)].filter(
    (id) => index.has(id) && !ids.some((a) => a !== id && descendant(id, a)),
  )
  if (save && !keepTimelineKeys && (next.length !== sel.length || next.some((id, i) => id !== sel[i])))
    selectedTimelineKeys = []
  sel = next
  if (!sel.includes(editingPath) || one()?.type !== 'path') editingPath = ''
  for (let id of sel)
    while (parent(id) && parent(id) !== page) {
      id = parent(id).id
      expanded.add(id)
    }
  if (save) remember()
  layers()
  properties()
  overlay()
  labels()
  if (animationOpen) animationPanel()
}
function usedImages(nodes, images) {
  const values = Object.create(null)
  if (images)
    for (const node of nodes)
      for (const child of walk(node)) {
        if (child.type !== 'image' || !child.src?.startsWith('asset:')) continue
        const id = child.src.slice(6)
        if (typeof images[id] === 'string') values[id] = images[id]
      }
  return values
}
function imageOps(images) {
  const values = Object.fromEntries(Object.entries(images || {}).filter(([id]) => !doc.images?.[id]))
  return Object.keys(values).length ? [{ op: 'images', values }] : []
}
const imageURLs = new Map()
function loadImages(root) {
  for (const image of root.querySelectorAll('image[data-asset]')) {
    const key = image.dataset.asset
    const src = doc.images?.[key]
    if (!src) continue
    if (!imageURLs.has(key)) {
      const i = src.indexOf(',')
      if (!URL.createObjectURL) {
        image.setAttribute('href', src)
        continue
      }
      try {
        const b64 = src.slice(i + 1)
        let bytes
        if (Uint8Array.fromBase64) bytes = Uint8Array.fromBase64(b64)
        else {
          const raw = atob(b64)
          bytes = new Uint8Array(raw.length)
          for (let j = 0; j < bytes.length; j++) bytes[j] = raw.charCodeAt(j)
        }
        imageURLs.set(key, URL.createObjectURL(new Blob([bytes], { type: src.slice(5, src.indexOf(';')) })))
      } catch {
        continue
      }
    }
    image.setAttribute('href', imageURLs.get(key))
  }
}
function ingest(st, selection, fitView = false) {
  if (st.doc.images && doc?.id === st.doc.id)
    for (const key of Object.keys(st.doc.images)) {
      if (st.doc.images[key] === null) st.doc.images[key] = doc.images?.[key]
    }
  for (const [key, url] of imageURLs)
    if (doc?.id !== st.doc.id || !st.doc.images?.[key]) {
      URL.revokeObjectURL(url)
      imageURLs.delete(key)
    }
  let change = doc?.id !== st.doc.id || page?.id !== st.page
  state = st
  doc = st.doc
  page = doc.children.find((n) => n.id === st.page) || doc.children[0]
  if (/^#[0-9a-f]{6}$/i.test(page.canvas)) stage.style.setProperty('--canvas', page.canvas)
  else stage.style.removeProperty('--canvas')
  if (change) {
    expanded = new Set(
      page.children
        .filter((n) => n.type === 'frame' || n.type === 'component')
        .slice(0, 4)
        .map((n) => n.id),
    )
    hover = ''
    editingPath = ''
    pen = []
    search = ''
    searching = false
  }
  reindex()
  if (st.sceneChanges) {
    const fragment = document.createElementNS(world.namespaceURI, 'g')
    for (const [position, , markup] of st.sceneChanges) {
      fragment.innerHTML = markup
      const layer = fragment.firstElementChild
      world.children[position].replaceWith(layer)
      loadImages(layer)
    }
  } else {
    world.innerHTML = st.scene
    loadImages(world)
  }
  delete st.scene
  delete st.sceneChanges
  header()
  dock()
  leftHeader()
  if (change || fitView) fit()
  else transform()
  select(selection === 'created' ? st.created : (selection ?? (change ? st.selection : sel)), false)
  if (selection != null || change) remember()
  if (change) resetAnimation()
  if (animationOpen) {
    animationPanel()
    sampleCanvas()
  }
  persistSpace()
}
function mutate(action, args, selection, fitView = false) {
  const key = doc.id,
    pg = page.id
  inFlight++
  const perform = async () => {
    if (doc.id !== key || page.id !== pg) return
    try {
      const sceneBase = animationOpen ? undefined : state.rev
      let st = await rpc(action, { file: key, page: pg, rev: state.rev, sceneBase, ...args })
      if (st.sceneChanges?.some(([position, id]) => world.children[position]?.dataset.node !== id)) {
        const created = st.created
        st = await rpc('load', { file: key })
        st.created = created
      }
      ingest(st, selection, fitView)
      return st
    } catch (e) {
      if (e.message.includes('Конфликт')) ingest(await rpc('load', {}))
      else {
        world.innerHTML = (await rpc('load', { file: key })).scene
        loadImages(world)
        overlay()
        properties()
      }
      toast(e.message, 4300)
    }
  }
  const result = queue.then(perform).finally(() => inFlight--)
  queue = result.catch(() => {})
  return result
}
function edit(ops, label = 'Изменение', selection) {
  if (!ops.length) return Promise.resolve()
  return mutate('edit', { ops, label }, selection)
}
function patch(props, label = 'Свойства') {
  const keyed = keyframePatch(props)
  if (keyed) return keyed
  return edit(
    chosen()
      .filter((n) => !index.get(n.id).locked || 'locked' in props || 'hidden' in props)
      .map((n) => update(n.id, props)),
    label,
  )
}
async function openFile(action, opts = {}) {
  await queue
  if (switching) return
  captureView()
  switching = true
  let st
  try {
    st = await rpc(action, opts)
  } finally {
    switching = false
  }
  exitHome()
  closeModal()
  leftTab = 'layers'
  tab = 'design'
  setTool('select')
  ingest(st, null, true)
}
async function changePage(id, ids = []) {
  await queue
  captureView()
  await rpc('select', { file: doc.id, page: id, selection: ids })
  ingest(await rpc('load', { file: doc.id }), ids, true)
  restoreView()
}
const shortcut = (key) =>
  mac
    ? key
    : key
        .replaceAll('⇧⌘', 'Ctrl+Shift+')
        .replaceAll('⌥⌘', 'Ctrl+Alt+')
        .replaceAll('⌘', 'Ctrl+')
        .replaceAll('⌥', 'Alt+')
let previousHeader = ''
function header() {
  maintainTabs()
  const key = JSON.stringify([homeActive, choosing, doc.id, workspace.tabs])
  // Editing a layer should not move the tab strip or steal focus.
  if (previousHeader === key) {
    if (!homeActive) {
      $('#head [data-c="undo"]').disabled = !state.undo
      $('#head [data-c="redo"]').disabled = !state.redo
    }
    return
  }
  previousHeader = key
  const offset = $('#tabScroll')?.scrollLeft || 0
  const brand = `<button id="brand" data-c="main" title="Forma${document.body.classList.contains('dev') ? ' Dev' : ''} · Меню" aria-label="Меню Forma"><svg viewBox="0 0 32 32"><path fill="#345CF4" d="M3 9Q3 6 6 5L22 1Q25 0 25 3V9L3 15Z"/><path fill="#688BFF" d="M3 17L28 10V16L3 23Z"/><path fill="#2749D9" d="M3 25L14 22V28L6 31Q3 32 3 29Z"/></svg>${homeActive ? '<strong>Forma</strong>' : ''}${ico('chevron-down', 12)}</button>`
  const controls = homeActive
    ? ''
    : btn('left', 'panel-left', 'Боковая панель', '', '', 16) +
      btn('undo', 'undo-2', 'Отменить  ' + shortcut('⌘Z'), '', '', 16, !state.undo) +
      btn('redo', 'redo-2', 'Повторить  ' + shortcut('⇧⌘Z'), '', '', 16, !state.redo)
  const actions = homeActive
    ? ''
    : btn('anim:toggle', 'clock', 'Таймлайн анимации', '', '', 16) +
      btn('preview', 'play', 'Показать прототип  ' + shortcut('⌥⌘P'), '', '', 16) +
      btn('export', 'arrow-up-from-line', 'Экспорт', 'primary', 'Экспорт', 15)
  $('#head').innerHTML =
    `<div class="head-start">${brand}${controls}</div>${tabStrip()}<div class="head-end"><button id="mcp" data-c="mcp" title="Подключение MCP">${ico('plug', 15)}MCP</button>${actions}</div>`
  $('#tabScroll').scrollLeft = offset
  showActiveTab()
}
function dock() {
  const item = (t) =>
    btn(
      'tool:' + t,
      icons[t],
      types[t] + (keys[t] ? '  ' + keys[t] : ''),
      'dockitem ' + (tool === t ? 'active' : ''),
      '',
      20,
    )
  const sub = (cmd) => btn(cmd, 'chevron-down', 'Другие инструменты', 'sub', '', 12)
  $('#dock').innerHTML =
    item('select') +
    vl +
    item('frame') +
    item(shape) +
    sub('shapes') +
    item(pathTool) +
    sub('pens') +
    item('text') +
    item('image') +
    vl +
    item('hand') +
    item('comment')
  stage.style.cursor =
    space || tool === 'hand' ? 'grab' : tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair'
  $('#tip').textContent =
    tool === 'pen'
      ? 'Ставьте точки · Тяните для изгиба · Enter завершает'
      : tool === 'frame'
        ? 'Нарисуйте фрейм или выберите размер справа'
        : tool === 'comment'
          ? 'Нажмите на холст, чтобы оставить комментарий'
          : ''
  $('#tip').style.display = $('#tip').textContent ? 'block' : 'none'
}
function setTool(t) {
  if (t === 'image') return pickFile('image')
  tool = t
  editingPath = ''
  if (shapes.includes(t)) shape = t
  if (['pencil', 'pen'].includes(t)) pathTool = t
  if (t !== 'pen') pen = []
  dock()
  properties()
  overlay()
}
function fit(ids) {
  const all = ids?.length ? ids.map(box).filter(Boolean) : page.children.filter((n) => !n.hidden)
  const b = union(all),
    w = stage.clientWidth,
    h = stage.clientHeight
  const top = 70,
    bottom = 114
  z = all.length
    ? clamp(
        Math.min((w - 86) / Math.max(1, b.w), (h - bottom - top) / Math.max(1, b.h), ids ? 6 : 1.6),
        0.015,
        32,
      )
    : 1
  ox = Math.round((w - b.w * z) / 2 - b.x * z)
  oy = Math.round(top + (h - top - bottom - b.h * z) / 2 - b.y * z)
  autoFit = !ids
  transform()
}
function zoom(next, pt = center()) {
  const nz = clamp(next, 0.015, 64)
  ox += pt.x * (z - nz)
  oy += pt.y * (z - nz)
  z = nz
  autoFit = false
  transform()
}
function transform() {
  if (doc && !homeActive) persistSpace()
  plane.style.transform = `translate(${ox}px,${oy}px) scale(${z})`
  stage.classList.toggle('dots', dots)
  stage.style.backgroundPosition = `${ox % 16}px ${oy % 16}px`
  $('#zoom').innerHTML =
    btn('minus', 'minus', 'Уменьшить', '', '', 14) +
    btn('zoom', '', 'Масштаб', '', Math.round(z * 100) + '%' + ico('chevron-down', 12)) +
    btn('plus', 'plus', 'Увеличить', '', '', 14)
  labels()
  overlay()
}
function labels() {
  $('#labels').innerHTML = page.children
    .filter((n) => !n.hidden && ['frame', 'component'].includes(n.type))
    .map(
      (n) =>
        `<div class="tag ${sel.includes(n.id) ? 'selected' : ''}" data-label="${n.id}" style="left:${n.x}px;top:${n.y - 17 - 7 / z}px;transform:scale(${1 / z})">${ico(icons[n.type], 13)}${esc(n.name)}</div>`,
    )
    .join('')
}
function selectionOutline(b, handles = false, hovered = false, rot = 0) {
  const { x, y, w, h } = b
  const locked = sel.some((id) => index.get(id)?.locked)
  let controls = ''
  if (handles && !locked) {
    for (const [a, b, dir] of [
      [0, 0.5, 'w'],
      [1, 0.5, 'e'],
      [0.5, 0, 'n'],
      [0.5, 1, 's'],
      [0, 0, 'nw'],
      [0, 1, 'sw'],
      [1, 0, 'ne'],
      [1, 1, 'se'],
    ]) {
      const edge = a === 0.5 || b === 0.5
      controls += `<i data-handle="${dir}" class="handle ${edge ? 'edge' : ''}" style="left:${a * 100}%;top:${b * 100}%;cursor:${dir}-resize;${edge ? (a === 0.5 ? 'width:95%' : 'height:95%') : ''}"></i>`
    }
    if (sel.length === 1 && one()?.type !== 'frame')
      controls += `<i class="handle knob" data-handle="rotate" style="left:50%;top:-19px"></i>`
    controls += `<span class="size">${round(w)} × ${round(h)}</span>`
  }
  return `<div class="select ${hovered ? 'hover' : ''}" style="${px(ox + x * z, oy + y * z, w * z, h * z)}transform:rotate(${rot}deg)">${controls}</div>`
}
function overlay(extra = '') {
  if (!page) return
  let markup = ''
  if (showGrid)
    for (const { n, x, y, hidden } of frames)
      if (n.grid && !hidden) {
        const step = clamp(n.grid, 1, 2000) * z
        if (step >= 3)
          markup += `<div style="position:absolute;${px(ox + x * z, oy + y * z, n.w * z, n.h * z)}background:linear-gradient(to right,#ec547838 1px,transparent 1px),linear-gradient(to bottom,#ec547838 1px,transparent 1px);background-size:${step}px ${step}px"></div>`
      }
  for (const [i, n] of (page.comments || []).entries())
    if (!n.done)
      markup += `<button data-c="note:${i}" class="note" title="${esc(n.text)}" style="left:${ox + n.x * z}px;top:${oy + n.y * z}px">${i + 1}</button>`
  if (!editingPath && !drag && hover && box(hover) && !sel.includes(hover) && tool === 'select')
    markup += selectionOutline(
      poseBox(hover),
      false,
      true,
      (animationOpen ? animationPoses[hover]?.rotation : null) ?? obj(hover).rotation,
    )
  if (!drag?.hide && sel.length && tool === 'select' && !editingPath) {
    if (sel.length > 1)
      for (const id of sel)
        if (box(id))
          markup += selectionOutline(
            poseBox(id),
            false,
            true,
            (animationOpen ? animationPoses[id]?.rotation : null) ?? obj(id).rotation,
          )
    markup += selectionOutline(selectedBox(), true, false, sel.length === 1 ? one()?.rotation : 0)
  }
  if (pen.length) markup += pathOverlay(pen)
  if (editingPath && obj(editingPath)) markup += nodesOverlay(obj(editingPath))
  marks.innerHTML = markup + extra
}
function leftHeader() {
  $('#leftTop').innerHTML =
    `<div class="tabs">${btn('layers', '', 'Слои', 'tab ' + (leftTab === 'layers' ? 'active' : ''), 'Слои')}${btn('assets', '', 'Ресурсы', 'tab ' + (leftTab === 'assets' ? 'active' : ''), 'Ресурсы')}${btn('search', 'search', 'Поиск слоёв', '', '', 16)}</div>` +
    (searching
      ? `<div class="block compact"><input autofocus id="find" class="textinput" placeholder="Найти слой…" value="${esc(search)}"></div>`
      : '') +
    (leftTab === 'layers' && !searching
      ? `<div class="pages"><h3 class="pagetitle">Страницы${sp}${btn('newpage', 'plus', 'Добавить страницу', '', '', 17)}</h3><div id="pageList">${doc.children.map((p) => `<div class="row ${p === page ? 'active' : ''}" data-page="${p.id}">${ico('file', 15)}<span class="title ell">${esc(p.name)}</span>${p === page ? ico('check', 15) : ''}</div>`).join('')}</div></div>`
      : '') +
    `<div class="layerTitle"><h3>${leftTab === 'layers' ? 'Слои' : 'Компоненты'}${sp}${btn(leftTab === 'layers' ? 'collapse' : 'component', leftTab === 'layers' ? 'chevrons-down-up' : 'plus', leftTab === 'layers' ? 'Свернуть или развернуть' : 'Создать компонент', '', '', 16)}</h3></div>`
}
let layerMarkup = ''
function layers() {
  const row = (n, depth = 0) => {
    const has = n.children?.length && !search,
      open = expanded.has(n.id)
    const title = n.type === 'text' && n.name === 'Текст' ? n.text : n.name
    return (
      `<div class="row ${sel.includes(n.id) ? 'active' : ''} ${n.hidden ? 'faded' : ''} ${['instance', 'component'].includes(n.type) ? 'purple' : ''}" data-nodeid="${n.id}" style="padding-left:${4 + depth * 15}px" draggable="true">
   ${has ? btn('expand:' + n.id, open ? 'chevron-down' : 'chevron-right', 'Раскрыть', 'disclosure', '', 13) : '<span style="width:11px;flex-shrink:0"></span>'}
   ${ico(icons[n.type], 15)}<span class="title ell" title="${esc(title)}">${n.type === 'frame' && depth === 0 ? '<b>' + esc(title) + '</b>' : esc(title)}</span>
   ${btn('lock:' + n.id, n.locked ? 'lock' : 'lock-open', 'Блокировка', 'mini ' + (n.locked ? 'shown' : ''), '', 13)}${btn('visible:' + n.id, n.hidden ? 'eye-off' : 'eye', 'Видимость', 'mini ' + (n.hidden ? 'shown' : ''), '', 14)}</div>` +
      (has && open ? n.children.map((c) => row(c, depth + 1)).join('') : '')
    )
  }
  const needle = search.toLowerCase(),
    matches = (n) => (n.name + ' ' + (n.text || '')).toLowerCase().includes(needle)
  const markup =
    leftTab === 'layers'
      ? (search
          ? items.filter((i) => matches(i.n)).map((it) => row(it.n))
          : page.children.map((n) => row(n))
        ).join('') || '<div class="block dim">Нет слоёв</div>'
      : '<div class="block">' +
        btn(
          'componentLibraries',
          'folder-open',
          'Компоненты из других проектов',
          'soft',
          'Из другого проекта',
        ) +
        '</div>' +
        (mainComponents()
          .filter(matches)
          .map((n) =>
            btn(
              'instance:' + n.id,
              'component',
              'Вставить экземпляр',
              'menuitem purple',
              `<span class="ell">${esc(n.variantFamily ? `${n.variantFamily} / ${n.variantName || n.name}` : n.name)}</span>` +
                sp +
                ico('plus', 14),
            ),
          )
          .join('') || '<div class="block dim">Выделите слои и создайте компонент через ⌥⌘K.</div>') +
        palette()
  if (markup !== layerMarkup) {
    $('#tree').innerHTML = markup
    layerMarkup = markup
  }
}
function palette() {
  return `<section class="block"><h3>Цвета файла${sp}${btn('newcolor', 'plus', 'Создать цвет')}</h3>${Object.entries(
    doc.colors,
  )
    .map(
      ([k, c]) =>
        `<div class="flex" style="margin:5px 0">${swatch('token:' + k, c)}<button class="ell" data-c="applycolor:${esc(k)}">${esc(k)}</button>${sp}<span class="dim">${esc(c)}</span></div>`,
    )
    .join('')}</section>`
}

function swatch(k, c) {
  let color = resolveColor(c)
  if (!/^#[a-fA-F0-9]{6}$/.test(color)) color = '#FFFFFF'
  return `<label class="swatch" style="background:${color}"><input type="color" data-color="${esc(k)}" value="${color}" title="Выбрать цвет"></label>`
}
const section = (title, body = '', actions = '', cl = '') =>
    `<section class="block ${!body ? 'compact' : ''}"><h3 class="${cl}">${title}${sp}${actions}</h3>${body}</section>`,
  stack = (...content) => '<div class="stack">' + content.join('') + '</div>',
  two = (a, b) => '<div class="two">' + a + b + '</div>',
  control = (k, prefix, def, title = '', suffix = '', type = 'number') =>
    `<label class="control" title="${esc(title)}">${prefix?.startsWith('<') ? prefix : prefix ? '<span>' + prefix + '</span>' : ''}<input data-prop="${k}" type="${type}" value="${esc(typeof def === 'number' ? round(def) : def)}" ${type === 'number' ? 'step="any"' : ''}>${suffix ? '<span>' + suffix + '</span>' : ''}</label>`,
  check = (k, title, b) =>
    `<label class="check"><input type="checkbox" data-prop="${k}" ${b ? 'checked' : ''}>${title}</label>`,
  selectbox = (k, value, list) =>
    `<select data-prop="${k}">${list
      .map((v) => {
        const [key, label] = Array.isArray(v) ? v : [v, v]
        return `<option value="${esc(key)}" ${value == key ? 'selected' : ''}>${esc(label)}</option>`
      })
      .join('')}</select>`,
  toggle = (cmd, icon, title, yes) => btn(cmd, icon, title, yes ? 'active' : '', '', 16),
  add = (key, title = 'Добавить') => btn('add:' + key, 'plus', title, '', '', 17),
  removeBtn = (k) => btn('del:' + k, 'minus', 'Убрать', '', '', 16),
  sizePresets = () =>
    section(
      'Размер фрейма',
      presets
        .map(([label, w, h], i) =>
          btn(
            'preset:' + i,
            'frame',
            label,
            'menuitem',
            label + sp + `<span class="dim small">${w} × ${h}</span>`,
          ),
        )
        .join(''),
    )
function paintField(k, c, alpha = null) {
  const value = resolveColor(c)
  return `<div class="flex"><div class="control tint">${swatch(k, c)}<input data-hex="${k}" maxlength="9" value="${esc(value.replace('#', '').toUpperCase())}">${alpha == null ? '' : vl + '<input type="number" class="alpha" data-prop="fillOpacity" value="' + round(alpha * 100) + '"><span>%</span>'}</div>${k === 'fill' ? btn('paint', 'sliders-horizontal', 'Градиент и цвета') : ''}${['fill', 'stroke'].includes(k) ? removeBtn(k) : ''}</div>`
}
function mainComponents() {
  return walk(doc).filter((layer) => layer.type === 'component' && !layer.sourceLayer)
}
async function componentLibraryDialog() {
  const destination = doc.id
  const files = (await rpc('files')).files.filter((file) => file.id !== destination)
  if (doc.id !== destination || homeActive) return
  if (!files.length) return toast('Создайте второй проект для библиотеки компонентов')
  dialog(
    'Компоненты из другого проекта',
    `<div class="stack">
      <label class="dim" for="componentLibraryFile">Проект</label>
      <select id="componentLibraryFile">${files.map((file) => `<option value="${esc(file.id)}">${esc(file.name)}</option>`).join('')}</select>
      <label class="dim" for="componentLibraryMaster">Компонент</label>
      <select id="componentLibraryMaster"></select>
      <p>Forma копирует компоненты и их зависимости в текущий проект.</p>
      <p id="componentLibraryStatus" role="status"></p>
    </div><div class="actions">${btn('close', '', 'Отмена', '', 'Отмена')}<button id="componentLibraryInsert" type="button" class="primary" disabled>Вставить экземпляр</button></div>`,
  )
  const file = $('#componentLibraryFile'),
    master = $('#componentLibraryMaster'),
    status = $('#componentLibraryStatus'),
    insert = $('#componentLibraryInsert')
  let check = 0
  async function load() {
    const current = ++check
    insert.disabled = true
    master.disabled = true
    status.textContent = 'Загружаем компоненты…'
    master.replaceChildren()
    try {
      const assets = await rpc('library_components', { file: file.value })
      if (current !== check || !master.isConnected) return
      for (const asset of assets) {
        const name = asset.family ? `${asset.family} / ${asset.variant || asset.name}` : asset.name
        master.add(new Option(name, asset.id))
      }
      master.disabled = !assets.length
      insert.disabled = !assets.length
      status.textContent = assets.length ? '' : 'В этом проекте пока нет компонентов.'
    } catch (error) {
      if (current === check) status.textContent = error.message
    }
  }
  file.addEventListener('change', load)
  insert.addEventListener('click', async () => {
    const source = file.value,
      id = master.value,
      destPage = page.id
    file.disabled = master.disabled = insert.disabled = true
    try {
      const existing = mainComponents().find(
        (node) => node.libraryOrigin?.file === source && node.libraryOrigin.id === id,
      )
      if (existing) {
        closeModal()
        return runCommand('instance:' + existing.id)
      }
      const payload = await rpc('copy_library_component', { file: source, id })
      if (!insert.isConnected || doc.id !== destination || page.id !== destPage) return
      const choice = payload.masters.flatMap(walk).find((component) => component.id === payload.master)
      if (!choice) throw Error('Компонент не найден')
      const library = doc.children.find((page) => page.componentLibrary)
      const parent = library?.id || uid()
      const ops = imageOps(payload.images)
      if (!library) {
        ops.push({ op: 'page', id: parent, name: 'Библиотека компонентов' })
        ops.push(update(parent, { componentLibrary: true }))
      }
      let x = Math.max(0, ...(library?.children || []).map((node) => node.x + node.w + 40))
      for (const node of payload.masters) {
        ops.push({ op: 'add', parent, node: { ...node, x, y: 0 } })
        x += node.w + 40
      }
      const at = center(),
        inserted = uid()
      ops.push({
        op: 'add',
        parent: destPage,
        node: {
          id: inserted,
          type: 'instance',
          master: choice.id,
          linked: true,
          name: choice.name,
          x: round(at.x - choice.w / 2),
          y: round(at.y - choice.h / 2),
          w: choice.w,
          h: choice.h,
        },
      })
      if (await edit(ops, 'Вставить из библиотеки', [inserted])) closeModal()
    } catch (error) {
      status.textContent = error.message
    } finally {
      if (insert.isConnected) file.disabled = master.disabled = insert.disabled = false
    }
  })
  await load()
}
function canMakeVariants(layers = chosen()) {
  return (
    layers.length > 1 &&
    layers.every((layer) => layer.type === 'component' && !layer.sourceLayer && !index.get(layer.id)?.locked)
  )
}
function properties() {
  if (!page) return
  const root = $('#props'),
    n = one(),
    m = sel.length > 1
  $('#rightTop').innerHTML =
    `<div class="tabs">${btn('design', '', 'Дизайн', 'tab ' + (tab === 'design' ? 'active' : ''), 'Дизайн')}${btn('prototype', '', 'Прототип', 'tab ' + (tab === 'prototype' ? 'active' : ''), 'Прототип')}${btn('inspect', 'code-xml', 'Код', 'tab ' + (tab === 'inspect' ? 'active' : ''), '', 18)}</div>`
  if (tool === 'frame') {
    root.innerHTML = sizePresets()
    return
  }
  if (tab === 'inspect') {
    root.innerHTML = section(
      'Код слоя',
      stack(
        `<div class="bar seg">${['css', 'html', 'svg'].map((k, i) => btn('code:' + k, '', k, i ? '' : 'active', k.toUpperCase())).join('')}</div><pre id="code"></pre>`,
        btn('copycode', 'copy', 'Скопировать', 'soft', 'Скопировать'),
      ),
    )
    code(n ? 'css' : 'html')
    return
  }
  if (tab === 'prototype') {
    const links = frames.filter((f) => f.n.id !== n?.id).map((it) => [it.n.id, it.n.name])
    root.innerHTML =
      section(
        'При нажатии',
        n
          ? stack(
              '<span class="dim">Переход к фрейму</span>',
              selectbox('to', n.to ?? '', [['', 'Без перехода'], ...links]),
              selectbox('transition', n.transition || 'instant', [
                ['instant', 'Мгновенно'],
                ['fade', 'Растворение'],
                ['slide', 'Сдвиг'],
                ['smart', 'Smart Animate'],
              ]),
              control('transitionDuration', 'Время', n.transitionDuration ?? 300, 'Длительность, мс'),
              selectbox('transitionEasing', n.transitionEasing || 'ease-out', easingChoices),
              n.transition === 'slide'
                ? selectbox('transitionDirection', n.transitionDirection || 'right', [
                    ['right', 'Справа'],
                    ['left', 'Слева'],
                    ['up', 'Сверху'],
                    ['down', 'Снизу'],
                  ])
                : '',
            )
          : '<p class="desc">Выберите слой, чтобы связать его с другим фреймом.</p>',
      ) +
      section(
        'Просмотр',
        stack(
          btn('preview', 'play', 'Запустить', 'primary', 'Запустить'),
          btn('anim:toggle', 'clock', 'Таймлайн анимации', 'soft', 'Таймлайн'),
          n?.type === 'frame' ? check('animationLoop', 'Повторять анимацию фрейма', n.animationLoop) : '',
          ...items
            .filter((i) => i.n.to && obj(i.n.to))
            .map(({ n }) =>
              btn(
                'focus:' + n.id,
                'arrow-right',
                n.name,
                'menuitem',
                `<span class="ell">${esc(n.name)} → ${esc(obj(n.to).name)}</span>`,
              ),
            ),
        ),
      )
    return
  }
  const exp = section('Экспорт', '', btn('export', 'plus', 'Настроить экспорт'))
  if (!n) {
    root.innerHTML =
      section(
        'Холст',
        stack(
          `<div class="flex">${swatch('canvas', page.canvas || getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() || '#EFF1F5')}<span>${esc(page.canvas || 'По теме оформления')}</span></div>`,
          check('dots', 'Точечная сетка', dots),
          check('snap', 'Умные направляющие', snap),
        ),
      ) +
      palette() +
      section('Фреймы', btn('tool:frame', 'plus', 'Добавить фрейм', 'soft', 'Добавить фрейм')) +
      section(
        'Комментарии',
        stack(
          ...(page.comments || []).map((c, i) =>
            btn(
              'note:' + i,
              c.done ? 'check' : 'message-square',
              'Открыть',
              'menuitem',
              `<span class="ell">${esc(c.text)}</span>`,
            ),
          ),
          btn('tool:comment', 'plus', 'Комментарий', 'soft', 'Комментарий'),
        ),
      ) +
      exp
    return
  }
  let html = section(
    m ? sel.length + ' слоя' : types[n.type] || n.type,
    '',
    btn('togglelock', n.locked ? 'lock' : 'lock-open', 'Блокировка', '', '', 16) +
      btn('togglevisible', n.hidden ? 'eye-off' : 'eye', 'Видимость', '', '', 17) +
      btn('more', 'ellipsis', 'Действия'),
    'sectiontitle',
  )
  if (canMakeVariants()) {
    html += section(
      'Варианты',
      btn('variants', 'component', 'Создать набор вариантов', 'soft', 'Создать набор вариантов'),
    )
  } else if (!m && n.type === 'component' && n.variantSet) {
    html += section(
      'Вариант компонента',
      stack(
        `<span class="dim ell">${esc(n.variantFamily)}</span>`,
        control('variantName', '', n.variantName || n.name, 'Имя варианта', '', 'text'),
      ),
    )
  } else if (!m && n.type === 'instance') {
    const masters = mainComponents()
    const master = masters.find((layer) => layer.id === n.master)
    if (master?.variantSet) {
      const variants = masters.filter((layer) => layer.variantSet === master.variantSet)
      html += section(
        'Вариант компонента',
        stack(
          `<span class="dim ell">${esc(master.variantFamily)}</span>`,
          selectbox(
            'master',
            n.master,
            variants.map((layer) => [layer.id, layer.variantName || layer.name]),
          ),
        ),
      )
    }
  }
  const field = (k, p, def = 0, title = '', suffix = '') => control(k, p, n[k] ?? def, title, suffix)
  const aligns = [
    ['left', 'start-vertical', 'По левому краю'],
    ['cx', 'center-vertical', 'По центру'],
    ['right', 'end-vertical', 'По правому краю'],
    ['top', 'start-horizontal', 'По верхнему краю'],
    ['cy', 'center-horizontal', 'По середине'],
    ['bottom', 'end-horizontal', 'По нижнему краю'],
  ]
  const alignment =
    '<div class="bar">' +
    aligns
      .map(([k, a, title], i) => (i === 3 ? vl : '') + btn('align:' + k, 'align-' + a, title, '', '', 16))
      .join('') +
    '</div>'
  html += section(
    'Положение',
    stack(
      alignment,
      two(field('x', 'X'), field('y', 'Y')),
      m
        ? two(
            btn(
              'align:dx',
              'align-horizontal-distribute-center',
              'Равные интервалы по горизонтали',
              'soft',
              'По X',
            ),
            btn(
              'align:dy',
              'align-vertical-distribute-center',
              'Равные интервалы по вертикали',
              'soft',
              'По Y',
            ),
          )
        : '',
    ),
    btn('morealign', 'ellipsis', 'Порядок слоёв', '', '', 17),
  )
  const size = `<div class="spread">${field('w', 'W', 0, 'Ширина')}${field('h', 'H', 0, 'Высота')}${toggle('ratio', 'link', 'Сохранять пропорции', ratio)}</div>`
  const cont = !!n.children
  const pa = parent(n.id)
  let sizeFields = [size]
  if (n.type === 'frame' || n.type === 'component' || n.linked)
    sizeFields.push(check('clip', 'Обрезать содержимое', n.clip))
  if (pa && pa !== page) {
    const anchors = [
      ['start', 'Начало'],
      ['center', 'Центр'],
      ['end', 'Конец'],
      ['stretch', 'Растянуть'],
      ['scale', 'Масштаб'],
    ]
    if (auto(pa)) sizeFields.push(check('absolute', 'Абсолютное положение', n.absolute))
    sizeFields.push(
      auto(pa) && !n.absolute
        ? two(check('fillW', 'Заполнить W', n.fillW), check('fillH', 'Заполнить H', n.fillH))
        : two(
            selectbox('pinX', n.pinX || 'start', [['start', 'Слева'], ...anchors.slice(1)]),
            selectbox('pinY', n.pinY || 'start', [['start', 'Сверху'], ...anchors.slice(1)]),
          ),
    )
  }
  if (pa && auto(pa) && !n.absolute && pa.layout === 'grid') {
    sizeFields.push(two(field('colSpan', '↔', 1, 'Число колонок'), field('rowSpan', '↕', 1, 'Число строк')))
    sizeFields.push(two(field('gridColumn', 'X', 0, 'Колонка от 0'), field('gridRow', 'Y', 0, 'Строка от 0')))
  }
  if (pa && auto(pa) && !n.absolute && pa.layout !== 'grid') {
    sizeFields.push(
      selectbox('alignSelf', n.alignSelf || '', [
        ['', 'Как у родителя'],
        ['start', 'Начало'],
        ['center', 'Центр'],
        ['end', 'Конец'],
        ['stretch', 'Растянуть'],
      ]),
    )
  }
  if (auto(n) || auto(pa) || n.minW != null || n.minH != null || n.maxW != null || n.maxH != null) {
    sizeFields.push(
      '<details class="bounds"><summary>Ограничения размеров</summary>' +
        stack(
          two(field('minW', 'Min W', '', 'Мин. ширина'), field('maxW', 'Max W', '', 'Макс. ширина')),
          two(field('minH', 'Min H', '', 'Мин. высота'), field('maxH', 'Max H', '', 'Макс. высота')),
        ) +
        '</details>',
    )
  }
  html += section(
    'Размеры',
    stack(...sizeFields),
    n.type === 'frame' ? btn('presets', 'smartphone', 'Размеры устройств', '', '', 16) : '',
  )
  html += section(
    'Оформление',
    stack(
      two(
        control('opacity', ico('blend', 15), (n.opacity ?? 1) * 100, 'Непрозрачность', '%'),
        field('radius', ico('square-round-corner', 15), 0, 'Скругление'),
      ),
      two(
        field('rotation', ico('rotate-ccw', 15), 0, 'Угол', '°'),
        n.type === 'polygon' || n.type === 'star'
          ? field('points', ico('triangle', 15), n.type === 'star' ? 5 : 3)
          : btn('rotate', 'rotate-cw', 'Повернуть', 'soft', '90°', 14),
      ),
    ),
  )
  if (n.type === 'text') {
    const fonts = [
      'Arial',
      'Helvetica Neue',
      'Georgia',
      'Times New Roman',
      'Verdana',
      'Courier New',
      'Trebuchet MS',
      'Inter',
    ]
    if (!m) {
      const styles = Object.entries(doc.textStyles || {})
      html += section(
        'Стиль текста',
        stack(
          ...(styles.length
            ? [
                selectbox('textStyle', doc.textStyles[n.textStyle] ? n.textStyle : '', [
                  ['', 'Без стиля'],
                  ...styles.map(([id, style]) => [id, style.name]),
                ]),
              ]
            : []),
          btn('textStyles', 'type', 'Управление стилями текста', 'soft', 'Стили текста'),
        ),
      )
    }
    html += section(
      'Текст',
      stack(
        `<textarea data-prop="text">${esc(n.text)}</textarea>`,
        selectbox('font', n.font || 'Arial', [...new Set([...fonts, n.font].filter(Boolean))]),
        two(
          selectbox('weight', n.weight || 400, [
            [300, 'Light'],
            [400, 'Regular'],
            [500, 'Medium'],
            [600, 'SemiBold'],
            [700, 'Bold'],
            [900, 'Black'],
          ]),
          field('fontSize', '', 16, 'Кегль'),
        ),
        two(
          field('lineHeight', ico('move-vertical', 14), (n.fontSize || 16) * 1.22, 'Интерлиньяж'),
          field('spacing', ico('move-horizontal', 14), 0, 'Трекинг'),
        ),
        `<div class="bar">${['start', 'center', 'end'].map((x, i) => toggle('textAlign:' + ['left', 'center', 'right'][i], 'text-align-' + x, 'Выравнивание', (n.textAlign || 'left') === ['left', 'center', 'right'][i])).join('')}${vl}${toggle('italic', 'italic', 'Курсив', n.italic)}${toggle('underline', 'underline', 'Подчёркнутый', n.underline)}</div>`,
        check('wrap', 'Переносить по словам', n.wrap),
        n.figText && n.figText.base === n.text
          ? '<span class="dim small">Сохранённые контуры символов. После изменения текста используется установленный шрифт.</span>'
          : '',
        n.runs?.length
          ? '<details class="bounds"><summary>Стили фрагментов</summary>' +
              stack(
                ...n.runs.map(
                  (r, i) =>
                    '<div class="flex">' +
                    swatch('runFill:' + i, r.fill || n.fill) +
                    '<span class="ell">' +
                    esc(n.text.slice(r.start, r.end)) +
                    '</span></div>',
                ),
              ) +
              '</details>'
          : '',
      ),
    )
  }
  if (n.type === 'image')
    html += section(
      'Изображение',
      stack(
        selectbox('fit', n.fit || 'cover', [
          ['cover', 'Заполнить'],
          ['contain', 'Вписать'],
          ['stretch', 'Растянуть'],
        ]),
        btn('replace', 'image', 'Заменить', 'soft', 'Заменить'),
      ),
    )
  if (n.type === 'path')
    html += section(
      'Контур',
      stack(
        btn('editpath', 'pen-tool', 'Редактировать узлы', 'soft', 'Изменить точки'),
        `<textarea data-prop="d">${esc(n.d)}</textarea>`,
      ),
    )
  if (n.type === 'instance')
    html += section(
      'Компонент',
      stack(
        selectbox(
          'master',
          n.master,
          walk(doc)
            .filter((o) => o.type === 'component')
            .map((o) => [o.id, o.name]),
        ),
        btn('gotoMaster', 'component', 'Открыть основной компонент', 'soft', 'К компоненту'),
        n.linked
          ? btn(
              'resetInstance',
              'undo-2',
              'Восстановить свойства и вложенные слои из компонента',
              'soft',
              'Сбросить изменения',
            )
          : '',
        btn('detach', 'diamond', 'Отсоединить', 'soft', 'Отсоединить'),
      ),
    )
  if (cont || m) {
    const opts = [
      ['start', 'Начало'],
      ['center', 'Центр'],
      ['end', 'Конец'],
    ]
    html += section(
      'Авторазметка',
      auto(n)
        ? stack(
            selectbox('layout', n.layout, [
              ['row', 'По горизонтали'],
              ['column', 'По вертикали'],
              ['grid', 'Сетка'],
            ]),
            n.layout === 'grid'
              ? stack(
                  two(field('gridColumns', 'Кол.', 1, 'Колонки'), field('gridRows', 'Стр.', 1, 'Строки')),
                  two(
                    field('gridColumnGap', '↔', 0, 'Интервал колонок'),
                    field('gridRowGap', '↕', 0, 'Интервал строк'),
                  ),
                )
              : stack(
                  two(
                    field('gap', ico('between-horizontal-start', 15), 0, 'Интервал'),
                    selectbox('justify', n.justify || 'start', [...opts, ['between', 'Между']]),
                  ),
                  selectbox('align', n.align || 'start', [
                    ...opts,
                    ['stretch', 'Растянуть'],
                    ['baseline', 'Базовая линия'],
                  ]),
                  two(check('hugW', 'Авто W', n.hugW), check('hugH', 'Авто H', n.hugH)),
                  check('layoutWrap', 'Перенос элементов', n.layoutWrap),
                  n.layoutWrap
                    ? two(
                        field('lineGap', '↕', n.gap || 0, 'Между рядами'),
                        selectbox('alignContent', n.alignContent || 'start', [...opts, ['between', 'Между']]),
                      )
                    : '',
                ),
            '<span class="dim small">Внутренние отступы</span>',
            two(
              field('padLeft', '←', n.padX ?? n.padding ?? 0, 'Слева'),
              field('padRight', '→', n.padX ?? n.padding ?? 0, 'Справа'),
            ),
            two(
              field('padTop', '↑', n.padY ?? n.padding ?? 0, 'Сверху'),
              field('padBottom', '↓', n.padY ?? n.padding ?? 0, 'Снизу'),
            ),
            check('reverseZ', 'Первый слой сверху', n.reverseZ),
            n.figLayout
              ? btn(
                  'reflow',
                  'refresh-cw',
                  'Пересчитать позиции по параметрам Auto Layout',
                  'soft',
                  'Пересчитать раскладку',
                )
              : '',
          )
        : '',
      auto(n) ? removeBtn('layout') : add('layout'),
    )
  }
  if (n.linked || !['instance', 'image'].includes(n.type)) {
    const filled = (n.fill && n.fill !== 'none') || n.gradient
    const fills = filled ? [paintField('fill', n.fill, n.fillOpacity ?? 1)] : []
    if (n.gradient)
      fills.push(
        paintField('gradient.end', n.gradient.end || n.gradient.stops?.at(-1)?.color),
        two(
          control('gradient.angle', ico('rotate-cw', 14), n.gradient.angle ?? 180, 'Угол', '°'),
          btn('del:gradient', '', 'Убрать градиент', 'soft', 'Сплошной'),
        ),
      )
    if (n.fill?.startsWith('$')) fills.push(`<span class="dim">${esc(n.fill.slice(1))} · Цвет файла</span>`)
    html += section(
      'Заливка',
      filled ? stack(...fills) : '',
      filled ? btn('colors', 'layout-grid', 'Цвета файла', '', '', 15) : add('fill'),
    )
    let line = n.stroke && n.stroke !== 'none'
    html += section(
      'Обводка',
      line
        ? stack(
            paintField('stroke', n.stroke),
            two(
              field('strokeWidth', 'px', 1, 'Толщина'),
              field('dash', ico('line-squiggle', 14), 0, 'Пунктир'),
            ),
          )
        : '',
      line ? '' : add('stroke'),
    )
  }
  if (n.linked) {
    const labels = walk(n).filter((c) => c.type === 'text')
    if (labels.length)
      html += section(
        'Текст экземпляра',
        stack(...labels.map((c) => control('linkedText:' + c.id, '', c.text, c.name, '', 'text'))),
      )
  } else if (n.type === 'instance') {
    const master = walk(doc).find((m) => m.id === n.master && m.type === 'component')
    if (master) {
      const fields = walk(master)
        .filter((c) => c.type === 'text')
        .map((c) => control('override:' + c.id, '', n.overrides?.[c.id]?.text ?? c.text, c.name, '', 'text'))
      if (fields.length) html += section('Текст экземпляра', stack(...fields), removeBtn('overrides'))
    }
  }
  if (
    cont &&
    n.children.length &&
    ['rect', 'ellipse', 'star', 'polygon', 'path'].includes(n.children[0].type)
  )
    html += section('Маска', check('mask', 'Обрезать по первой фигуре', n.mask))
  const sh = n.shadow
  html += section(
    'Эффекты',
    sh || n.blur || n.backgroundBlur != null
      ? stack(
          sh
            ? `<div class="bar"><b>Тень</b>${removeBtn('shadow')}</div>` +
                paintField('shadow.color', sh.color) +
                two(control('shadow.x', 'X', sh.x), control('shadow.y', 'Y', sh.y)) +
                two(
                  control('shadow.blur', 'Разм.', sh.blur),
                  control('shadow.opacity', '%', (sh.opacity ?? 0.2) * 100),
                )
            : '',
          n.backgroundBlur != null
            ? `<div class="flex">${field('backgroundBlur', 'Размытие фона', 0)}${removeBtn('backgroundBlur')}</div>`
            : '',
          n.blur ? `<div class="flex">${field('blur', 'Размытие', 0)}${removeBtn('blur')}</div>` : '',
        )
      : '',
    add('effect'),
  )
  if (n.type === 'frame')
    html += section(
      'Сетка',
      n.grid ? field('grid', 'Шаг', 8, 'Размер', 'px') : '',
      n.grid ? removeBtn('grid') : add('grid'),
    )
  root.innerHTML = html + exp
}
async function code(k) {
  const txt = await rpc('code', { file: doc.id, id: one()?.id || page.id, format: k })
  if (!$('#code')) return
  $('#code').textContent = txt
  $$('#props .seg button').forEach((b) => b.classList.toggle('active', b.dataset.c === 'code:' + k))
}
function changeProp(key, value) {
  const n = one()
  if (key.startsWith('runFill:')) {
    const runs = clone(n.runs)
    runs[+key.slice(8)].fill = value
    return patch({ runs }, 'Цвет фрагмента')
  }
  if (key === 'textStyle') {
    const ids = chosen()
      .filter((layer) => layer.type === 'text' && !index.get(layer.id)?.locked)
      .map((layer) => layer.id)
    if (ids.length)
      return edit([{ op: 'text_style', mode: 'apply', id: value, ids }], 'Применить стиль текста')
    return
  }
  if (key.startsWith('linkedText:')) return edit([update(key.slice(11), { text: value })], 'Текст экземпляра')
  if (key.startsWith('override:')) {
    const id = key.slice(9)
    return patch(
      { overrides: { ...n.overrides, [id]: { ...n.overrides?.[id], text: value } } },
      'Текст экземпляра',
    )
  }
  if (key === 'snap') {
    snap = value
    return
  }
  if (key === 'dots') {
    dots = value
    transform()
    return
  }
  if (key === 'canvas') return edit([update(page.id, { canvas: value })], 'Цвет холста')
  if (key.startsWith('token:')) return edit([{ op: 'color', name: key.slice(6), value }], 'Переменная цвета')
  if (['opacity', 'fillOpacity', 'shadow.opacity'].includes(key)) value = clamp(value / 100, 0, 1)
  if (['w', 'h', 'fontSize', 'lineHeight', 'strokeWidth', 'grid', 'points'].includes(key))
    value = Math.max(0.1, value)
  if (key === 'backgroundBlur') value = clamp(value, 0, 300)
  if (key === 'weight') value = Number(value)
  let props = { [key]: value }
  if (key === 'hugW' && value) props.fillW = false
  if (key === 'hugH' && value) props.fillH = false
  if (key === 'fillW' && value) props.hugW = false
  if (key === 'fillH' && value) props.hugH = false
  if (key === 'w') {
    if (n.hugW) props.hugW = false
    if (n.fillW) props.fillW = false
  }
  if (key === 'h') {
    if (n.hugH) props.hugH = false
    if (n.fillH) props.fillH = false
  }
  if (key.includes('.')) {
    let [a, b] = key.split('.')
    props = { [a]: { ...n[a], [b]: value } }
    if (key === 'gradient.angle') {
      delete props.gradient.ends
      delete props.gradient.radial
    }
    if (key === 'gradient.end') delete props.gradient.stops
  }
  if (key === 'text' && (n.name === n.text || n.name === 'Текст'))
    props.name = value.split('\n')[0].slice(0, 60) || 'Текст'
  if (ratio && ['w', 'h'].includes(key)) {
    const k = key === 'w' ? 'h' : 'w'
    props[k] = round((n[k] * value) / n[key])
  }
  if (key === 'fill' && n.gradient?.stops) {
    const g = clone(n.gradient)
    g.stops[0].color = value
    props.gradient = g
  }
  return patch(props)
}
document.addEventListener('change', (e) => {
  let t = e.target,
    k = t.dataset.prop
  if (t.dataset.color) changeProp(t.dataset.color, t.value.toUpperCase())
  if (t.dataset.hex) {
    const v = t.value.replace('#', '')
    if (/^[0-9a-f]{6}$/i.test(v)) changeProp(t.dataset.hex, '#' + v.toUpperCase())
    else properties()
  }
  if (k && /^(minW|minH|maxW|maxH)$/.test(k) && !t.value.trim()) return changeProp(k, null)
  if (k) changeProp(k, t.type === 'checkbox' ? t.checked : t.type === 'number' ? +t.value : t.value)
})
document.addEventListener('input', (e) => {
  if (e.target.id === 'find') {
    search = e.target.value
    layers()
  }
})

function boundary(pt, ignore = []) {
  return (
    frames.findLast(
      (it) =>
        !it.locked &&
        !it.hidden &&
        !ignore.some((id) => id === it.n.id || descendant(it.n.id, id)) &&
        pt.x >= it.x &&
        pt.y >= it.y &&
        pt.x <= it.x + it.n.w &&
        pt.y <= it.y + it.n.h,
    )?.n || page
  )
}
function hit(target, deep = false) {
  if (!target) return ''
  const label = target.closest('[data-label]')
  if (label) return label.dataset.label
  let id = target.closest('[data-node]')?.dataset.node
  if (!id || !obj(id) || index.get(id)?.locked) return ''
  if (deep) return id
  if (sel.includes(id)) return id
  let current = id
  while (parent(current) && parent(current) !== page) {
    const p = parent(current)
    if (sel.includes(p.id) && p.type !== 'frame') return p.id
    if (p.type === 'group' || p.type === 'component' || p.type === 'instance') id = p.id
    current = p.id
  }
  return id
}
function addNode(n, p = page, label = 'Новый слой') {
  n.id ||= uid()
  n.name ||= types[n.type]
  setTool('select')
  return edit([{ op: 'add', parent: p.id, node: n }], label, [n.id])
}
async function addText(pt) {
  const p = boundary(pt),
    size = 22,
    loc = local(pt, p),
    id = uid()
  await addNode(
    {
      ...loc,
      id,
      type: 'text',
      name: 'Текст',
      w: 150,
      h: 28,
      text: 'Текст',
      fontSize: size,
      fill: '#202434',
    },
    p,
    'Текст',
  )
  startText(id, true)
}
function startText(id, creating = false) {
  const n = obj(id)
  if (!n || n.type !== 'text' || index.get(id).locked) return
  select([id])
  const b = box(id)
  const t = document.createElement('textarea')
  t.id = 'editorText'
  const size = (n.fontSize || 16) * z
  t.style.cssText =
    px(ox + b.x * z - 1, oy + b.y * z - 1, Math.max(b.w * z + 8, 80), Math.max(b.h * z + 7, size * 1.6)) +
    `font:${n.weight || 400} ${size}px/${(n.lineHeight || n.fontSize * 1.22 || 19.52) * z}px "${String(n.font || 'Arial').replace(/[^\w -]/g, '')}";letter-spacing:${(n.spacing || 0) * z}px;text-align:${n.textAlign || 'left'}`
  t.value = n.text || ''
  t.wrap = n.wrap ? 'soft' : 'off'
  stage.append(t)
  t.focus()
  t.select()
  let cancel = false
  t.onkeydown = (e) => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      cancel = true
      t.blur()
    } else if (e.key === 'Enter' && (cmdKey(e) || !e.shiftKey)) {
      e.preventDefault()
      t.blur()
    }
  }
  t.oninput = () => {
    if (!n.wrap) t.style.width = Math.max(80, t.scrollWidth + 5) + 'px'
    t.style.height = Math.max(t.scrollHeight + 3, 22) + 'px'
  }
  t.onblur = () => {
    const text = t.value,
      props = { text }
    if (creating || (!n.wrap && t.scrollWidth > n.w * z + 10)) props.w = Math.ceil(t.scrollWidth / z) + 3
    if (creating || text.includes('\n')) props.h = Math.ceil(t.scrollHeight / z)
    if (n.name === n.text || creating) props.name = text.split('\n')[0].slice(0, 60) || 'Текст'
    t.remove()
    if (cancel && creating) edit([{ op: 'remove', id }], 'Отмена текста', [])
    else if (!cancel && text !== n.text) edit([update(id, props)], 'Изменить текст')
  }
}
const svgPath = (pts, close = false) =>
  pts
    .map((p, i) => {
      if (!i) return `M${round(p.x)} ${round(p.y)}`
      const prev = pts[i - 1]
      return (
        (p.dx || p.dy || prev.dx || prev.dy
          ? `C${round(prev.x + (prev.dx || 0))} ${round(prev.y + (prev.dy || 0))} ${round(p.x - (p.dx || 0))} ${round(p.y - (p.dy || 0))} `
          : 'L') +
        round(p.x) +
        ' ' +
        round(p.y)
      )
    })
    .join(' ') + (close ? 'Z' : '')
function pathOverlay(pts) {
  let str = `<svg style="position:absolute;inset:0;width:100%;height:100%;overflow:visible"><g transform="translate(${ox} ${oy}) scale(${z})"><path d="${svgPath(pts)}" fill="none" stroke="#3471ff" stroke-width="${1.7 / z}"/>`
  for (const p of pts)
    if (p.dx || p.dy)
      str += `<path d="M${p.x - p.dx} ${p.y - p.dy}L${p.x + p.dx} ${p.y + p.dy}" stroke="#3471ff" stroke-width="${1 / z}"/>`
  return (
    str +
    '</g></svg>' +
    (tool === 'pencil'
      ? ''
      : pts
          .map(
            (p) =>
              `<i class="handle knob" style="pointer-events:none;left:${ox + z * p.x}px;top:${oy + z * p.y}px"></i>`,
          )
          .join(''))
  )
}
function finishPath(pts = pen, closed = false) {
  if (pts.length < 2) {
    pen = []
    setTool('select')
    return
  }
  const b = union(pts.map(({ x, y }) => ({ x, y, w: 0, h: 0 }))),
    p = boundary(pts[0])
  const d = svgPath(
    pts.map((pt) => ({ ...pt, x: pt.x - b.x, y: pt.y - b.y })),
    closed,
  )
  return addNode(
    {
      type: 'path',
      ...local(b, p),
      w: Math.max(1, b.w),
      h: Math.max(1, b.h),
      fill: closed ? '#CBD7FF' : 'none',
      stroke: '#273146',
      strokeWidth: 2,
      d,
    },
    p,
    'Контур',
  )
}
let vector = []
async function editPath() {
  const n = one()
  if (!n) return
  vector = await rpc('points', { file: doc.id, id: n.id })
  if (vector.length > 1500) {
    toast('Для сложного контура используйте поле SVG')
    return
  }
  editingPath = n.id
  overlay()
  toast('Перетаскивайте узлы и направляющие. Enter — готово')
}
function nodesOverlay(n) {
  const b = box(n.id),
    x = b.x * z + ox,
    y = b.y * z + oy,
    sw = (n.w / n.basew) * z,
    sh = (n.h / n.baseh) * z
  const result = []
  vector.forEach(([cmd, ...values], i) => {
    for (let j = 0; j < values.length; j += 2) {
      let cx = x + values[j] * sw,
        cy = y + values[j + 1] * sh
      if (j + 2 < values.length) {
        const prev = vector[i - 1],
          dest = cmd === 'C' && j === 0 && prev?.length > 2 ? prev : values
        let dx = x + dest.at(-2) * sw - cx,
          dy = y + dest.at(-1) * sh - cy
        result.push(
          `<div style="position:absolute;height:1px;background:#357aff;transform-origin:0 0;left:${cx}px;top:${cy}px;width:${Math.hypot(dx, dy)}px;transform:rotate(${Math.atan2(dy, dx)}rad)"></div>`,
        )
      }
      result.push(
        `<i class="handle ${j + 2 < values.length ? 'knob' : ''}" data-point="${i},${j + 1}" style="left:${cx}px;top:${cy}px;cursor:move"></i>`,
      )
    }
  })
  return result.join('')
}
const vectorD = () => vector.map(([cmd, ...points]) => cmd + points.join(' ')).join(' ')
function viewNode(id) {
  return world.querySelector('[data-node="' + id + '"]')
}
const pointer = (e) => worldPoint(e.clientX, e.clientY)
stage.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button,#dock,#zoom,#editorText') || e.button === 2 || !page) return
  if ($('#editorText')) $('#editorText').blur()
  e.preventDefault()
  hidePopup()
  const pt = pointer(e)
  let d = { pt, clientX: e.clientX, clientY: e.clientY, b: selectedBox(), moved: false }
  stage.setPointerCapture(e.pointerId)
  hover = ''
  if (space || tool === 'hand' || e.button === 1) {
    drag = { ...d, mode: 'pan', ox, oy }
    stage.style.cursor = 'grabbing'
    return
  }
  const handle = e.target.dataset.handle
  const hitLayer = tool === 'select' && !handle ? hit(e.target, cmdKey(e)) : ''
  const keying =
    animationOpen &&
    (animationTime > 0 ||
      animationPlaying ||
      (handle ? chosen().some((layer) => timelineKey(layer)) : timelineKey(obj(hitLayer))))
  if (keying) {
    if (animationPlaying || tool !== 'select') return
    if (!handle) {
      if (!hitLayer) return select([])
      if (e.shiftKey && sel.includes(hitLayer)) return select(sel.filter((id) => id !== hitLayer))
      if (!sel.includes(hitLayer)) select(e.shiftKey ? [...sel, hitLayer] : [hitLayer])
    }
    if (!currentAnimationPose() || !sel.length || sel.some((id) => index.get(id)?.locked)) return
    drag = {
      ...d,
      b: selectedBox(),
      keying: true,
      time: animationTime,
      mode: handle === 'rotate' ? 'rotate' : handle ? 'resize' : 'move',
      handle,
      start: sel.map((id) => ({ ...poseBox(id), id })),
    }
    return
  }
  if (e.target.dataset.point) {
    drag = { ...d, mode: 'point', point: e.target.dataset.point.split(',').map(Number) }
    return
  }
  if (editingPath) {
    editingPath = ''
    overlay()
  }
  if (handle) {
    drag = {
      ...d,
      mode: handle === 'rotate' ? 'rotate' : 'resize',
      handle,
      start: chosen().map((n) => ({ ...box(n.id), id: n.id })),
    }
    return
  }
  if (tool === 'comment') return note(-1, pt)
  if (tool === 'text') return addText(pt)
  if (tool === 'pen') {
    if (pen.length > 2 && Math.hypot(pt.x - pen[0].x, pt.y - pen[0].y) < 9 / z) return finishPath(pen, true)
    pen.push(pt)
    drag = { ...d, mode: 'pen' }
    overlay()
    return
  }
  if (tool === 'pencil') {
    pen = [pt]
    drag = { ...d, mode: 'pencil' }
    return
  }
  if (tool !== 'select') {
    drag = { ...d, mode: 'draw', p: tool === 'frame' ? page : boundary(pt), kind: tool }
    return
  }
  const id = hitLayer
  if (id) {
    if (e.shiftKey && sel.includes(id)) {
      select(sel.filter((i) => i !== id))
      return
    }
    if (!sel.includes(id)) select(e.shiftKey ? [...sel, id] : [id])
    if (sel.some((i) => index.get(i)?.locked)) return
    const b = selectedBox()
    drag = {
      ...d,
      mode: 'move',
      b,
      duplicate: e.altKey,
      start: chosen().map((n) => ({ ...box(n.id), id: n.id })),
      candidates: items
        .filter(
          (i) =>
            !i.hidden &&
            !sel.includes(i.n.id) &&
            !sel.some((id) => descendant(i.n.id, id)) &&
            (i.p === parent(sel[0]) || i.n === parent(sel[0])),
        )
        .map((i) => box(i.n.id)),
    }
  } else {
    drag = { ...d, mode: 'marquee', initial: e.shiftKey ? sel : [] }
    if (!e.shiftKey) select([])
  }
})
function snapDelta(d, dx, dy) {
  let guides = '',
    delta = { x: dx, y: dy }
  for (const [axis, len] of [
    ['x', 'w'],
    ['y', 'h'],
  ]) {
    let best = 5 / z,
      value = null,
      diff = 0
    for (const a of d.candidates)
      for (const k of [0, 0.5, 1])
        for (const j of [0, 0.5, 1]) {
          let v = a[axis] + a[len] * k,
            f = v - (d.b[axis] + delta[axis] + d.b[len] * j)
          if (Math.abs(f) < best) {
            best = Math.abs(f)
            value = v
            diff = f
          }
        }
    if (value !== null) {
      delta[axis] += diff
      guides += `<div class="guide" style="${axis === 'x' ? px(ox + value * z, 0, 1, stage.clientHeight) : px(0, oy + value * z, stage.clientWidth, 1)}"></div>`
    }
  }
  return [round(delta.x), round(delta.y), guides]
}
function reframe(d, pt, shift) {
  const b = d.b,
    h = d.handle
  let l = b.x,
    t = b.y,
    r = l + b.w,
    bt = t + b.h
  if (h.includes('n')) t = Math.min(bt - 1, pt.y)
  if (h.includes('s')) bt = Math.max(t + 1, pt.y)
  if (h.includes('e')) r = Math.max(l + 1, pt.x)
  if (h.includes('w')) l = Math.min(r - 1, pt.x)
  if (shift || ratio) {
    const k = b.w / b.h
    if (h === 'n' || h === 's') r = l + (bt - t) * k
    else if (h.includes('n')) t = bt - (r - l) / k
    else bt = t + (r - l) / k
  }
  return { x: round(l), y: round(t), w: round(r - l), h: round(bt - t) }
}
function drawBounds(d, pt, constrain) {
  let dx = pt.x - d.pt.x,
    dy = pt.y - d.pt.y
  if (constrain) {
    const size = Math.max(Math.abs(dx), Math.abs(dy))
    dx = size * Math.sign(dx || 1)
    dy = size * Math.sign(dy || 1)
  }
  return {
    x: Math.min(d.pt.x, d.pt.x + dx),
    y: Math.min(d.pt.y, d.pt.y + dy),
    w: Math.abs(dx),
    h: Math.abs(dy),
  }
}
stage.addEventListener('pointermove', (e) => {
  if (!page) return
  const d = drag,
    pt = pointer(e)
  lastPoint = pt
  if (!d) {
    if (pen.length) return overlay(pathOverlay([pen.at(-1), pt]))
    const id = tool === 'select' ? hit(e.target, cmdKey(e)) : ''
    if (hover !== id) {
      hover = id
      overlay()
    }
    return
  }
  let dx = pt.x - d.pt.x,
    dy = pt.y - d.pt.y
  if (!d.moved && Math.hypot(e.clientX - d.clientX, e.clientY - d.clientY) < 2) return
  d.moved = true
  if (d.mode === 'pan') {
    autoFit = false
    ox = d.ox + (e.clientX - d.clientX)
    oy = d.oy + (e.clientY - d.clientY)
    transform()
    return
  }
  if (d.mode === 'point') {
    let [i, j] = d.point,
      n = one(),
      b = box(n.id)
    vector[i][j] = round(((pt.x - b.x) * n.basew) / n.w)
    vector[i][j + 1] = round(((pt.y - b.y) * n.baseh) / n.h)
    viewNode(n.id).querySelector('path').setAttribute('d', vectorD())
    overlay()
    return
  }
  if (d.mode === 'pen') {
    Object.assign(pen.at(-1), { dx, dy })
    overlay()
    return
  }
  if (d.mode === 'pencil') {
    if (Math.hypot(pt.x - pen.at(-1).x, pt.y - pen.at(-1).y) > 2 / z) pen.push(pt)
    overlay()
    return
  }
  if (d.mode === 'draw' || d.mode === 'marquee') {
    if (e.shiftKey && ['arrow', 'line'].includes(d.kind)) {
      const a = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI) / 4,
        len = Math.hypot(dx, dy)
      pt.x = d.pt.x + len * Math.cos(a)
      pt.y = d.pt.y + len * Math.sin(a)
    }
    const b = (d.box = drawBounds(
      d,
      pt,
      e.shiftKey && d.mode === 'draw' && !['line', 'arrow'].includes(d.kind),
    ))
    let extra = `<div class="marquee" style="${px(ox + b.x * z, oy + b.y * z, b.w * z, b.h * z)}${d.kind === 'ellipse' ? 'border-radius:50%' : ''}"></div>`
    if (['arrow', 'line'].includes(d.kind)) extra = pathOverlay([d.pt, pt])
    overlay(extra)
    return
  }
  if (d.mode === 'rotate') {
    const a = (Math.atan2(pt.y - d.b.y - d.b.h / 2, pt.x - d.b.x - d.b.w / 2) * 180) / Math.PI + 90
    d.angle = round(e.shiftKey ? Math.round(a / 15) * 15 : a)
    const n = one()
    viewNode(n.id)?.setAttribute(
      'transform',
      `translate(${n.x} ${n.y}) rotate(${d.angle} ${n.w / 2} ${n.h / 2})`,
    )
    d.hide = true
    overlay(selectionOutline(d.b, false, false, d.angle))
    return
  }
  let guides = ''
  if (e.shiftKey) {
    if (Math.abs(dx) > Math.abs(dy)) dy = 0
    else dx = 0
  }
  if (d.mode === 'move' && !d.keying && snap && !cmdKey(e)) [dx, dy, guides] = snapDelta(d, dx, dy)
  const b = d.b,
    newB =
      d.mode === 'move'
        ? { ...b, x: b.x + Math.round(dx), y: b.y + Math.round(dy) }
        : reframe(d, pt, e.shiftKey)
  d.props = d.start.map((v) => {
    const n = d.keying ? { ...obj(v.id), ...animationPoses[v.id] } : obj(v.id),
      sx = newB.w / b.w,
      sy = newB.h / b.h
    const props = {
      x: round(n.x + newB.x - b.x + (v.x - b.x) * (sx - 1)),
      y: round(n.y + newB.y - b.y + (v.y - b.y) * (sy - 1)),
    }
    if (d.mode === 'resize') {
      props.w = round(Math.max(0.01, v.w * sx))
      props.h = round(Math.max(0.01, v.h * sy))
    }
    viewNode(n.id)?.setAttribute(
      'transform',
      `translate(${props.x} ${props.y}) rotate(${n.rotation || 0} ${v.w / 2} ${v.h / 2}) scale(${sx} ${sy})`,
    )
    return update(n.id, props)
  })
  d.hide = true
  overlay(selectionOutline(newB, true, false, one()?.rotation) + guides)
})
function finishDrag(e) {
  const d = drag
  drag = null
  if (!d) return
  const pt = pointer(e)
  if (d.mode === 'pan') {
    dock()
    return
  }
  if (d.mode === 'point' && d.moved) return patch({ d: vectorD() }, 'Узлы контура')
  if (d.mode === 'pencil') return finishPath()
  if (d.mode === 'draw') {
    const isLine = ['line', 'arrow'].includes(d.kind),
      b = d.box || {
        ...d.pt,
        w: d.kind === 'frame' ? 390 : 100,
        h: d.kind === 'frame' ? 844 : isLine ? 0.01 : 100,
      }
    const node = {
      type: d.kind,
      ...local(b, d.p),
      w: Math.max(isLine ? 0.01 : 1, round(b.w)),
      h: Math.max(isLine ? 0.01 : 1, round(b.h)),
    }
    if (d.kind === 'frame') Object.assign(node, { clip: true, fill: '#FFFFFF' })
    if (isLine) Object.assign(node, { flipX: pt.x < d.pt.x, flipY: pt.y < d.pt.y })
    return addNode(node, d.p, types[d.kind])
  }
  if (!d.moved) {
    overlay()
    return
  }
  if (d.mode === 'marquee') {
    const b = d.box,
      match = items.filter(
        (it) =>
          !it.locked &&
          !it.hidden &&
          it.x >= b.x &&
          it.y >= b.y &&
          it.x + it.n.w <= b.x + b.w &&
          it.y + it.n.h <= b.y + b.h,
      )
    return select([...d.initial, ...match.map((i) => i.n.id)])
  }
  if (d.keying) {
    if (d.time !== animationTime || !currentAnimationPose()) return sampleCanvas()
    const ops = d.mode === 'rotate' ? [update(sel[0], { rotation: d.angle })] : d.props
    if (ops) return writePose(ops, 'Поза ключа')
  }
  if (d.mode === 'rotate') return patch({ rotation: d.angle }, 'Поворот')
  if (d.props) {
    if (d.duplicate)
      return edit(
        d.props.map((o) => ({
          op: 'duplicate',
          id: o.id,
          dx: o.props.x - obj(o.id).x,
          dy: o.props.y - obj(o.id).y,
        })),
        'Создать копию',
        'created',
      )
    if (d.mode === 'move' && sel.length === 1 && one().type !== 'frame') {
      let n = one(),
        p = parent(n.id),
        dest = boundary(pt, sel)
      if (p !== dest && (p === page || p.type === 'frame') && !descendant(dest.id, n.id)) {
        const props = d.props[0].props
        const abs = { x: box(n.id).x + props.x - n.x, y: box(n.id).y + props.y - n.y }
        return edit([{ op: 'move', id: n.id, parent: dest.id, props: local(abs, dest) }], 'Переместить слой')
      }
      if (auto(p) && !n.absolute) {
        const horizontal = p.layout === 'row',
          i = p.children
            .filter((c) => c !== n)
            .filter((c) => {
              const b = box(c.id)
              return horizontal ? pt.x > b.x + b.w / 2 : pt.y > b.y + b.h / 2
            }).length
        return edit([{ op: 'move', id: n.id, index: i }], 'Порядок элементов')
      }
    }
    return edit(d.props, d.mode === 'move' ? 'Перемещение' : 'Размер')
  }
}
stage.addEventListener('pointerup', finishDrag)
stage.addEventListener('pointercancel', cancelDrag)
function cancelDrag() {
  if (drag) {
    drag = null
    rpc('load', { file: doc.id }).then((st) => ingest(st, sel))
  }
  pen = []
  setTool('select')
}
stage.addEventListener('pointerleave', () => {
  hover = ''
  if (!drag) overlay()
})
stage.addEventListener('dblclick', (e) => {
  if (e.target.closest('button') || (animationOpen && (animationTime > 0 || animationPlaying))) return
  if (tool === 'pen') return finishPath()
  const id = hit(document.elementFromPoint(e.clientX, e.clientY) || e.target, true)
  if (!id) return
  if (obj(id).type === 'text') startText(id)
  else {
    select([id])
    if (obj(id).type === 'path') editPath()
  }
})
stage.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    if (drag || $('#editorText')) return
    if (cmdKey(e) || e.altKey || (Math.abs(e.deltaY) >= 80 && e.deltaX === 0))
      zoom(z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.009 : 0.0025)), pointer(e))
    else {
      ox -= e.deltaX + (e.shiftKey ? e.deltaY : 0)
      oy -= e.shiftKey ? 0 : e.deltaY
      autoFit = false
      transform()
    }
  },
  { passive: false },
)
let gestureStart
stage.addEventListener('gesturestart', (e) => {
  e.preventDefault()
  gestureStart = z
})
stage.addEventListener('gesturechange', (e) => {
  e.preventDefault()
  zoom(gestureStart * e.scale, pointer(e))
})
new ResizeObserver(() => {
  if (page) {
    if (autoFit) fit()
    else transform()
  }
}).observe(stage)

let popupAnchor, dialogTrigger
function hidePopup(restore = false) {
  const focus = popupAnchor
  popupAnchor = null
  popup.innerHTML = ''
  if (restore && focus?.isConnected) focus.focus({ preventScroll: true })
}
// Keep menu navigation from passing arrow keys through to the selected layers.
document.addEventListener(
  'keydown',
  (event) => {
    if (event.isComposing) return
    const key = event.key
    if (popup.firstChild) {
      const choices = $$('#popup .menuitem:not(:disabled)')
      const i = choices.indexOf(document.activeElement)
      if (key === 'Escape' || key === 'Tab') hidePopup(true)
      else if (key === 'Enter' || key === ' ') (choices[i] || choices[0])?.click()
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
        const n = choices.length
        const next =
          key === 'Home'
            ? 0
            : key === 'End'
              ? n - 1
              : key === 'ArrowUp'
                ? i <= 0
                  ? n - 1
                  : i - 1
                : (i + 1) % n
        choices[next]?.focus()
      } else {
        hidePopup()
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
    } else if (modal.firstChild && key === 'Tab') {
      const controls = $$('#modal button, #modal input, #modal textarea, #modal select').filter(
        (el) => !el.disabled && el.getClientRects().length,
      )
      const i = controls.indexOf(document.activeElement)
      if (!controls.length) return
      if (i === -1 || (event.shiftKey ? i === 0 : i === controls.length - 1)) {
        event.preventDefault()
        controls[event.shiftKey ? controls.length - 1 : 0].focus()
      }
    }
  },
  true,
)
function closeModal() {
  prototypeGeneration++
  staged = null
  modal.className = ''
  modal.innerHTML = ''
  preview = ''
  menuCallback = null
  if (dialogTrigger?.isConnected && dialogTrigger.matches('button,input,select'))
    dialogTrigger.focus({ preventScroll: true })
  dialogTrigger = null
}
function menu(anchor, options) {
  const b = anchor.getBoundingClientRect?.() || anchor
  popupAnchor = anchor.trigger || anchor
  popup.style.left = '0px'
  popup.style.top = '0px'
  popup.scrollTop = 0
  popup.innerHTML = options
    .filter(Boolean)
    .map((a) =>
      a === '-'
        ? '<div class="line"></div>'
        : btn(
            a[0],
            a[1],
            a[2],
            'menuitem',
            '<span class="ell">' + esc(a[2]) + '</span>' + sp + `<kbd>${esc(a[3])}</kbd>`,
            16,
          ),
    )
    .join('')
  const h = popup.offsetHeight
  const below = b.bottom + 4
  const above = b.top - h - 4
  const y = below + h <= innerHeight - 7 ? below : above >= 7 ? above : clamp(below, 7, innerHeight - h - 7)
  popup.style.left = clamp(b.left, 7, innerWidth - popup.offsetWidth - 7) + 'px'
  popup.style.top = y + 'px'
}
function dialog(title, content, wide = false) {
  if (!modal.firstChild) dialogTrigger = document.activeElement
  modal.className = ''
  modal.innerHTML = `<div class="dialog ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="dialogTitle" tabindex="-1"><h2><span id="dialogTitle">${esc(title)}</span>${sp}${btn('close', 'x', 'Закрыть')}</h2>${content}</div>`
  modal.firstElementChild.focus({ preventScroll: true })
}
function ask(title, value, cb) {
  dialog(
    title,
    `<input id="answer" class="textinput" value="${esc(value)}"><div class="actions">${btn('close', '', 'Отмена', '', 'Отмена')}${btn('ok', '', 'Готово', 'primary', 'Готово')}</div>`,
  )
  menuCallback = cb
  $('#answer').focus()
  $('#answer').select()
}
function documentCommands() {
  return [
    ['rename', 'pencil', 'Переименовать'],
    ['clone', 'copy', 'Создать копию'],
    ['save', 'save', 'Сохранить .forma', shortcut('⌘S')],
    ['history', 'clock-fading', 'История версий'],
  ]
}
function runCommand(raw, el) {
  const [a, ...rest] = raw.split(':'),
    k = rest.join(':'),
    n = one()
  switch (a) {
    case 'anim':
      return animationCommand(k)
    case 'chooseTab':
      if (homeActive && choosing) return $('#projectSearch').focus()
      return home(true)
    case 'reopenTab':
      return reopenTab()
    case 'allProjects':
      return home(false, true)
    case 'tabList':
      return menu(
        el,
        workspace.tabs.map((t, i) => [
          'switchTab:' + t.id,
          !homeActive && t.id === doc.id ? 'check' : 'file',
          t.name,
          i < 9 ? shortcut('⌘' + (i + 1)) : '',
        ]),
      )
    case 'cancelChooser':
      if (choosing && pickerFromHome) return home(false)
      return workspace.tabs.length
        ? switchTab(workspace.tabs.find((t) => t.id === doc.id)?.id || workspace.tabs.at(-1).id)
        : home(false)
    case 'lib':
      return libaction(k, el)
    case 'switchTab':
      return switchTab(k)
    case 'closeTab':
      return closeTab(k)
    case 'tool':
      return setTool(k)
    case 'close':
      return closeModal()
    case 'ok': {
      let fn = menuCallback,
        v = $('#answer').value.trim()
      if (!v) {
        $('#answer').focus()
        $('#answer').setAttribute('aria-invalid', 'true')
        $('#answer').oninput = () => $('#answer')?.removeAttribute('aria-invalid')
        return
      }
      closeModal()
      return fn(v)
    }
    case 'left':
      return document.body.classList.toggle('noleft')
    case 'undo':
    case 'redo':
      if (state[a]) return mutate(a, {})
      return
    case 'plus':
      return zoom(z * 1.25)
    case 'minus':
      return zoom(z / 1.25)
    case 'zoom':
      return menu(el, [
        ['fit', 'maximize', 'Вписать всё', '⇧1'],
        ['fitselection', 'focus', 'К выделению', '⇧2'],
        ['actual', 'zoom-in', '100%', '⌘0'],
      ])
    case 'fit':
      return fit()
    case 'fitselection':
      return fit(sel)
    case 'actual':
      return zoom(1)
    case 'shapes':
    case 'pens':
      return menu(
        el,
        (a === 'shapes' ? shapes : ['pen', 'pencil']).map((t) => ['tool:' + t, icons[t], types[t], keys[t]]),
      )
    case 'design':
    case 'prototype':
    case 'inspect':
      tab = a
      properties()
      return
    case 'layers':
    case 'assets':
      leftTab = a
      searching = false
      search = ''
      leftHeader()
      layers()
      return
    case 'expand':
      expanded.has(k) ? expanded.delete(k) : expanded.add(k)
      layers()
      return
    case 'collapse':
      expanded = expanded.size ? new Set() : new Set(items.map((i) => i.n.id))
      layers()
      return
    case 'search':
      searching = !searching
      search = ''
      leftHeader()
      layers()
      $('#find')?.focus()
      return
    case 'lock':
    case 'visible': {
      let attr = a === 'lock' ? 'locked' : 'hidden'
      return edit([update(k, { [attr]: !obj(k)[attr] })], 'Свойства слоя')
    }
    case 'togglelock':
      return patch({ locked: !n.locked })
    case 'togglevisible':
      return patch({ hidden: !n.hidden })
    case 'newpage':
      return ask('Новая страница', 'Страница ' + (doc.children.length + 1), async (name) => {
        const id = uid()
        if (await edit([{ op: 'page', id, name }], 'Новая страница')) changePage(id)
      })
    case 'main':
      return menu(el, [
        ['allProjects', 'house', 'Все проекты'],
        ['chooseTab', 'plus', 'Новая вкладка', shortcut('⌘T')],
        closedTabs.length && ['reopenTab', 'undo-2', 'Вернуть закрытую вкладку', shortcut('⇧⌘T')],
        ['new', 'file-plus', 'Новый проект', shortcut('⌘N')],
        ['open', 'folder-open', 'Импорт файла', shortcut('⌘O')],
        !homeActive && ['anim:toggle', 'clock', 'Таймлайн анимации'],
        !homeActive && ['anim:export', 'download', 'Экспорт GIF / MP4'],
        ...(!homeActive ? ['-', ...documentCommands()] : []),
        '-',
        ['demo', 'mountain', 'Открыть пример Alto'],
        ['mcp', 'plug', 'Подключение MCP'],
        ['appearanceDialog', 'settings', 'Оформление'],
        ['backups', 'clock-fading', 'Резервные копии'],
        ['help', 'keyboard', 'Быстрые клавиши'],
      ])
    case 'doc':
      return menu(el, [
        ...documentCommands(),
        '-',
        ['closeTab:' + doc.id, 'x', 'Закрыть вкладку', shortcut('⌘W')],
      ])
    case 'new':
      return newProject()
    case 'rename':
      return ask('Название файла', doc.name, (name) => edit([update(doc.id, { name })], 'Название файла'))
    case 'ratio':
      ratio = !ratio
      properties()
      return
    case 'delete':
      return edit(
        sel.filter((id) => !index.get(id)?.locked).map((id) => ({ op: 'remove', id })),
        'Удалить',
        [],
      )
    case 'duplicate':
      return edit(
        sel.map((id) => ({ op: 'duplicate', id })),
        'Копия',
        'created',
      )
    case 'code':
      return code(k)
    case 'add':
      if (k === 'layout') return toggleLayout()
      if (k === 'stroke') return patch({ stroke: '#202432', strokeWidth: 1 })
      if (k === 'grid') return patch({ grid: 8 })
      if (k === 'fill') return patch({ fill: '#CBD5EB' })
      break
    case 'del':
      return patch({
        [k]: k === 'fill' || k === 'stroke' ? 'none' : null,
        ...(k === 'fill' ? { gradient: null } : {}),
      })
  }
  return commands(a, k, el)
}
document.addEventListener('pointerdown', (e) => {
  if (popup.firstChild && !popup.contains(e.target) && !popupAnchor?.contains?.(e.target)) hidePopup()
  if (e.target.closest('#head') && !e.target.closest('button,.file-tab'))
    window.ipc.postMessage(JSON.stringify({ action: 'drag' }))
})
document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-c]'),
    row = e.target.closest('[data-nodeid]'),
    pg = e.target.closest('[data-page]')
  if (button) {
    if (button === popupAnchor) return hidePopup()
    if (popup.contains(button)) {
      // Submenus must keep the original position after their parent is detached.
      const { top, left, bottom } = button.getBoundingClientRect()
      const trigger = popupAnchor
      hidePopup()
      return runCommand(button.dataset.c, { top, left, bottom, trigger })
    }
    return runCommand(button.dataset.c, button)
  }
  if (e.target === modal) closeModal()
  if (pg) return changePage(pg.dataset.page)
  if (row) {
    const id = row.dataset.nodeid
    return select(
      cmdKey(e) || e.shiftKey ? (sel.includes(id) ? sel.filter((i) => i !== id) : [...sel, id]) : [id],
    )
  }
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (popup.firstChild) {
      hidePopup()
      return
    }
    if (document.body.classList.contains('minimal')) {
      document.body.classList.remove('minimal')
      return
    }
    if (modal.firstChild) closeModal()
    else if (drag || pen.length) cancelDrag()
    else if (searching) runCommand('search')
    else if (tool !== 'select' || editingPath) setTool('select')
    else select([])
    return
  }
  if (e.isComposing) return
  if (e.target.id === 'answer' && e.key === 'Enter' && (e.target.tagName !== 'TEXTAREA' || cmdKey(e))) {
    e.preventDefault()
    runCommand('ok')
    return
  }
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur()
    return
  }
  if (modal.firstChild) return
  const k = e.code.replace('Key', '').toLowerCase()
  let command = cmdKey(e)
    ? {
        z: e.shiftKey ? 'redo' : 'undo',
        d: 'duplicate',
        g: e.shiftKey ? 'ungroup' : 'group',
        s: 'save',
        o: 'open',
        n: 'new',
        digit0: 'actual',
        a: 'all',
        k: e.shiftKey ? 'tool:image' : e.altKey ? 'component' : 'search',
      }[k]
    : {
        delete: 'delete',
        backspace: 'delete',
        v: 'tool:select',
        r: 'tool:rect',
        o: 'tool:ellipse',
        f: 'tool:frame',
        h: 'tool:hand',
        l: e.shiftKey ? 'tool:arrow' : 'tool:line',
        t: 'tool:text',
        p: e.shiftKey ? 'tool:pencil' : 'tool:pen',
        c: 'tool:comment',
        digit1: 'fit',
        digit2: 'fitselection',
        equal: 'plus',
        minus: 'minus',
        tab: 'minimal',
      }[k]
  if (command) {
    e.preventDefault()
    return runCommand(command)
  }
  if (k === 'space') {
    e.preventDefault()
    space = true
    dock()
    return
  }
  if (k === 'enter' && pen.length) return finishPath()
  if (k.startsWith('arrow') && sel.length) {
    e.preventDefault()
    if (animationPlaying) return
    const step = e.shiftKey ? 10 : 1
    const keying = animationOpen && (animationTime > 0 || chosen().some((layer) => timelineKey(layer)))
    if (keying && !currentAnimationPose()) return
    const ops = chosen()
      .filter((n) => !index.get(n.id)?.locked)
      .map((layer) => {
        const n = keying ? { ...layer, ...animationPoses[layer.id] } : layer
        return update(n.id, {
          x: n.x + ({ arrowright: 1, arrowleft: -1 }[k] || 0) * step,
          y: n.y + ({ arrowdown: 1, arrowup: -1 }[k] || 0) * step,
        })
      })
    if (keying) return writePose(ops, 'Сдвинуть позу')
    edit(ops, 'Сдвиг')
  }
})
document.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    space = false
    dock()
  }
})
async function init() {
  cfg = await rpc('config')
  await readSpace()
  await applyAppearance()
  const reloaded = document.body.hasAttribute('data-reloaded')
  homeActive = !reloaded || workspace.home || !workspace.tabs.length
  ingest(await rpc('load'), null, true)
  restoreView()
  if (homeActive) {
    await home(reloaded && !!workspace.picker)
  }
  setInterval(refreshProjects, 2500)
  setInterval(async () => {
    if (
      inFlight ||
      switching ||
      drag ||
      pen.length ||
      editingPath ||
      modal.firstChild ||
      document.activeElement?.matches('input,textarea,select')
    )
      return
    const prev = state,
      st = await rpc('poll', { file: doc.id, rev: state.rev })
    if (st && prev === state && !inFlight && !drag && !switching) {
      if (st.doc.id !== doc.id) captureView()
      if (homeActive) {
        lib = await rpc('library')
        renderLibrary()
      }
      ingest(st, null, autoFit)
      toast('Получены изменения из другого окна или MCP')
    }
  }, 850)
}
let closingWindow = false
async function prepareClose() {
  if (closingWindow) return
  closingWindow = true
  try {
    document.activeElement?.blur()
    await queue
    if (doc) await persistSpace(true)
    window.ipc.postMessage(JSON.stringify({ action: 'shutdown' }))
  } catch (error) {
    closingWindow = false
    toast(error.message, 5000)
  }
}
init().catch((error) => {
  dialog(
    'Не удалось открыть рабочее пространство',
    `<p>${esc(error.message)}</p><div class="actions">${btn('backups', 'clock-fading', 'Резервные копии', '', 'Резервные копии')}${btn('reload', 'refresh-cw', 'Повторить', 'primary', 'Повторить')}</div>`,
  )
})

function align(mode) {
  const group = chosen()
  if (!group.length) return
  const b =
    group.length === 1
      ? box(parent(group[0].id).id) || {
          x: -ox / z,
          y: -oy / z,
          w: stage.clientWidth / z,
          h: stage.clientHeight / z,
        }
      : selectedBox()
  const horizontal = ['left', 'cx', 'right', 'dx'].includes(mode),
    key = horizontal ? 'x' : 'y',
    size = horizontal ? 'w' : 'h'
  let ops = []
  if (mode === 'dx' || mode === 'dy') {
    if (group.length < 3) return toast('Выберите минимум три слоя')
    group.sort((a, b) => box(a.id)[key] - box(b.id)[key])
    let start = b[key],
      gap = (b[size] - group.reduce((sum, c) => sum + c[size], 0)) / (group.length - 1)
    for (const n of group) {
      ops.push(update(n.id, { [key]: round(start - box(n.id)[key] + n[key]) }))
      start += gap + n[size]
    }
  } else {
    const k = ['left', 'top'].includes(mode) ? 0 : ['cx', 'cy'].includes(mode) ? 0.5 : 1
    ops = group.map((n) =>
      update(n.id, { [key]: round(b[key] + (b[size] - n[size]) * k - box(n.id)[key] + n[key]) }),
    )
  }
  return edit(
    ops.filter((o) => !index.get(o.id).locked),
    'Выравнивание',
  )
}
function orderMenu() {
  return [
    ['order:front', 'bring-to-front', 'На передний план', ']'],
    ['order:up', 'arrow-up', 'На слой выше'],
    ['order:down', 'arrow-down', 'На слой ниже'],
    ['order:back', 'send-to-back', 'На задний план', '['],
  ]
}
function context(el) {
  const n = one()
  if (!n)
    return menu(el, [
      ['new', 'file-plus', 'Новый файл'],
      ['paste', 'clipboard', 'Вставить', '⌘V'],
      ['tool:frame', 'hash', 'Фрейм', 'F'],
      ['fit', 'maximize', 'Вписать всё', '⇧1'],
      ['grid', 'grid-3x3', 'Отображение сеток'],
    ])
  const bool =
    sel.length > 1
      ? [
          ['mask', 'crop', 'Использовать как маску'],
          ['boolean:union', 'combine', 'Объединить'],
          ['boolean:subtract', 'minus', 'Вычесть'],
          ['boolean:intersect', 'blend', 'Пересечение'],
          ['boolean:xor', 'shapes', 'Исключение'],
          '-',
        ]
      : []
  menu(el, [
    ['layername:' + n.id, 'pencil', 'Переименовать', '⌘R'],
    ['copy', 'copy', 'Копировать', '⌘C'],
    ['paste', 'clipboard', 'Вставить', '⌘V'],
    ['duplicate', 'copy-plus', 'Дублировать', '⌘D'],
    '-',
    ['group', 'group', 'Сгруппировать', '⌘G'],
    n.children && ['ungroup', 'ungroup', 'Разгруппировать', '⇧⌘G'],
    ['autolayout', 'columns-3', 'Авторазметка', '⇧A'],
    ['component', 'component', 'Создать компонент', '⌥⌘K'],
    canMakeVariants() && ['variants', 'component', 'Создать набор вариантов'],
    n.type === 'component' && ['instance:' + n.id, 'diamond', 'Вставить экземпляр'],
    n.type === 'instance' && ['detach', 'diamond', 'Отсоединить'],
    '-',
    ...bool,
    ...orderMenu(),
    '-',
    ['togglelock', n.locked ? 'lock-open' : 'lock', n.locked ? 'Разблокировать' : 'Заблокировать'],
    ['togglevisible', n.hidden ? 'eye' : 'eye-off', n.hidden ? 'Показать' : 'Скрыть'],
    ['delete', 'trash', 'Удалить', '⌫'],
  ])
}
function toggleLayout() {
  if (sel.length === 1 && one().children)
    return patch({ layout: auto(one()) ? null : 'row', gap: 12, padding: 12 }, 'Авторазметка')
  return edit(
    [
      {
        op: 'group',
        ids: sel,
        props: {
          type: 'frame',
          name: 'Авторазметка',
          layout: 'row',
          align: 'center',
          hugW: true,
          hugH: true,
          padding: 12,
          gap: 12,
        },
      },
    ],
    'Авторазметка',
    'created',
  )
}
function pasteNodes(input = buffer) {
  const data = Array.isArray(input) ? input : input?.nodes
  if (!Array.isArray(data) || !data.length) return toast('Сначала скопируйте слои')
  const target = one(),
    inside = target?.children && data.every((x) => x.id !== target.id)
  const p = inside ? target : target ? parent(target.id) : page
  const b = union(data),
    at = inside
      ? { x: 12, y: 12 }
      : target
        ? { x: b.x + 18, y: b.y + 18 }
        : { x: center().x - b.w / 2, y: center().y - b.h / 2 }
  return edit(
    [
      ...imageOps(input.images),
      ...data.map((n) => ({
        op: 'paste',
        parent: p.id,
        node: { ...n, x: round(n.x - b.x + at.x), y: round(n.y - b.y + at.y) },
      })),
    ],
    'Вставить',
    'created',
  )
}
const mcpClients = {
  codex: 'Codex',
  opencode: 'OpenCode',
  opencode1: 'OpenCode 1',
  claude: 'Claude Code',
  cursor: 'Cursor',
  vscode: 'VS Code',
  stdio: 'Другой клиент',
}
let mcpClient = 'codex',
  mcpProject = ''
function mcpDialog() {
  const projects = [{ id: doc.id, name: doc.name }, ...lib.files.filter((file) => file.id !== doc.id)]
  dialog(
    'Подключение MCP',
    `<div class="stack mcp-setup">
      <label>Клиент <select id="mcpClient">${Object.entries(mcpClients)
        .map(([id, name]) => `<option value="${id}">${name}</option>`)
        .join('')}</select></label>
      <label>Доступ <select id="mcpScope"><option value="">Все проекты</option>${projects
        .map(({ id, name }) => `<option value="${esc(id)}">${esc(name)}</option>`)
        .join('')}</select></label>
      <p>Подключение даёт клиенту доступ к чтению и изменению выбранных проектов.</p>
      <p id="mcpInstruction"></p>
      <pre id="mcpConfig" tabindex="0"></pre>
      <p id="mcpStatus" role="status" hidden></p>
    </div>
    <div class="actions"><button id="mcpCheck" type="button" class="soft">Проверить сервер</button>${btn('copyconfig:mcpConfig', 'copy', 'Скопировать', 'primary', 'Скопировать')}</div>`,
    true,
  )
  const client = $('#mcpClient'),
    scope = $('#mcpScope'),
    status = $('#mcpStatus'),
    checkServer = $('#mcpCheck')
  client.value = mcpClient
  scope.value = projects.some(({ id }) => id === mcpProject) ? mcpProject : ''
  let checkId = 0
  const showSetup = () => {
    mcpClient = client.value
    mcpProject = scope.value
    status.hidden = true
    checkServer.disabled = false
    checkId++
    const command = cfg.path,
      args = mcpProject ? ['--mcp', '--file', mcpProject] : ['--mcp']
    const quote = (value) =>
      cfg.platform === 'windows'
        ? "'" + value.replaceAll("'", "''") + "'"
        : "'" + value.replaceAll("'", "'\\''") + "'"
    const invocation = [quote(command), ...args.map((arg) => (arg.startsWith('--') ? arg : quote(arg)))].join(
      ' ',
    )
    const settings = { mcpServers: { forma: { command, args } } }
    let instruction, config
    switch (mcpClient) {
      case 'codex':
        instruction = 'Выполните команду в терминале и откройте новую сессию Codex.'
        config = `codex mcp add forma -- ${invocation}`
        break
      case 'opencode':
        instruction = 'Выполните команду в OpenCode 2. Для старого формата выберите «OpenCode 1».'
        config = `opencode mcp add forma --global -- ${invocation}`
        break
      case 'opencode1':
        instruction = 'Добавьте запись в mcp в настройках OpenCode (opencode.json или opencode.jsonc).'
        config = { mcp: { forma: { type: 'local', command: [command, ...args], enabled: true } } }
        break
      case 'claude':
        instruction = 'Выполните команду в терминале. Forma появится в /mcp в новой сессии Claude Code.'
        config = `claude mcp add --transport stdio --scope user forma -- ${invocation}`
        break
      case 'cursor':
        instruction = 'Добавьте запись в mcpServers в настройках Cursor (mcp.json).'
        config = settings
        break
      case 'vscode':
        instruction = 'Откройте настройки MCP в VS Code и добавьте запись в servers в файле mcp.json.'
        config = { servers: { forma: { type: 'stdio', command, args } } }
        break
      default:
        instruction = 'Добавьте локальный сервер stdio. Используйте command и args из примера.'
        config = settings
    }
    $('#mcpInstruction').textContent = instruction
    $('#mcpConfig').textContent = typeof config === 'string' ? config : JSON.stringify(config, null, 2)
  }
  client.addEventListener('change', showSetup)
  scope.addEventListener('change', showSetup)
  checkServer.addEventListener('click', async () => {
    const current = ++checkId
    checkServer.disabled = true
    status.hidden = false
    status.textContent = 'Проверяем запуск и инструменты MCP…'
    try {
      const result = await rpc('mcp_check', scope.value ? { file: scope.value } : {})
      if (current === checkId)
        status.textContent = `Forma ${result.version} отвечает по stdio. Инструментов: ${result.tools}. Проектов: ${result.projects}.`
    } catch (error) {
      if (current === checkId) status.textContent = error.message
    } finally {
      if (current === checkId) checkServer.disabled = false
    }
  })
  showSetup()
}
async function clipboard(str) {
  try {
    await navigator.clipboard.writeText(str)
  } catch {
    const t = document.createElement('textarea')
    t.value = str
    document.body.appendChild(t)
    t.select()
    const ok = document.execCommand('copy')
    t.remove()
    if (!ok) return toast('Выделите текст и нажмите ⌘C')
  }
  toast('Скопировано')
}
function copyNodes() {
  const nodes = clone(chosen())
  buffer = { nodes, images: usedImages(nodes, doc.images) }
  if (nodes.length) toast('Скопировано слоёв · ' + nodes.length)
}
function pickFile(kind = 'any') {
  const input = $('#import')
  const images = 'image/svg+xml,image/png,image/jpeg,image/gif,image/webp'
  input.accept = kind === 'any' ? '.forma,' + images : images
  input.value = ''
  input.onchange = () => importFile(input.files[0], null, kind === 'replace')
  input.click()
}
function note(i, pt) {
  const list = clone(page.comments || []),
    n = list[i]
  function save() {
    setTool('select')
    return edit([update(page.id, { comments: list })], 'Комментарий')
  }
  if (!n)
    return ask('Новый комментарий', '', (text) => {
      list.push({ ...pt, text })
      save()
    })
  dialog(
    'Комментарий ' + (i + 1),
    `<textarea id="answer">${esc(n.text)}</textarea><div class="actions">${btn('deletenote:' + i, 'trash', 'Удалить', 'danger')}${sp}${btn('resolve:' + i, 'check', 'Статус', 'soft', n.done ? 'Вернуть' : 'Решено')}${btn('ok', '', 'Готово', 'primary', 'Готово')}</div>`,
  )
  menuCallback = (text) => {
    n.text = text
    save()
  }
}
async function present(id, options) {
  const source = obj(preview),
    generation = ++prototypeGeneration
  let n = obj(id) || one()
  while (n && parent(n.id) !== page) n = parent(n.id)
  if (!n || n.type !== 'frame') n = page.children.find((n) => n.type === 'frame') || page.children[0]
  if (!n) return toast('Сначала создайте фрейм')
  preview = n.id
  const svg = await rpc('preview', { file: doc.id, id: n.id })
  if (preview !== n.id || generation !== prototypeGeneration) return
  modal.className = 'preview'
  modal.innerHTML = `<div class="viewer">${btn('close', 'x', 'Закрыть')}${esc(doc.name)}${sp}${btn('step:-1', 'chevron-left', 'Назад')} ${esc(n.name)} ${btn('step:1', 'chevron-right', 'Вперёд')}${sp}${btn('restart', 'rotate-ccw', 'В начало')}</div>
  <svg id="preview" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${n.w} ${n.h}" width="${n.w}" height="${n.h}"></svg>`
  const view = $('#preview')
  paintPrototype(view, svg)
  view.onclick = (e) => {
    const layer = obj(e.target.closest('[data-link]')?.dataset.node)
    if (layer && obj(layer.to)) present(layer.to, layer)
  }
  runPrototypeMotion(view, n, source, options, generation).catch((e) => toast(e.message, 4000))
}
function exportDialog() {
  const n = one() || page
  dialog(
    'Экспорт',
    stack(
      `<div class="flex">${ico(icons[n.type] || 'file')}<b class="ell">${esc(n.name)}</b>${sp}${n.w ? round(n.w) + ' × ' + round(n.h) : 'Страница'}</div>`,
      `<div class="two"><select id="format"><option>PNG</option><option>SVG</option><option>HTML</option><option>CSS</option><option>FORMA</option></select><select id="density"><option value="1">1×</option><option value="2">2×</option><option value="3">3×</option><option value="4">4×</option></select></div>`,
      '<p class="desc">PNG сохраняет изображение в выбранном масштабе. Формат .forma включает весь документ со всеми страницами.</p>',
      btn('write', 'download', 'Сохранить', 'primary', 'Сохранить файл'),
    ),
  )
  $('#format').onchange = () => ($('#density').disabled = $('#format').value !== 'PNG')
}
async function writeFile(format, scale = 1) {
  closeModal()
  const path = await rpc('export', {
    file: doc.id,
    id: format === 'forma' ? doc.id : one()?.id || page.id,
    format,
    scale,
  })
  if (path) toast('Сохранено · ' + path)
}
const stamp = (t) =>
  new Date(t * 1000).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
async function commands(a, k, el) {
  const n = one()
  switch (a) {
    case 'files':
      return home(false)
    case 'clone':
      return openFile('clone', { file: doc.id })
    case 'demo':
      return openFile('demo')
    case 'file':
      return switchTab(k)
    case 'save':
      return writeFile('forma')
    case 'export':
      return exportDialog()
    case 'write':
      return writeFile($('#format').value.toLowerCase(), +$('#density').value)
    case 'open':
      return pickFile()
    case 'transfer':
      return transferCmd(k)
    case 'replace':
      return pickFile('replace')
    case 'history': {
      const steps = await rpc('history', { file: doc.id })
      return dialog(
        'История версий',
        '<p>Выберите шаг для восстановления. Результат можно отменить.</p>' +
          steps
            .map((v) =>
              btn(
                'restore:' + v.pos,
                v.current ? 'check' : 'clock-fading',
                v.label,
                'item',
                `<span class="ell">${esc(v.label)}</span>${sp}<span class="dim">${stamp(v.time)}</span>`,
              ),
            )
            .join(''),
      )
    }
    case 'restore':
      closeModal()
      return mutate('restore', { pos: +k }, [], true)
    case 'mcp':
      return mcpDialog()
    case 'reload':
      return location.reload()
    case 'appearanceDialog':
      return appearanceDialog()
    case 'theme':
      if (!['system', 'light', 'dark'].includes(k)) return
      workspace.theme = k
      await applyAppearance()
      await persistSpace(true)
      return appearanceDialog()
    case 'backups':
      return backupDialog()
    case 'backupNow': {
      const button = $('[data-c="backupNow"]')
      if (button) button.disabled = true
      try {
        await queue
        await rpc('backup')
        if ($('#backupPanel')) await backupDialog()
        toast('Резервная копия сохранена')
      } catch (error) {
        if (button?.isConnected) button.disabled = false
        toast(error.message, 5000)
      }
      return
    }
    case 'recoverBackup':
      try {
        await openFile('recover', { snapshot: $('#backupSnapshot').value, source: k })
        toast('Проект восстановлен в новой вкладке')
      } catch (error) {
        toast(error.message, 5000)
      }
      return
    case 'copyconfig':
      return clipboard($('#' + k).textContent)
    case 'copycode':
      return clipboard($('#code').textContent)
    case 'help': {
      const rows = [
        ['Открыть проект · Новый проект', '⌘T · ⌘N'],
        ['Все проекты · Поиск на главной', '⇧⌘H · ⌘K'],
        ['Перейти к вкладке', '⌘1 – ⌘9'],
        ['Вернуть закрытую вкладку', '⇧⌘T'],
        ['Вкладки · Закрыть вкладку', 'Ctrl+Tab · ⌘W'],
        ['Выделение · Рука', 'V · H / Пробел'],
        ['Фрейм · Прямоугольник · Эллипс', 'F · R · O'],
        ['Линия · Стрелка', 'L · ⇧L'],
        ['Перо · Карандаш', 'P · ⇧P'],
        ['Текст · Комментарий', 'T · C'],
        ['Выбрать вложенный слой', '⌘ + клик'],
        ['Добавить к выделению', '⇧ + клик'],
        ['Переместить слой', 'Стрелки · ⇧ 10 px'],
        ['Группировать · Разгруппировать', '⌘G · ⇧⌘G'],
        ['Авторазметка · Компонент', '⇧A · ⌥⌘K'],
        ['Отмена · Повтор', '⌘Z · ⇧⌘Z'],
        ['Копия · Переименовать', '⌘D · ⌘R'],
        ['Масштаб · Вписать · Выделение', '⌘ + колесо · ⇧1 · ⇧2'],
        ['Новый · Открыть · Сохранить', '⌘N · ⌘O · ⌘S'],
        ['Скрыть панели · Выйти', 'Tab · Esc'],
      ]
      return dialog(
        'Быстрые клавиши',
        rows
          .map(([t, key]) => `<div class="bar" style="height:32px">${t}<kbd>${shortcut(key)}</kbd></div>`)
          .join(''),
      )
    }
    case 'preview':
      return present()
    case 'restart':
      return present(page.children.find((n) => n.type === 'frame')?.id)
    case 'step': {
      const fs = page.children.filter((n) => n.type === 'frame')
      if (fs.length)
        return present(fs[(fs.findIndex((n) => n.id === preview) + Number(k) + fs.length) % fs.length].id)
      return
    }
    case 'focus':
      select([k])
      fit(sel)
      return
    case 'more':
      return context(el)
    case 'morealign':
      return menu(el, orderMenu())
    case 'align':
      return align(k)
    case 'all':
      return select(page.children.filter((n) => !n.locked && !n.hidden).map((n) => n.id))
    case 'order': {
      const ops = chosen().map((o) => {
        const list = parent(o.id).children,
          i = list.indexOf(o)
        return {
          op: 'move',
          id: o.id,
          index: k === 'front' ? list.length : k === 'back' ? 0 : Math.max(0, i + (k === 'up' ? 1 : -1)),
        }
      })
      return edit(ops, 'Порядок слоёв')
    }
    case 'copy':
      return copyNodes()
    case 'paste':
      return pasteNodes()
    case 'layername':
      return ask('Имя слоя', obj(k).name, (name) => edit([update(k, { name })], 'Имя слоя'))
    case 'pagename':
      return ask('Название страницы', doc.children.find((p) => p.id === k).name, (name) =>
        edit([update(k, { name })], 'Название страницы'),
      )
    case 'deletepage':
      if (doc.children.length > 1) return edit([{ op: 'remove', id: k }], 'Убрать страницу', [])
      return toast('Оставьте хотя бы одну страницу')
    case 'duppage':
      return edit([{ op: 'duplicate', id: k }], 'Копия страницы')
    case 'grid':
      showGrid = !showGrid
      overlay()
      return
    case 'minimal':
      document.body.classList.toggle('minimal')
      return
    case 'mask': {
      const first = parent(n.id).children.find((x) => sel.includes(x.id))
      if (!['rect', 'ellipse', 'star', 'polygon', 'path'].includes(first.type))
        return toast('Внизу должна быть фигура для маски')
      return edit([{ op: 'group', ids: sel, props: { name: 'Маска', mask: true } }], 'Маска', 'created')
    }
    case 'group':
    case 'boolean':
      return edit(
        [{ op: a, ids: sel, mode: k }],
        a === 'group' ? 'Группа' : 'Операция с контурами',
        'created',
      )
    case 'ungroup':
    case 'detach':
      if (n)
        return edit(
          [{ op: a, id: n.id }],
          a === 'ungroup' ? 'Разгруппировать' : 'Отсоединить',
          a === 'ungroup' ? 'created' : sel,
        )
      return
    case 'component':
      if (!n) return toast('Выберите один или несколько слоёв')
      return n.children && sel.length === 1
        ? patch({ type: 'component' }, 'Создать компонент')
        : edit(
            [{ op: 'group', ids: sel, props: { type: 'component', name: 'Компонент' } }],
            'Компонент',
            'created',
          )
    case 'componentLibraries':
      return componentLibraryDialog().catch((error) => toast(error.message))
    case 'variants': {
      if (!canMakeVariants()) return toast('Выберите два главных компонента или больше')
      const nodes = chosen(),
        ids = nodes.map((layer) => layer.id)
      return ask(
        'Название набора вариантов',
        nodes.find((layer) => layer.variantFamily)?.variantFamily || nodes[0].name,
        (name) => edit([{ op: 'variants', ids, name }], 'Создать набор вариантов'),
      )
    }
    case 'reflow':
      return patch({ figLayout: null }, 'Пересчёт авторазметки')
    case 'resetInstance':
      return edit([{ op: 'reset_instance', id: n.id }], 'Сброс изменений экземпляра', [n.id])
    case 'gotoMaster': {
      const owner = doc.children.find((pg) => walk(pg).some((layer) => layer.id === n.master))
      if (!owner) return toast('Исходный компонент отсутствует')
      const target = n.master
      return changePage(owner.id, [target]).then(() => {
        select([target])
        fit([target])
      })
    }
    case 'instance': {
      const m = walk(doc).find((n) => n.id === k)
      const p = n?.type === 'frame' ? n : page
      const x = n?.id === k ? n.x + n.w + 40 : p === page ? center().x - m.w / 2 : 16,
        y = n?.id === k ? n.y : p === page ? center().y - m.h / 2 : 16
      return addNode(
        {
          name: m.name,
          type: 'instance',
          master: k,
          linked: true,
          x: round(x),
          y: round(y),
          w: m.w,
          h: m.h,
        },
        p,
        'Экземпляр',
      )
    }
    case 'autolayout':
      return toggleLayout()
    case 'rotate':
      return patch({ rotation: ((n.rotation || 0) + 90) % 360 }, 'Поворот')
    case 'presets':
      return menu(
        el,
        presets.map(([label, w, h], i) => ['device:' + i, 'smartphone', label, w + ' × ' + h]),
      )
    case 'device':
      return patch({ w: presets[k][1], h: presets[k][2] }, 'Размер устройства')
    case 'preset': {
      const [name, w, h] = presets[k],
        b = union(page.children)
      await addNode(
        { name, w, h, type: 'frame', clip: true, x: page.children.length ? b.x + b.w + 80 : 0, y: b.y },
        page,
        'Новый фрейм',
      )
      return fit(sel)
    }
    case 'editpath':
      return editPath()
    case 'italic':
    case 'underline':
      return patch({ [a]: !n[a] })
    case 'textAlign':
      return patch({ textAlign: k })
    case 'colors':
    case 'paint':
      return menu(el, [
        ['gradient', 'blend', 'Линейный градиент'],
        '-',
        ...Object.keys(doc.colors).map((key) => ['applycolor:' + key, 'droplet', key]),
        ['newcolor', 'plus', 'Новый цвет файла'],
      ])
    case 'textStyles':
      return menu(el, [
        ['newTextStyle', 'plus', 'Создать стиль из слоя'],
        ...Object.entries(doc.textStyles || {}).map(([id, style]) => [
          'saveTextStyle:' + id,
          'rotate-cw',
          'Обновить «' + style.name + '» из слоя',
        ]),
        ...(n.textStyle && doc.textStyles?.[n.textStyle]
          ? [
              [
                'removeTextStyle:' + n.textStyle,
                'trash',
                'Удалить стиль «' + doc.textStyles[n.textStyle].name + '»',
              ],
            ]
          : []),
      ])
    case 'newTextStyle': {
      if (n?.type !== 'text' || index.get(n.id)?.locked) return
      const id = uid(),
        source = n.id
      return ask('Название стиля текста', n.name, (name) =>
        edit(
          [
            { op: 'text_style', mode: 'save', id, name, source },
            { op: 'text_style', mode: 'apply', id, ids: [source] },
          ],
          'Создать стиль текста',
        ),
      )
    }
    case 'saveTextStyle': {
      const style = doc.textStyles?.[k]
      if (!style || n?.type !== 'text') return
      return edit(
        [{ op: 'text_style', mode: 'save', id: k, name: style.name, source: n.id }],
        'Обновить стиль текста',
      )
    }
    case 'removeTextStyle':
      if (doc.textStyles?.[k])
        return edit([{ op: 'text_style', mode: 'remove', id: k }], 'Удалить стиль текста')
      return
    case 'newcolor':
      return ask('Цвет файла', 'Цвет ' + (Object.keys(doc.colors).length + 1), (name) =>
        edit(
          [{ op: 'color', name, value: resolveColor(n?.fill) === 'none' ? '#365DF3' : resolveColor(n.fill) }],
          'Создать цвет',
        ),
      )
    case 'applycolor':
      if (!n) return clipboard(doc.colors[k])
      return patch({ fill: '$' + k, gradient: null }, 'Привязать цвет')
    case 'gradient':
      return patch({ gradient: { angle: 180, end: '#4466FF' } }, 'Градиент')
    case 'add':
      if (k === 'effect')
        return menu(el, [
          ['shadow', 'layers', 'Тень'],
          ['blur', 'blend', 'Размытие'],
          ['backgroundBlur', 'blend', 'Размытие фона'],
        ])
      return
    case 'shadow':
      return patch({ shadow: { x: 0, y: 5, blur: 16, color: '#09142A', opacity: 0.22 } }, 'Тень')
    case 'backgroundBlur':
      return patch({ backgroundBlur: 8 }, 'Размытие фона')
    case 'blur':
      return patch({ blur: 5 }, 'Размытие')
    case 'note':
      return note(+k)
    case 'resolve':
    case 'deletenote': {
      const list = clone(page.comments)
      if (a === 'resolve') list[k].done = !list[k].done
      else list.splice(+k, 1)
      closeModal()
      return edit([update(page.id, { comments: list })], 'Комментарий')
    }
  }
}

document.addEventListener('contextmenu', (e) => {
  if (e.target.closest('input,textarea,pre')) return
  e.preventDefault()
  const node = e.target.closest('[data-nodeid]')?.dataset.nodeid || hit(e.target, cmdKey(e)),
    pg = e.target.closest('[data-page]')?.dataset.page
  const at = { left: e.clientX, top: e.clientY, bottom: e.clientY }
  if (pg)
    return menu(at, [
      ['pagename:' + pg, 'pencil', 'Переименовать'],
      ['duppage:' + pg, 'copy-plus', 'Создать копию'],
      ['deletepage:' + pg, 'trash', 'Убрать страницу'],
    ])
  if (!e.target.closest('#stage,#tree')) return
  if (node && !sel.includes(node)) select([node])
  context(at)
})
$('#left').addEventListener('dblclick', (e) => {
  const id = e.target.closest('[data-nodeid]')?.dataset.nodeid,
    pg = e.target.closest('[data-page]')?.dataset.page
  if (id) runCommand('layername:' + id)
  if (pg) runCommand('pagename:' + pg)
})
$('#tree').addEventListener('pointerover', (e) => {
  hover = e.target.closest('[data-nodeid]')?.dataset.nodeid
  overlay()
})
$('#tree').addEventListener('pointerleave', () => {
  hover = ''
  overlay()
})
let moving = ''
$('#tree').addEventListener('dragstart', (e) => {
  const id = e.target.closest('[data-nodeid]')?.dataset.nodeid
  if (!id || index.get(id).locked) {
    e.preventDefault()
    return
  }
  moving = id
  e.dataTransfer.setData('text/plain', id)
  e.dataTransfer.effectAllowed = 'move'
})
function clearDrop() {
  $$('#tree .drop,#tree .inside').forEach((el) => el.classList.remove('drop', 'inside'))
}
$('#tree').addEventListener('dragover', (e) => {
  if (!moving) return
  const row = e.target.closest('[data-nodeid]')
  if (!row) return
  e.preventDefault()
  clearDrop()
  const inside = obj(row.dataset.nodeid).children && e.clientY - row.getBoundingClientRect().top > 9
  row.classList.add(inside ? 'inside' : 'drop')
})
$('#tree').addEventListener('drop', (e) => {
  e.preventDefault()
  const row = e.target.closest('[data-nodeid]'),
    id = moving
  moving = ''
  if (!row || !id) return
  const to = row.dataset.nodeid,
    inside = row.classList.contains('inside')
  clearDrop()
  if (id === to || descendant(to, id) || index.get(to).locked) return
  const p = inside ? obj(to) : parent(to),
    idx = inside ? p.children.length : p.children.filter((n) => n.id !== id).indexOf(obj(to))
  edit([{ op: 'move', parent: p.id, id, index: idx, props: local(box(id), p) }], 'Переместить слой', [id])
})
document.addEventListener('dragend', () => {
  moving = ''
  clearDrop()
})
const writing = () =>
  document.activeElement?.matches('input,textarea,select') ||
  modal.firstChild ||
  window.getSelection()?.toString()
document.addEventListener('copy', (e) => {
  if (homeActive || writing() || !sel.length) return
  e.preventDefault()
  copyNodes()
  e.clipboardData.setData('text/plain', 'Forma::' + JSON.stringify(buffer))
})
document.addEventListener('cut', (e) => {
  if (homeActive || writing() || !sel.length) return
  e.preventDefault()
  copyNodes()
  e.clipboardData.setData('text/plain', 'Forma::' + JSON.stringify(buffer))
  runCommand('delete')
})
document.addEventListener('paste', (e) => {
  if (writing() || !e.clipboardData) return
  const file = e.clipboardData.files?.[0],
    text = e.clipboardData.getData('text/plain')
  const svg = /^(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text.trim())
  if (homeActive && !file && !svg) return
  e.preventDefault()
  if (text.startsWith('Forma::')) {
    try {
      return pasteNodes(JSON.parse(text.slice(7)))
    } catch {
      return toast('Не удалось вставить слои')
    }
  }
  if (svg) return importSvg(text, 'Вектор')
  if (file) return importFile(file)
  if (text) {
    const pt = center()
    return addNode({
      name: text.slice(0, 40),
      text,
      type: 'text',
      x: pt.x,
      y: pt.y,
      w: 300,
      h: 32,
      fontSize: 18,
      wrap: true,
    })
  }
  pasteNodes()
})
document.addEventListener('keydown', (e) => {
  if (preview && ['ArrowRight', 'ArrowLeft'].includes(e.key))
    return runCommand(e.key === 'ArrowRight' ? 'step:1' : 'step:-1')
  if (homeActive || writing() || e.defaultPrevented) return
  let raw = ''
  if (cmdKey(e)) {
    if (e.code === 'KeyR' && one()) raw = 'layername:' + one().id
    if (e.code === 'KeyP' && e.altKey) raw = 'preview'
  } else if (e.shiftKey && e.code === 'KeyA') raw = 'autolayout'
  else if (e.code === 'BracketLeft') raw = 'order:back'
  else if (e.code === 'BracketRight') raw = 'order:front'
  else if (e.code === 'Enter' && editingPath) {
    editingPath = ''
    overlay()
  } else if (e.code === 'Enter' && one()?.type === 'text') startText(one().id)
  if (raw) {
    e.preventDefault()
    runCommand(raw)
  }
})
window.addEventListener('blur', () => {
  space = false
  if (page) dock()
})
