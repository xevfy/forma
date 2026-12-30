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
let animationTime = 0,
  animationOpen = false,
  animationPlaying = false,
  animationLoop = false,
  keyClipboard = null
const timelineZoomLevels = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32]
let timelineZoom = 0
let animationPoses = {},
  animationGeneration = 0,
  sampleBusy = false,
  sampleAgain = false
let prototypeGeneration = 0

function animatedSelection() {
  const layer = obj(sel[0])
  return layer && animationOpen ? { ...layer, ...animationPoses[layer.id] } : layer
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
      <label class="timeline-time"><input id="animationKeyTime" type="number" min="0" step="1" aria-label="Время выбранного ключа"><span>мс</span></label>
      <select id="animationEasing" aria-label="Сглаживание ключа">${easingChoices.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>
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
    if (sel.length !== 1 || sel[0] !== animLayer) select([animLayer])
    if (marker) {
      seekAnimation(Number(marker.dataset.animKey))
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
    if (width) drag = { id, marker, width, x: event.clientX, original: Number(marker.dataset.animKey) }
  })
  tracks.addEventListener('pointermove', (event) => {
    if (!drag || (drag.time == null && Math.abs(event.clientX - drag.x) < 3)) return
    if (drag.time == null) {
      tracks.setPointerCapture(event.pointerId)
      animationPlaying = false
    }
    const step = event.shiftKey ? 100 : 1
    drag.time = clamp(
      Math.round((drag.original + ((event.clientX - drag.x) / drag.width) * timelineScale) / step) * step,
      0,
      timelineScale,
    )
    drag.marker.style.left = `${(drag.time / timelineScale) * 100}%`
    $('#animationTimeline').style.setProperty('--playhead', drag.marker.style.left)
  })
  function endDrag(event) {
    if (!drag) return
    const { id, original, time, marker } = drag
    drag = null
    if (time == null) return
    marker.style.left = `${(original / timelineScale) * 100}%`
    updateAnimationReadout()
    if (event.type !== 'pointerup') return
    skipClick = true
    setTimeout(() => (skipClick = false), 0)
    select([id])
    seekAnimation(original)
    if (time !== original) moveAnimationKey(time).then(focusTimelineKey)
    else focusTimelineKey()
  }
  tracks.addEventListener('pointerup', endDrag)
  tracks.addEventListener('lostpointercapture', endDrag)
  tracks.addEventListener('pointerleave', () => {
    if (drag?.time == null) drag = null
  })
}
function focusTimelineKey() {
  $('.timeline-marker.current')?.focus({ preventScroll: true })
}
async function moveAnimationKey(time) {
  const layer = obj(sel[0]),
    current = timelineKey(layer)
  if (!current || sel.length !== 1 || index.get(layer.id)?.locked || time === current.time) return
  if (layer.keyframes.some((key) => key.time === time)) {
    $('#animationKeyTime').value = current.time
    return toast('В этой позиции уже есть ключ')
  }
  const keyframes = layer.keyframes
    .map((key) => (key === current ? { ...key, time } : key))
    .sort((a, b) => a.time - b.time)
  if (await edit([update(layer.id, { keyframes })], 'Переместить ключ')) seekAnimation(time)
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
  $('#animationKeyTime').addEventListener('change', (event) =>
    moveAnimationKey(clamp(Math.round(Number(event.target.value) || 0), 0, animationDuration())),
  )
  $('#animationEasing').addEventListener('change', async (event) => {
    const layer = obj(sel[0]),
      current = timelineKey(layer)
    if (!current || index.get(layer.id)?.locked) return
    const keyframes = layer.keyframes.map((key) =>
      key === current ? { ...key, easing: event.target.value } : key,
    )
    await edit([update(layer.id, { keyframes })], 'Сглаживание ключа')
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
  const n = obj(sel[0]),
    current = timelineKey(n)
  const labelText = sel.length > 1 ? `Выбрано слоёв: ${sel.length}` : (n?.name ?? '')
  $('#animationSelected').textContent = labelText
  panel.querySelector('[data-c="anim:key"]').disabled =
    animationPlaying || !n || !chosen().some((layer) => !index.get(layer.id)?.locked)
  const editable = n && !index.get(n.id)?.locked
  $('[data-c="anim:loop"]').setAttribute('aria-pressed', String(animationLoop))
  $('[data-c="anim:paste"]').disabled =
    !keyClipboard || animationPlaying || !chosen().some((layer) => !index.get(layer.id)?.locked)
  $('#animationKeyEditor').hidden = !current || animationPlaying || sel.length !== 1
  for (const control of $('#animationKeyEditor').querySelectorAll('input, select, [data-c="anim:delete"]'))
    control.disabled = !editable
  if (current && !$('#animationKeyEditor').hidden) {
    if (document.activeElement?.id !== 'animationKeyTime') $('#animationKeyTime').value = current.time
    $('#animationEasing').value = current.easing || 'linear'
  }
  const marker =
    current && panel.querySelector('.timeline-row.selected [data-anim-key="' + current.time + '"]')
  const previous = panel.querySelector('.timeline-marker.current')
  if (marker !== previous) {
    previous?.classList.remove('current')
    previous?.removeAttribute('aria-current')
    marker?.classList.add('current')
    marker?.setAttribute('aria-current', 'true')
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
      (animationPlaying || time === animationTime)
    ) {
      world.innerHTML = sampled.scene
      loadImages(world)
      animationPoses = sampled.poses
      if (!animationPlaying) properties()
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
function seekAnimation(time, reveal = true) {
  animationTime = clamp(Number(time) || 0, 0, animationDuration())
  animationPlaying = false
  document.body.classList.toggle('animation-scrubbing', animationTime > 0)
  updateAnimationReadout()
  if (reveal) revealAnimationTime()
  sampleCanvas()
}
async function playAnimation() {
  if (animationPlaying) return seekAnimation(Math.round(animationTime))
  animationPlaying = true
  const generation = ++animationGeneration,
    duration = animationDuration()
  if (animationTime >= duration) animationTime = 0
  const started = performance.now() - animationTime
  animationPanel()
  document.body.classList.add('animation-scrubbing')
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
  }
}
function animationKeyOps(nodes, values, easing) {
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
    if (easing) key.easing = easing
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
  animationGeneration++
  document.body.classList.remove('animation-scrubbing', 'timeline-open')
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
    const key = sel.length === 1 && timelineKey(obj(sel[0]))
    if (!key || animationPlaying) return
    keyClipboard = clone(key)
    updateAnimationReadout()
    return toast('Ключ скопирован')
  }
  if (command === 'paste') {
    if (!keyClipboard || animationPlaying) return
    const nodes = chosen().filter((layer) => !index.get(layer.id)?.locked)
    return edit(animationKeyOps(nodes, keyClipboard.values, keyClipboard.easing || 'linear'), 'Вставить ключ')
  }
  if (command === 'key') {
    if (animationPlaying) return
    if (!sel.length) return toast('Выберите слой')
    return edit(animationKeyOps(chosen().filter((layer) => !index.get(layer.id)?.locked)), 'Ключ анимации')
  }
  if (command === 'delete') {
    const layer = obj(sel[0])
    const key = timelineKey(layer)
    if (!key || sel.length !== 1 || animationPlaying || index.get(layer.id)?.locked) return
    return edit(
      [update(layer.id, { keyframes: layer.keyframes.filter((item) => item !== key) })],
      'Удалить ключ',
    )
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
