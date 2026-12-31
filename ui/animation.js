// Times are milliseconds. Saved layers remain the source of truth while scrubbing.
const animatedProperties = [
  'x',
  'y',
  'w',
  'h',
  'rotation',
  'opacity',
  'radius',
  'fill',
  'stroke',
  'strokeWidth',
  'fillOpacity',
  'blur',
  'backgroundBlur',
  'fontSize',
]
const easingChoices = [
  ['linear', 'Линейно'],
  ['ease-in', 'Ускорение'],
  ['ease-out', 'Замедление'],
  ['ease-in-out', 'Плавно'],
  ['step', 'Ступенька'],
]
const keyEasings = [...easingChoices, ['bezier', 'Своя кривая']]
const defaultCurve = [0.42, 0, 0.58, 1]
let selectedTimelineKeys = null
let animationTime = 0,
  animationOpen = false,
  animationPlaying = false,
  animationLoop = false,
  keyClipboard = null
const timelineZoomLevels = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32]
let timelineZoom = 0
let animationPoses = {},
  animationSample = null,
  animationGeneration = 0,
  sampleBusy = false,
  sampleAgain = false
let prototypeGeneration = 0

function animatedSelection() {
  const layer = obj(sel[0])
  return layer && animationOpen ? { ...layer, ...animationPoses[layer.id] } : layer
}
function currentAnimationPose() {
  return (
    animationOpen &&
    !animationPlaying &&
    animationSample?.file === doc.id &&
    animationSample.page === page.id &&
    animationSample.rev === state.rev &&
    animationSample.time === animationTime
  )
}
function poseBox(id) {
  const entry = index.get(id)
  if (!entry || !currentAnimationPose()) return box(id)
  const layer = animationPoses[id] || entry.n
  let x = layer.x,
    y = layer.y
  let ancestor = entry.p
  while (ancestor && ancestor !== page) {
    const pose = animationPoses[ancestor.id] || ancestor
    x += pose.x
    y += pose.y
    ancestor = parent(ancestor.id)
  }
  return { x, y, w: layer.w, h: layer.h }
}
function writePose(ops, label) {
  return edit(
    ops.flatMap(({ id, props }) => animationKeyOps([obj(id)], props)),
    label,
  )
}
function animationDuration(node = page) {
  let duration = node.animationDuration || 1000
  for (const layer of walk(node)) duration = Math.max(duration, layer.keyframes?.at(-1)?.time || 0)
  return duration
}
function animationTimeLabel(time) {
  return (time / 1000).toFixed(3).replace(/\.?0+$/, '') + ' с'
}
function timelineKey(layer) {
  return layer?.keyframes?.find((key) => key.time === animationTime)
}
function timelineSelection() {
  if (selectedTimelineKeys)
    return selectedTimelineKeys.filter(({ id, time }) => obj(id)?.keyframes?.some((key) => key.time === time))
  if (sel.length !== 1) return []
  const key = timelineKey(obj(sel[0]))
  return key ? [{ id: sel[0], time: key.time }] : []
}
function timelineKeyEdits(transform, keys = timelineSelection()) {
  const byLayer = new Map()
  for (const { id, time } of keys) {
    if (index.get(id)?.locked) continue
    if (!byLayer.has(id)) byLayer.set(id, new Set())
    byLayer.get(id).add(time)
  }
  return [...byLayer].map(([id, times]) =>
    update(id, {
      keyframes: obj(id)
        .keyframes.flatMap((key) => (times.has(key.time) ? transform(key) : [key]))
        .sort((a, b) => a.time - b.time),
    }),
  )
}
function animationTracks() {
  return items.filter(({ n }) => n.keyframes?.length || sel.includes(n.id))
}
function timelinePanelMarkup() {
  return `<div class="timeline-resize" role="separator" aria-label="Высота таймлайна" aria-orientation="horizontal" tabindex="0" title="Потяните для изменения высоты. Двойной щелчок сбрасывает высоту."></div>
  <div class="timeline-toolbar">
    <h2>Таймлайн</h2>
    <div class="timeline-transport">
      ${btn('anim:start', 'rotate-ccw', 'К началу', '', '', 15)}
      <button id="animationPlay" class="timeline-play icon" data-c="anim:play"></button>
      ${btn('anim:loop', 'rotate-cw', 'Повторять воспроизведение', 'icon', '', 15)}
      <label class="timeline-time" title="Текущее время"><input id="animationTime" type="number" min="0" step="1" aria-label="Время, мс"><span>мс</span></label>
    </div>
    ${sp}
    <label class="timeline-duration"><span>Длительность</span><span class="timeline-time"><input id="animationDuration" type="number" min="100" max="60000" step="100" aria-label="Длительность, мс"><span>мс</span></span></label>
    <div class="timeline-zoom" role="group" aria-label="Масштаб времени">
      ${btn('anim:zoomOut', 'minus', 'Уменьшить масштаб времени', 'icon', '', 14)}
      <button id="animationZoom" data-c="anim:fit" type="button" title="Показать всю длительность">100%</button>
      ${btn('anim:zoomIn', 'plus', 'Увеличить масштаб времени', 'icon', '', 14)}
    </div>
    ${btn('anim:export', 'download', 'Экспорт анимации', 'timeline-export', 'Экспорт', 15)}
    ${btn('anim:close', 'x', 'Закрыть таймлайн', '', '', 16)}
  </div>
  <div class="timeline-body">
    <div class="timeline-content">
    <div class="timeline-ruler timeline-grid">
      <div class="timeline-column" id="animationTrackCount">Слои</div>
      <div class="timeline-lane"><div class="timeline-axis" id="animationAxis">
        <div id="animationTicks" aria-hidden="true"></div><span class="timeline-playhead" aria-hidden="true"></span>
        <input id="animationScrub" type="range" min="0" step="1" aria-label="Позиция на таймлайне">
      </div></div>
    </div>
    <div id="animationTracks"></div>
    </div>
  </div>
  <div class="timeline-footer">
    ${btn('anim:key', 'diamond-plus', 'Добавить ключ в текущей позиции', 'timeline-add', 'Ключ', 14)}
    <span id="animationSelected" class="timeline-selection ell"></span>
    ${sp}
    ${btn('anim:paste', 'clipboard-paste', 'Вставить ключ · ' + shortcut('⌘V'), 'icon', '', 15, true)}
    <div id="animationKeyEditor" class="timeline-key-editor" hidden>
      <span id="animationKeyCount" class="timeline-selection" hidden></span>
      <label class="timeline-time"><input id="animationKeyTime" type="number" min="0" step="1" aria-label="Время выбранного ключа"><span>мс</span></label>
      <select id="animationEasing" aria-label="Сглаживание ключа"><option value="" disabled>Разное</option>${keyEasings.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>
      ${btn('anim:curve', 'chart-no-axes-column', 'Редактор кривой', 'icon', '', 15)}
      ${btn('anim:copy', 'copy', 'Копировать ключ · ' + shortcut('⌘C'), 'icon', '', 15)}
      ${btn('anim:delete', 'trash', 'Удалить ключ · Delete / Backspace', 'icon', '', 15)}
    </div>
  </div>`
}
function mountTimelineResize(panel) {
  const grip = panel.querySelector('.timeline-resize')
  const main = panel.parentElement
  const resize = (height) => {
    const available = main.clientHeight
    const min = Math.min(174, available * 0.42)
    const max = Math.max(min, Math.min(available * 0.72, available - 130))
    main.style.setProperty('--timeline-height', `${clamp(height, min, max)}px`)
    grip.setAttribute('aria-valuemin', Math.round(min))
    grip.setAttribute('aria-valuemax', Math.round(max))
    grip.setAttribute('aria-valuenow', Math.round(panel.clientHeight))
  }
  let drag
  grip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    drag = { top: event.clientY, height: panel.getBoundingClientRect().height }
    grip.setPointerCapture(event.pointerId)
  })
  grip.addEventListener('pointermove', (event) => {
    if (drag) {
      event.preventDefault()
      resize(drag.height + drag.top - event.clientY)
    }
  })
  grip.addEventListener('lostpointercapture', () => (drag = null))
  function reset() {
    main.style.removeProperty('--timeline-height')
    resize(panel.getBoundingClientRect().height)
    main.style.removeProperty('--timeline-height')
  }
  grip.addEventListener('dblclick', reset)
  grip.addEventListener('keydown', (event) => {
    const current = panel.getBoundingClientRect().height
    if (event.key === 'ArrowUp') resize(current + 24)
    else if (event.key === 'ArrowDown') resize(current - 24)
    else if (event.key === 'Home') resize(0)
    else if (event.key === 'End') resize(main.clientHeight)
    else return
    event.preventDefault()
    event.stopPropagation()
  })
  new ResizeObserver(() => grip.setAttribute('aria-valuenow', Math.round(panel.clientHeight))).observe(panel)
}
function updateTimelineRuler() {
  const axis = $('#animationAxis')
  const width = axis.clientWidth
  if (!width || !timelineScale) return
  const requested = (65 * timelineScale) / width
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, requested)))
  const step = ([1, 2, 5, 10].find((factor) => factor * magnitude >= requested) || 1) * magnitude
  const ticks = []
  for (let time = 0; time < timelineScale; time += step)
    if (!time || ((timelineScale - time) / timelineScale) * width >= 55) ticks.push(time)
  if (width >= 100) ticks.push(timelineScale)
  $('#animationTicks').innerHTML = ticks
    .map(
      (time) =>
        `<span class="timeline-tick${time === timelineScale ? ' end' : ''}" style="left:${(time / timelineScale) * 100}%"><span>${animationTimeLabel(time)}</span></span>`,
    )
    .join('')
  axis.closest('#animationTimeline').style.setProperty('--tick-step', `${(step / timelineScale) * 100}%`)
}
function setTimelineZoom(level, clientX) {
  const viewport = $('.timeline-body'),
    axis = $('#animationAxis'),
    box = axis.getBoundingClientRect(),
    view = viewport.getBoundingClientRect(),
    boundary = view.left + $('#animationTrackCount').offsetWidth,
    playhead = box.left + (animationTime / timelineScale) * box.width
  const anchor =
    clientX ?? (playhead >= boundary && playhead <= view.right ? playhead : (boundary + view.right) / 2)
  const fraction = box.width ? clamp((anchor - box.left) / box.width, 0, 1) : 0
  timelineZoom = clamp(level, 0, timelineZoomLevels.length - 1)
  const zoom = timelineZoomLevels[timelineZoom]
  axis.closest('#animationTimeline').style.setProperty('--timeline-zoom', zoom)
  $('#animationZoom').textContent = Math.round(100 * zoom) + '%'
  $('[data-c="anim:zoomOut"]').disabled = !timelineZoom
  $('[data-c="anim:zoomIn"]').disabled = timelineZoom === timelineZoomLevels.length - 1
  const next = axis.getBoundingClientRect()
  viewport.scrollLeft = zoom === 1 ? 0 : viewport.scrollLeft + next.left + fraction * next.width - anchor
  updateTimelineRuler()
}
function mountTimelineTracks(tracks) {
  let drag,
    skipClick = false
  tracks.addEventListener('click', (event) => {
    if (skipClick) return
    const row = event.target.closest('[data-anim-layer]')
    if (!row) return
    const { animLayer } = row.dataset,
      marker = event.target.closest('[data-anim-key]')
    if (sel.length !== 1 || sel[0] !== animLayer) select([animLayer], true, !!marker)
    if (marker) {
      const time = Number(marker.dataset.animKey)
      const before = timelineSelection()
      const same = (entry) => entry.id === animLayer && entry.time === time
      selectedTimelineKeys = event.shiftKey
        ? before.some(same)
          ? before.filter((entry) => !same(entry))
          : [...before, { id: animLayer, time }]
        : [{ id: animLayer, time }]
      const next = selectedTimelineKeys.some(same) ? time : selectedTimelineKeys.at(-1)?.time
      seekAnimation(next ?? time, true, true)
      focusTimelineKey()
    } else {
      const rail = event.target.closest('.timeline-track')
      if (!rail) return
      const { left, width } = rail.getBoundingClientRect()
      if (width) seekAnimation(Math.round(((event.clientX - left) / width) * timelineScale), false)
    }
  })
  tracks.addEventListener('pointerdown', (event) => {
    const marker = event.target.closest('[data-anim-key]')
    if (event.button !== 0 || !marker) return
    const id = marker.closest('[data-anim-layer]').dataset.animLayer
    if (index.get(id)?.locked) return
    const width = marker.parentElement.getBoundingClientRect().width
    if (!width) return
    const original = Number(marker.dataset.animKey)
    const keys = timelineSelection()
    const group = keys.some((entry) => entry.id === id && entry.time === original)
      ? keys
      : [{ id, time: original }]
    drag = {
      id,
      marker,
      width,
      original,
      x: event.clientX,
      keys: group
        .filter((entry) => !index.get(entry.id)?.locked)
        .map((entry) => ({
          ...entry,
          marker: tracks.querySelector(`[data-anim-layer="${entry.id}"] [data-anim-key="${entry.time}"]`),
        })),
    }
  })
  tracks.addEventListener('pointermove', (event) => {
    if (!drag || (drag.delta == null && Math.abs(event.clientX - drag.x) < 3)) return
    if (drag.delta == null) {
      tracks.setPointerCapture(event.pointerId)
      animationPlaying = false
    }
    const step = event.shiftKey ? 100 : 1
    const delta =
      Math.round((drag.original + ((event.clientX - drag.x) / drag.width) * timelineScale) / step) * step -
      drag.original
    drag.delta = clamp(
      delta,
      -Math.min(...drag.keys.map((key) => key.time)),
      timelineScale - Math.max(...drag.keys.map((key) => key.time)),
    )
    for (const key of drag.keys)
      if (key.marker) key.marker.style.left = `${((key.time + drag.delta) / timelineScale) * 100}%`
    $('#animationTimeline').style.setProperty('--playhead', drag.marker.style.left)
  })
  function endDrag(event) {
    if (!drag) return
    const { id, original, delta, keys } = drag
    drag = null
    if (delta == null) return
    for (const key of keys) if (key.marker) key.marker.style.left = `${(key.time / timelineScale) * 100}%`
    updateAnimationReadout()
    if (event.type !== 'pointerup') return
    skipClick = true
    setTimeout(() => (skipClick = false), 0)
    select([id], true, true)
    selectedTimelineKeys = keys.map(({ id, time }) => ({ id, time }))
    seekAnimation(original, true, true)
    moveTimelineKeys(delta, selectedTimelineKeys).then(focusTimelineKey)
  }
  tracks.addEventListener('pointerup', endDrag)
  tracks.addEventListener('lostpointercapture', endDrag)
  tracks.addEventListener('pointerleave', () => {
    if (drag?.delta == null) drag = null
  })
}
function focusTimelineKey() {
  $('.timeline-marker.current')?.focus({ preventScroll: true })
}
async function moveTimelineKeys(delta, keys = timelineSelection()) {
  if (!delta || !keys.length) return
  const ops = timelineKeyEdits((key) => [{ ...key, time: key.time + delta }], keys)
  if (
    ops.some(({ props }) =>
      props.keyframes.some((key, index, list) => index > 0 && key.time === list[index - 1].time),
    )
  ) {
    $('#animationKeyTime').value = animationTime
    return toast('В этой позиции уже есть ключ')
  }
  if (await edit(ops, 'Переместить ключи')) {
    selectedTimelineKeys = keys.map(({ id, time }) => ({ id, time: time + delta }))
    seekAnimation(animationTime + delta, true, true)
  }
}
function changeTimelineEasing(easing, curve) {
  return edit(
    timelineKeyEdits((key) => {
      const next = { ...key, easing }
      if (easing === 'bezier') next.curve = curve || key.curve || defaultCurve
      else delete next.curve
      return [next]
    }),
    'Сглаживание ключей',
  )
}
function mountAnimationPanel(panel) {
  panel.innerHTML = timelinePanelMarkup()
  mountTimelineResize(panel)
  mountTimelineTracks($('#animationTracks'))
  new ResizeObserver(updateTimelineRuler).observe($('#animationAxis'))
  const viewport = panel.querySelector('.timeline-body')
  viewport.addEventListener(
    'wheel',
    (event) => {
      if (!cmdKey(event) || !event.deltaY) return
      event.preventDefault()
      setTimelineZoom(timelineZoom - Math.sign(event.deltaY), event.clientX)
    },
    { passive: false },
  )
  panel.addEventListener('keydown', (event) => {
    const input = event.target.matches('input:not([type="range"]), select')
    if (input || event.isComposing) return
    let command
    if (event.code === 'Space' && !event.target.matches('button')) command = 'play'
    else if (event.key === 'Delete' || event.key === 'Backspace') command = 'delete'
    else if (cmdKey(event) && event.code === 'KeyC') command = 'copy'
    else if (cmdKey(event) && event.code === 'KeyV') command = 'paste'
    if (!command) return
    event.preventDefault()
    event.stopPropagation()
    animationCommand(command)
  })
  const scrub = $('#animationScrub')
  const seekFromPointer = (event) => {
    const { left, width } = scrub.getBoundingClientRect()
    if (width) seekAnimation(Math.round(((event.clientX - left) / width) * timelineScale), false)
  }
  scrub.addEventListener('input', () => seekAnimation(Number(scrub.value)))
  scrub.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    scrub.focus({ preventScroll: true })
    scrub.setPointerCapture(event.pointerId)
    seekFromPointer(event)
  })
  scrub.addEventListener('pointermove', (event) => {
    if (scrub.hasPointerCapture(event.pointerId)) seekFromPointer(event)
  })
  $('#animationTime').addEventListener('change', (event) => seekAnimation(Number(event.target.value)))
  $('#animationDuration').addEventListener('change', async (event) => {
    const value = clamp(Number(event.target.value) || 100, 100, 60000)
    if (items.some(({ n }) => n.keyframes?.at(-1)?.time > value)) {
      event.target.value = animationDuration()
      return toast('За пределами этой длительности ещё есть ключи')
    }
    if (!(await edit([update(page.id, { animationDuration: value })], 'Длительность анимации')))
      event.target.value = animationDuration()
  })
  $('#animationKeyTime').addEventListener('change', (event) => {
    const keys = timelineSelection()
    if (keys.length !== 1 || index.get(keys[0].id)?.locked) return
    moveTimelineKeys(clamp(Number(event.target.value) || 0, 0, animationDuration()) - keys[0].time, keys)
  })
  $('#animationEasing').addEventListener('change', (event) => {
    if (event.target.value === 'bezier') {
      updateAnimationReadout()
      return animationCurveDialog()
    }
    return changeTimelineEasing(event.target.value)
  })
  setTimelineZoom(timelineZoom)
}
let timelineTracksMarkup = '',
  timelineScale = 0
function animationPanel() {
  const panel = $('#animationTimeline')
  const visible = animationOpen && !homeActive && !!page
  panel.hidden = !visible
  document.body.classList.toggle('timeline-open', visible)
  $('#head [data-c="anim:toggle"]')?.setAttribute('aria-pressed', String(visible))
  if (!visible) return
  if (!panel.firstElementChild) mountAnimationPanel(panel)
  const duration = animationDuration()
  if (timelineScale !== duration) {
    timelineScale = duration
    animationTime = Math.min(animationTime, duration)
    for (const id of ['animationScrub', 'animationTime', 'animationKeyTime']) $('#' + id).max = duration
    $('#animationDuration').value = duration
    updateTimelineRuler()
  }
  const tracks = animationTracks()
  $('#animationTrackCount').textContent = tracks.length ? `Слои · ${tracks.length}` : 'Слои'
  const markup =
    tracks
      .map(({ n, p }) => {
        const name = n.name || types[n.type]
        const detail = p !== page ? p.name : ''
        return `<div class="timeline-row timeline-grid${sel.includes(n.id) ? ' selected' : ''}" data-anim-layer="${esc(n.id)}">
      <button class="timeline-layer" type="button" title="${esc(detail ? `${detail} / ${name}` : name)}" aria-pressed="${sel.includes(n.id)}">
        ${ico(icons[n.type] || 'layers', 14)}<span class="ell">${esc(name)}</span>${detail ? `<span class="dim ell timeline-parent">${esc(detail)}</span>` : ''}
      </button>
      <div class="timeline-lane"><div class="timeline-track"><span class="timeline-playhead" aria-hidden="true"></span>${(
        n.keyframes || []
      )
        .map(
          (key) =>
            `<button type="button" class="timeline-marker" data-anim-key="${key.time}" style="left:${(key.time / duration) * 100}%" aria-label="${esc(name)} · ${key.time} мс" title="${key.time} мс · Shift при перетаскивании — шаг 100 мс"></button>`,
        )
        .join('')}</div></div>
    </div>`
      })
      .join('') || '<p class="timeline-empty">Выберите слой на холсте или в дереве, чтобы добавить ключ.</p>'
  if (markup !== timelineTracksMarkup) {
    $('#animationTracks').innerHTML = markup
    timelineTracksMarkup = markup
  }
  updateAnimationReadout()
}
function updateAnimationReadout() {
  document.body.classList.toggle('animation-playing', animationPlaying)
  const panel = $('#animationTimeline')
  if (panel.hidden || !panel.firstElementChild) return
  const duration = timelineScale
  $('#animationScrub').value = animationTime
  if (document.activeElement?.id !== 'animationTime')
    $('#animationTime').value = animationPlaying ? Math.round(animationTime) : animationTime
  panel.style.setProperty('--playhead', `${clamp(animationTime / duration, 0, 1) * 100}%`)
  const play = $('#animationPlay')
  const label = animationPlaying ? 'Пауза' : 'Воспроизвести'
  if (play.getAttribute('aria-label') !== label) {
    play.setAttribute('aria-label', label)
    play.title = label
    play.innerHTML = animationPlaying
      ? '<span class="timeline-pause" aria-hidden="true"></span>'
      : ico('play', 16)
  }
  const n = obj(sel[0])
  const keys = animationPlaying ? [] : timelineSelection()
  const labelText = sel.length > 1 ? `Выбрано слоёв: ${sel.length}` : (n?.name ?? '')
  $('#animationSelected').textContent = labelText
  panel.querySelector('[data-c="anim:key"]').disabled =
    animationPlaying || !n || !chosen().some((layer) => !index.get(layer.id)?.locked)
  $('[data-c="anim:loop"]').setAttribute('aria-pressed', String(animationLoop))
  $('[data-c="anim:paste"]').disabled =
    !keyClipboard || animationPlaying || !chosen().some((layer) => !index.get(layer.id)?.locked)
  $('#animationKeyEditor').hidden = !keys.length
  $('#animationKeyCount').hidden = keys.length < 2
  $('#animationKeyCount').textContent = `Ключи · ${keys.length}`
  const keyTime = $('#animationKeyTime')
  keyTime.parentElement.hidden = keys.length !== 1
  const editable = keys.some(({ id }) => !index.get(id)?.locked)
  const values = keys.map(({ id, time }) => obj(id).keyframes.find((key) => key.time === time))
  for (const control of $('#animationKeyEditor').querySelectorAll(
    'input, select, [data-c="anim:delete"], [data-c="anim:curve"]',
  ))
    control.disabled = !editable
  $('[data-c="anim:copy"]').disabled = keys.length !== 1
  if (keys.length) {
    if (document.activeElement !== keyTime) keyTime.value = values[0].time
    const easing = values[0].easing || 'linear'
    $('#animationEasing').value = values.every((key) => (key.easing || 'linear') === easing) ? easing : ''
  }
  const markers = new Set(
    keys
      .map(({ id, time }) => panel.querySelector(`[data-anim-layer="${id}"] [data-anim-key="${time}"]`))
      .filter(Boolean),
  )
  for (const previous of panel.querySelectorAll('.timeline-marker.current')) {
    if (markers.has(previous)) continue
    previous.classList.remove('current')
    previous.removeAttribute('aria-current')
  }
  for (const marker of markers) {
    marker.classList.add('current')
    marker.setAttribute('aria-current', 'true')
  }
}

async function sampleCanvas() {
  if (!animationOpen || homeActive || !doc) return
  if (sampleBusy) {
    sampleAgain = true
    return
  }
  const file = doc.id,
    pg = page.id,
    generation = animationGeneration,
    time = animationTime,
    revision = state.rev
  sampleBusy = true
  try {
    const sampled = await rpc('sample', { file, id: pg, time })
    if (
      animationOpen &&
      !homeActive &&
      file === doc.id &&
      pg === page.id &&
      generation === animationGeneration &&
      revision === state.rev &&
      !drag?.keying &&
      (animationPlaying || time === animationTime)
    ) {
      world.innerHTML = sampled.scene
      loadImages(world)
      animationPoses = sampled.poses
      animationSample = { file, page: pg, rev: revision, time }
      if (!animationPlaying) {
        properties()
        overlay()
      }
    }
  } catch (error) {
    animationPlaying = false
    toast(error.message, 4000)
  } finally {
    sampleBusy = false
    if (sampleAgain) {
      sampleAgain = false
      if (!animationPlaying) sampleCanvas()
    }
  }
}
function revealAnimationTime() {
  if (!timelineZoom) return
  const viewport = $('.timeline-body'),
    axis = $('#animationAxis').getBoundingClientRect(),
    view = viewport.getBoundingClientRect()
  const x = axis.left + (animationTime / timelineScale) * axis.width
  const left = view.left + $('#animationTrackCount').offsetWidth + 16,
    right = view.right - 16
  if (x < left) viewport.scrollLeft += x - left
  if (x > right) viewport.scrollLeft += x - right
}
function seekAnimation(time, reveal = true, preserveKeys = false) {
  if (!preserveKeys) selectedTimelineKeys = null
  animationTime = clamp(Number(time) || 0, 0, animationDuration())
  animationPlaying = false
  overlay()
  updateAnimationReadout()
  if (reveal) revealAnimationTime()
  sampleCanvas()
}
async function playAnimation() {
  if (animationPlaying) return seekAnimation(Math.round(animationTime))
  animationPlaying = true
  selectedTimelineKeys = null
  const generation = ++animationGeneration,
    duration = animationDuration()
  if (animationTime >= duration) animationTime = 0
  const started = performance.now() - animationTime
  animationPanel()

  while (animationPlaying && animationOpen && generation === animationGeneration) {
    const elapsed = performance.now() - started
    animationTime = animationLoop ? elapsed % duration : Math.min(duration, elapsed)
    updateAnimationReadout()
    revealAnimationTime()
    await sampleCanvas()
    if (animationTime >= duration) break
    await new Promise((resolve) => requestAnimationFrame(resolve))
  }
  if (generation !== animationGeneration) return
  animationPlaying = false
  if (animationOpen) {
    animationPanel()
    properties()
    overlay()
  }
}
function animationKeyOps(nodes, values, easing, curve) {
  return nodes.map((n) => {
    const keys = clone(n.keyframes || [])
    const input =
      values ||
      Object.fromEntries(
        animatedProperties
          .filter((k) => n[k] != null)
          .map((k) => [k, (animationPoses[n.id] || n)[k] ?? n[k]]),
      )
    // Capture a baseline for each newly animated property, preserving the base layer.
    let zero = keys.find((k) => k.time === 0)
    if (animationTime > 0) {
      for (const k of Object.keys(input)) {
        if (keys.some((key) => key.values[k] != null)) continue
        if (!zero) {
          zero = { time: 0, values: {}, easing: 'linear' }
          keys.push(zero)
        }
        zero.values[k] =
          n[k] ?? (['opacity', 'fillOpacity'].includes(k) ? 1 : ['fill', 'stroke'].includes(k) ? 'none' : 0)
      }
    }
    let key = keys.find((k) => k.time === animationTime)
    if (!key) {
      key = { time: animationTime, values: {}, easing: 'linear' }
      keys.push(key)
    }
    Object.assign(key.values, input)
    if (easing) {
      key.easing = easing
      if (easing === 'bezier') key.curve = curve || defaultCurve
      else delete key.curve
    }
    keys.sort((a, b) => a.time - b.time)
    return update(n.id, { keyframes: keys })
  })
}
function keyframePatch(props) {
  if (
    !animationOpen ||
    animationPlaying ||
    (!animationTime && !chosen().some((layer) => timelineKey(layer))) ||
    !Object.keys(props).some((k) => animatedProperties.includes(k))
  )
    return null
  const values = Object.fromEntries(
    Object.entries(props).filter(([k, v]) => animatedProperties.includes(k) && v != null),
  )
  const other = Object.fromEntries(Object.entries(props).filter(([k]) => !animatedProperties.includes(k)))
  const nodes = chosen().filter((n) => !index.get(n.id).locked)
  return edit(
    [
      ...animationKeyOps(nodes, values),
      ...nodes.filter(() => Object.keys(other).length).map((n) => update(n.id, other)),
    ],
    'Ключ анимации',
  )
}
function resetAnimation() {
  animationPlaying = false
  animationTime = 0
  animationPoses = {}
  animationSample = null
  selectedTimelineKeys = null
  animationGeneration++
  document.body.classList.remove('animation-playing', 'timeline-open')
  $('#animationTimeline').hidden = true
}
async function animationCommand(command) {
  if (command === 'toggle' || command === 'close') {
    const opened = animationOpen
    resetAnimation()
    animationOpen = command === 'toggle' && !opened
    if (!animationOpen) {
      const current = doc.id
      const restored = await rpc('load', { file: current })
      if (doc.id !== current || animationOpen) return
      world.innerHTML = restored.scene
      loadImages(world)
      properties()
    }
    animationPanel()
    if (animationOpen) sampleCanvas()
  }
  if (command === 'start') return seekAnimation(0)
  if (command === 'play') return playAnimation()
  if (command === 'loop') {
    animationLoop = !animationLoop
    updateAnimationReadout()
    return
  }
  if (command === 'zoomIn') return setTimelineZoom(timelineZoom + 1)
  if (command === 'zoomOut') return setTimelineZoom(timelineZoom - 1)
  if (command === 'fit') return setTimelineZoom(0)
  if (command === 'copy') {
    const keys = timelineSelection()
    if (keys.length !== 1 || animationPlaying) return
    const key = obj(keys[0].id).keyframes.find((key) => key.time === keys[0].time)
    keyClipboard = clone(key)
    updateAnimationReadout()
    return toast('Ключ скопирован')
  }
  if (command === 'paste') {
    if (!keyClipboard || animationPlaying) return
    const nodes = chosen().filter((layer) => !index.get(layer.id)?.locked)
    return edit(
      animationKeyOps(nodes, keyClipboard.values, keyClipboard.easing || 'linear', keyClipboard.curve),
      'Вставить ключ',
    )
  }
  if (command === 'key') {
    if (animationPlaying) return
    if (!sel.length) return toast('Выберите слой')
    return edit(animationKeyOps(chosen().filter((layer) => !index.get(layer.id)?.locked)), 'Ключ анимации')
  }
  if (command === 'curve') return animationCurveDialog()
  if (command === 'curveSave') {
    const curve = [...document.querySelectorAll('[data-curve]')].map((input) =>
      clamp(Number(input.value) || 0, 0, 1),
    )
    closeModal()
    return changeTimelineEasing('bezier', curve)
  }
  if (command === 'delete' && !animationPlaying) {
    const ops = timelineKeyEdits(() => [])
    if (await edit(ops, 'Удалить ключи')) {
      selectedTimelineKeys = null
      updateAnimationReadout()
    }
    return
  }
  if (command === 'export') return animationExportDialog()
  if (command === 'save') {
    const frame = $('#animationFrame').value,
      format = $('#animationFormat').value
    const fps = Number($('#animationFPS').value),
      scale = Number($('#animationScale').value),
      duration = Number($('#animationLength').value)
    dialog(
      'Экспорт анимации',
      '<p role="status">Выберите файл для сохранения. Кодирование может занять некоторое время.</p>',
    )
    try {
      const path = await rpc('save_animation', { file: doc.id, id: frame, format, fps, scale, duration })
      closeModal()
      if (path) toast('Анимация сохранена', 4000)
    } catch (error) {
      dialog('Экспорт не завершён', `<p role="alert">${esc(error.message)}</p>`)
    }
  }
}
function animationCurveDialog() {
  const keys = timelineSelection()
  if (!keys.some(({ id }) => !index.get(id)?.locked)) return
  const curve = obj(keys[0].id).keyframes.find((key) => key.time === keys[0].time)?.curve || defaultCurve
  dialog(
    'Кривая перехода',
    `<div class="stack">
      <svg id="timelineCurve" viewBox="0 0 240 180" role="img" aria-label="График сглаживания">
        <path class="curve-grid" d="M24 24H216V156H24Z M72 24V156 M120 24V156 M168 24V156 M24 68H216 M24 112H216"/>
        <path id="curveGuides" class="curve-guides"/><path id="curvePath" class="curve-path"/>
        <circle data-curve-point="0" r="7"/><circle data-curve-point="1" r="7"/>
      </svg>
      <div class="curve-inputs">${['X₁', 'Y₁', 'X₂', 'Y₂']
        .map(
          (name, i) =>
            `<label class="control"><span>${name}</span><input aria-label="${name}" data-curve="${i}" value="${curve[i]}" type="number" min="0" max="1" step="0.01"></label>`,
        )
        .join('')}</div>
    </div><div class="actions">${btn('close', '', 'Отмена', '', 'Отмена')}${btn('anim:curveSave', 'check', 'Применить кривую', 'primary', 'Применить')}</div>`,
  )
  const svg = $('#timelineCurve'),
    inputs = [...document.querySelectorAll('[data-curve]')]
  const handles = [...svg.querySelectorAll('[data-curve-point]')]
  function draw() {
    const [x1, y1, x2, y2] = inputs.map((input) => clamp(Number(input.value) || 0, 0, 1))
    const [a, b, c, d] = [24 + 192 * x1, 156 - 132 * y1, 24 + 192 * x2, 156 - 132 * y2]
    $('#curvePath').setAttribute('d', `M24 156C${a} ${b} ${c} ${d} 216 24`)
    $('#curveGuides').setAttribute('d', `M24 156L${a} ${b} M216 24L${c} ${d}`)
    for (const [i, x, y] of [
      [0, a, b],
      [1, c, d],
    ]) {
      handles[i].setAttribute('cx', x)
      handles[i].setAttribute('cy', y)
    }
  }
  for (const input of inputs) input.addEventListener('input', draw)
  let point = null
  svg.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.target.matches('[data-curve-point]')) return
    point = Number(event.target.dataset.curvePoint)
    svg.setPointerCapture(event.pointerId)
  })
  svg.addEventListener('pointermove', (event) => {
    if (point == null) return
    const pixel = svg.createSVGPoint()
    pixel.x = event.clientX
    pixel.y = event.clientY
    const position = pixel.matrixTransform(svg.getScreenCTM().inverse())
    inputs[point * 2].value = clamp((position.x - 24) / 192, 0, 1).toFixed(2)
    inputs[point * 2 + 1].value = clamp((156 - position.y) / 132, 0, 1).toFixed(2)
    draw()
  })
  svg.addEventListener('lostpointercapture', () => (point = null))
  draw()
}
function animationExportDialog() {
  const candidates = page.children.filter((n) => n.type === 'frame' || n.type === 'component')
  if (!candidates.length) return toast('Для экспорта нужен фрейм')
  let selected = one()
  while (selected && !candidates.includes(obj(selected.id))) selected = parent(selected.id)
  selected = selected || candidates[0]
  dialog(
    'Экспорт анимации',
    `<div class="stack"><label>Фрейм<select id="animationFrame">${candidates.map((n) => `<option value="${n.id}" ${selected.id === n.id ? 'selected' : ''}>${esc(n.name)}</option>`).join('')}</select></label>
    <div class="animation-export-grid"><label>Формат<select id="animationFormat"><option value="gif">GIF</option><option value="mp4">MP4</option></select></label><label>FPS<select id="animationFPS"><option>15</option><option selected>30</option><option>60</option></select></label>
    <label>Масштаб<select id="animationScale"><option value="0.5">50%</option><option value="1" selected>100%</option><option value="2">200%</option></select></label><label>Длительность, мс<input id="animationLength" class="textinput" type="number" min="100" max="60000" value="${Math.max(animationDuration(selected), page.animationDuration || 1000)}"></label></div>
    ${!cfg.mp4 ? '<p class="dim small">Для MP4 нужен FFmpeg в PATH. GIF работает без установки дополнительных программ.</p>' : ''}
    <div class="actions">${btn('close', '', 'Отмена', '', 'Отмена')}${btn('anim:save', 'download', 'Сохранить', 'primary', 'Сохранить')}</div></div>`,
  )
}
function paintPrototype(view, markup) {
  view.innerHTML = markup
    .replaceAll('id="', 'id="preview-')
    .replaceAll('url(#', 'url(#preview-')
    .replaceAll('xlink:href="#', 'xlink:href="#preview-')
  loadImages(view)
  for (const g of view.querySelectorAll('[data-node]')) if (obj(g.dataset.node)?.to) g.dataset.link = 'true'
}
async function runPrototypeMotion(view, frame, source, options, generation) {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const mode = options?.transition || 'instant',
    duration = options?.transitionDuration ?? 300,
    easing = options?.transitionEasing || 'ease-out'
  if (!reduced && source && duration > 0) {
    if (mode === 'smart') {
      const start = performance.now()
      while (generation === prototypeGeneration && view.isConnected) {
        const progress = Math.min(1, (performance.now() - start) / duration)
        const sampled = await rpc('sample', { file: doc.id, id: frame.id, from: source.id, progress, easing })
        if (generation !== prototypeGeneration || !view.isConnected) return
        paintPrototype(view, sampled.scene)
        if (progress >= 1) break
        await new Promise((r) => requestAnimationFrame(r))
      }
    } else if (['fade', 'slide'].includes(mode) && view.animate) {
      const direction = options?.transitionDirection || 'right'
      const transforms = {
        right: 'translateX(64px)',
        left: 'translateX(-64px)',
        up: 'translateY(-64px)',
        down: 'translateY(64px)',
      }
      const transition = view.animate(
        [
          { opacity: 0, transform: mode === 'slide' ? transforms[direction] : 'none' },
          { opacity: 1, transform: 'none' },
        ],
        { duration, easing: easing === 'step' ? 'steps(1,end)' : easing },
      )
      try {
        await transition.finished
      } catch {}
    }
  }
  if (reduced || !walk(frame).some((n) => n.keyframes?.length)) return
  const started = performance.now(),
    length = animationDuration(frame)
  while (generation === prototypeGeneration && view.isConnected) {
    let time = performance.now() - started
    if (frame.animationLoop) time %= length
    else time = Math.min(time, length)
    const sampled = await rpc('sample', { file: doc.id, id: frame.id, time })
    if (generation !== prototypeGeneration || !view.isConnected) return
    paintPrototype(view, sampled.scene)
    if (!frame.animationLoop && time >= length) break
    await new Promise((r) => requestAnimationFrame(r))
  }
}
