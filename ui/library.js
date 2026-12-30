// Open tabs contain view state only. The database is the sole source of layer data.
let workspace = { tabs: [], views: {}, home: false },
  homeActive = false,
  switching = false,
  saveTimer = 0
const systemAppearance = window.matchMedia?.('(prefers-color-scheme: dark)')
let appearanceRevision = 0
function renderAppearance(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  if (doc) properties()
}
async function applyAppearance() {
  const revision = ++appearanceRevision
  const mode = ['light', 'dark'].includes(workspace.theme) ? workspace.theme : 'system'
  workspace.theme = mode
  renderAppearance(mode === 'dark' || (mode === 'system' && !!systemAppearance?.matches))
  const native = await rpc('appearance', { theme: mode })
  if (revision === appearanceRevision && mode === 'system' && typeof native?.dark === 'boolean') {
    renderAppearance(native.dark)
  }
}
window.systemAppearanceChanged = (dark) => {
  if (workspace.theme === 'system') renderAppearance(dark)
}
systemAppearance?.addEventListener?.('change', () => {
  if (workspace.theme === 'system') renderAppearance(systemAppearance.matches)
})
function appearanceDialog() {
  dialog(
    'Оформление',
    `<div class="appearance-options">${[
      ['system', 'Как в системе'],
      ['light', 'Светлая'],
      ['dark', 'Тёмная'],
    ]
      .map(
        ([mode, label]) =>
          `<button data-c="theme:${mode}" aria-pressed="${workspace.theme === mode}">${label}</button>`,
      )
      .join('')}</div>`,
  )
}
let lib = { files: [], folders: [] }
const viewKey = () => doc.id + '_' + page.id
function captureView() {
  if (!doc || homeActive || switching) return
  workspace.views[viewKey()] = { ox, oy, z, autoFit, expanded: [...expanded], tab, leftTab }
}
function persistSpace(immediately = false) {
  clearTimeout(saveTimer)
  const send = () => {
    captureView()
    workspace.home = homeActive
    workspace.picker = choosing
    workspace.closedTabs = closedTabs
    return rpc('workspace', { value: workspace })
  }
  if (immediately) return send()
  saveTimer = setTimeout(send, 300)
}
function restoreView() {
  const v = workspace.views[viewKey()]
  if (v) {
    if (v.autoFit) fit()
    else {
      ;({ ox, oy, z, autoFit } = v)
      transform()
    }
    expanded = new Set(v.expanded || [])
    tab = v.tab || 'design'
    leftTab = v.leftTab || 'layers'
    leftHeader()
    layers()
    properties()
  }
}
function maintainTabs() {
  const pos = workspace.tabs.find((t) => t.id === doc.id)
  if (pos) pos.name = doc.name
  else if (!homeActive) workspace.tabs.push({ id: doc.id, name: doc.name })
}
function tabStrip() {
  const atHome = homeActive && !choosing
  const entries = workspace.tabs
    .map((t) => {
      const active = !homeActive && doc.id === t.id
      return `<div class="file-tab ${active ? 'current' : ''}" data-key="${esc(t.id)}" draggable="true">
     <button data-c="${active ? 'doc' : 'switchTab:' + esc(t.id)}" ${active ? 'aria-current="page"' : ''} title="${esc(t.name)}"><span class="ell">${esc(t.name)}</span>${active ? ico('chevron-down', 11) : ''}</button>
     ${btn('closeTab:' + t.id, 'x', 'Закрыть вкладку «' + t.name + '»', 'exit-tab', '', 13)}</div>`
    })
    .join('')
  const picker =
    homeActive && choosing
      ? `<div class="file-tab current chooser"><button data-c="chooseTab" aria-current="page"><span class="ell">Новая вкладка</span></button>${btn('cancelChooser', 'x', 'Закрыть', 'exit-tab', '', 13)}</div>`
      : ''
  return `<nav id="fileBar" aria-label="Открытые проекты">
    <button class="home-button icon" data-c="files" aria-label="Главная · Все проекты" title="Главная · Все проекты  ${shortcut('⇧⌘H')}" ${atHome ? 'aria-current="page"' : ''}>${ico('house', 16)}</button>
    <div id="tabScroll">${entries}${picker}</div>
    ${btn('chooseTab', 'plus', 'Новая вкладка  ' + shortcut('⌘T'), '', '', 16)}
    ${btn('tabList', 'chevron-down', 'Все открытые вкладки', 'tab-list', '', 15)}
    </nav>`
}
function showActiveTab() {
  const list = $('#tabScroll')
  if (!list) return
  // Measure without the overflow button so it disappears as soon as the tabs fit.
  const button = $('#fileBar .tab-list')
  button.classList.remove('visible')
  button.classList.toggle('visible', list.scrollWidth > list.clientWidth + 1)
  const active = list.querySelector('.current')
  if (!active) return
  const a = active.getBoundingClientRect(),
    b = list.getBoundingClientRect()
  if (a.right > b.right) list.scrollLeft += Math.ceil(a.right - b.right)
  else if (a.left < b.left) list.scrollLeft += Math.floor(a.left - b.left)
}
window.addEventListener('resize', showActiveTab)
const closedTabs = []
async function reopenTab() {
  if (drag || switching) return
  while (closedTabs.length) {
    const { id, position } = closedTabs.pop()
    if (workspace.tabs.some((t) => t.id === id)) continue
    await switchTab(id)
    const i = workspace.tabs.findIndex((t) => t.id === id)
    if (i >= 0 && position < i) {
      workspace.tabs.splice(position, 0, ...workspace.tabs.splice(i, 1))
      header()
      persistSpace()
    }
    return
  }
  toast('Нет закрытых вкладок')
}
async function switchTab(id) {
  if (!id || switching || drag) return
  if (!homeActive && doc.id === id) {
    showActiveTab()
    return
  }
  const prev = workspace.tabs.find((t) => t.id === id)
  await openFile('open', { file: id })
  if (prev || workspace.views[viewKey()]) restoreView()
  const closed = closedTabs.findIndex((t) => t.id === id)
  if (closed >= 0) closedTabs.splice(closed, 1)
  persistSpace()
}
async function closeTab(id) {
  const i = workspace.tabs.findIndex((t) => t.id === id)
  if (i < 0 || switching || drag) return
  captureView()
  closedTabs.push({ id, position: i })
  if (closedTabs.length > 25) closedTabs.shift()
  workspace.tabs.splice(i, 1)
  if (!homeActive && id === doc.id) {
    const next = workspace.tabs[i] || workspace.tabs[i - 1]
    if (next) await switchTab(next.id)
    else return runCommand('files')
  } else header()
  persistSpace()
}
async function readSpace() {
  const stored = await rpc('workspace')
  lib = await rpc('library')
  if (Array.isArray(stored.tabs)) {
    workspace = stored
    workspace.views ||= {}
    if (Array.isArray(stored.closedTabs)) {
      closedTabs.splice(
        0,
        closedTabs.length,
        ...stored.closedTabs
          .slice(-25)
          .filter(
            (t) =>
              t && Number.isInteger(t.position) && t.position >= 0 && lib.files.some((f) => f.id === t.id),
          ),
      )
    }
    workspace.tabs = stored.tabs.filter((t) => lib.files.some((f) => f.id === t.id))
    for (const t of workspace.tabs) t.name = lib.files.find((f) => f.id === t.id).name
  }
}
function exitHome() {
  if (homeActive && !choosing) rememberLibrary()
  homeActive = false
  if (animationOpen) animationPanel()
  choosing = false
  document.body.classList.remove('show-library', 'minimal')
  $('#library').innerHTML = ''
}
window.devRefresh = async function refresh() {
  if (
    inFlight ||
    drag ||
    pen.length ||
    editingPath ||
    modal.firstChild ||
    switching ||
    (document.activeElement?.matches('input,textarea,select') &&
      (document.activeElement.id !== 'projectSearch' || !!filterText))
  ) {
    setTimeout(refresh, 850)
    return
  }
  await queue
  await persistSpace(true)
  window.ipc.postMessage(JSON.stringify({ action: 'refresh' }))
}
document.addEventListener(
  'keydown',
  (e) => {
    if (modal.firstChild || (!homeActive && e.target.matches?.('input,select,textarea'))) return
    let cmd = ''
    const ix = workspace.tabs.findIndex((t) => !homeActive && t.id === doc.id),
      num = Number(e.code.replace('Digit', ''))
    if (e.ctrlKey && e.code === 'Tab' && workspace.tabs.length)
      cmd =
        'switchTab:' +
        workspace.tabs[
          ((ix < 0 && e.shiftKey ? 0 : ix) + (e.shiftKey ? -1 : 1) + workspace.tabs.length) %
            workspace.tabs.length
        ].id
    else if (cmdKey(e) && num >= 1 && num <= 9 && workspace.tabs[num - 1])
      cmd = 'switchTab:' + workspace.tabs[num - 1].id
    else if (cmdKey(e) && e.shiftKey && e.code === 'KeyH') cmd = 'files'
    else if (cmdKey(e) && e.code === 'KeyW') cmd = homeActive ? 'cancelChooser' : 'closeTab:' + doc.id
    else if (cmdKey(e) && e.code === 'KeyT') cmd = e.shiftKey ? 'reopenTab' : 'chooseTab'
    if (cmd) {
      e.preventDefault()
      e.stopImmediatePropagation()
      runCommand(cmd)
    }
  },
  true,
)
let dragTab = ''
document.addEventListener('dragstart', (e) => {
  const item = e.target.closest('.file-tab[data-key]')
  if (!item) return
  dragTab = item.dataset.key
  e.dataTransfer.setData('text/plain', dragTab)
  e.dataTransfer.effectAllowed = 'move'
})
document.addEventListener('dragover', (e) => {
  if (dragTab && e.target.closest('.file-tab[data-key]')) e.preventDefault()
})
document.addEventListener('drop', (e) => {
  const item = e.target.closest('.file-tab[data-key]')
  if (!dragTab || !item) return
  e.preventDefault()
  const from = workspace.tabs.findIndex((t) => t.id === dragTab),
    to = workspace.tabs.findIndex((t) => t.id === item.dataset.key)
  if (from >= 0 && to >= 0) workspace.tabs.splice(to, 0, workspace.tabs.splice(from, 1)[0])
  dragTab = ''
  header()
  persistSpace()
})
document.addEventListener('dragend', () => {
  dragTab = ''
})
document.addEventListener('auxclick', (e) => {
  const t = e.target.closest('.file-tab[data-key]')
  if (e.button !== 1) return
  if (t) closeTab(t.dataset.key)
  else if (e.target.closest('.chooser')) runCommand('cancelChooser')
})
document.addEventListener('wheel', (e) => {
  const list = e.target.closest('#tabScroll')
  if (list && Math.abs(e.deltaY) > Math.abs(e.deltaX)) list.scrollLeft += e.deltaY
})

let category = 'all',
  filterText = '',
  folderName = '',
  choosing = false
const thumbs = new Map()
// The new-tab picker has its own temporary search. Keep the main library where the user left it.
let libraryView = { category: 'all', folderName: '', filterText: '', scroll: 0, side: 0 }
let pickerFromHome = false
function rememberLibrary() {
  libraryView = {
    category,
    folderName,
    filterText,
    scroll: $('#projects')?.scrollTop || 0,
    side: $('.folders')?.scrollTop || 0,
  }
}
async function home(picker = false, reset = false) {
  if (drag || switching) return
  await queue
  if (!homeActive) captureView()
  else if (!choosing && $('#projects')) {
    rememberLibrary()
    if (!picker) reset = true
  }
  if (picker) pickerFromHome = homeActive && !choosing && !!$('#projects')
  closeModal()
  hidePopup()
  document.body.classList.remove('minimal')
  lib = await rpc('library')
  homeActive = true
  resetAnimation()
  choosing = picker
  const view =
    picker || reset ? { category: 'all', folderName: '', filterText: '', scroll: 0, side: 0 } : libraryView
  ;({ category, folderName, filterText } = view)
  document.body.classList.add('show-library')
  header()
  renderLibrary(view.scroll, view.side)
  if (picker) $('#projectSearch').focus()
  persistSpace()
}
const orders = { recent: 'Сначала новые', old: 'Сначала старые', name: 'По названию' }
function renderLibrary(scroll = $('#projects')?.scrollTop || 0, side = $('.folders')?.scrollTop || 0) {
  if (category === 'folder' && !lib.folders.includes(folderName)) category = 'all'
  const nav = (c, ic, title) => btn('lib:filter:' + c, ic, title, category === c ? 'active' : '', title, 16)
  const title =
    category === 'folder'
      ? folderName
      : category === 'starred'
        ? 'Избранное'
        : category === 'archived'
          ? 'Архив'
          : choosing
            ? 'Выберите проект'
            : 'Все проекты'
  const folders = lib.folders
    .map(
      (name, i) =>
        `<div class="libfolder" data-folder="${i}">${btn('lib:folder:' + i, 'folder', name, category === 'folder' && folderName === name ? 'active' : '', `<span class="ell">${esc(name)}</span>`, 16)}${btn('lib:folderMenu:' + i, 'ellipsis', 'Действия с папкой «' + name + '»', '', '', 15)}</div>`,
    )
    .join('')
  const order = orders[workspace.sort] || orders.recent
  $('#library').innerHTML = `<nav class="libside" aria-label="Библиотека">
  <div class="control libsearch">${ico('search', 15)}<input id="projectSearch" value="${esc(filterText)}" placeholder="Поиск проектов" aria-label="Поиск проектов" autocomplete="off" spellcheck="false"><kbd>${shortcut('⌘K')}</kbd>${btn('lib:clear', 'x', 'Очистить поиск', '', '', 13)}</div>
  ${nav('all', 'layout-grid', 'Все проекты') + nav('starred', 'star', 'Избранное') + nav('archived', 'archive', 'Архив')}
  <div class="line"></div>
  <div class="folder-title">Папки${sp}${folders ? btn('lib:addfolder', 'plus', 'Создать папку', '', '', 15) : ''}</div>
  <div class="folders">${folders || btn('lib:addfolder', 'folder-plus', 'Создать папку', '', 'Создать папку', 16)}</div>
  <div class="lib-help">${btn('backups', 'clock-fading', 'Резервные копии', '', 'Резервные копии', 16)}${btn('help', 'keyboard', 'Быстрые клавиши', '', 'Быстрые клавиши', 16)}</div>
  </nav>
  <section class="library-body">
    <div class="libtop">
      <h1 class="libtitle ell" title="${esc(title)}">${esc(title)}</h1><span class="libcount" aria-live="polite"></span>${sp}
      ${btn('lib:sort', '', 'Сортировка · ' + order, 'libsort', order + ico('chevron-down', 13))}
      <div class="libview">${toggle('lib:grid', 'layout-grid', 'Сетка', !workspace.rows)}${toggle('lib:list', 'list', 'Список', workspace.rows)}</div>
      ${vl}
      ${btn('open', 'upload', 'Импорт файла  ' + shortcut('⌘O'), 'stroke', 'Импорт', 15)}
      ${btn('new', 'plus', 'Новый проект  ' + shortcut('⌘N'), 'primary', 'Новый проект', 16)}
    </div>
    <div id="projects"></div>
  </section>`
  $('#projectSearch').oninput = (e) => {
    filterText = e.target.value
    projectCards()
    $('#projects').scrollTop = 0
  }
  projectCards()
  $('#projects').scrollTop = scroll
  $('.folders').scrollTop = side
}
function projectCard(f) {
  const folder = category !== 'folder' ? f.folder : ''
  return `<article draggable="${!f.archived}" data-project="${esc(f.id)}" class="project">
    <div class="cover" id="cover-${esc(f.id)}"><span class="emptycover">${ico('file', 19)}</span></div>
    <div class="projectinfo">
      <div class="meta">
        <button class="project-open" data-c="switchTab:${esc(f.id)}" title="Открыть «${esc(f.name)}»"><span class="ell">${esc(f.name)}</span></button>
        <span class="project-folder ell">${esc(folder)}</span><time>${stamp(f.time)}</time>
      </div>
      ${btn('lib:starred:' + f.id, 'star', f.starred ? 'Убрать из избранного' : 'В избранное', f.starred ? 'fav' : '', '', 15)}
      ${btn('lib:more:' + f.id, 'ellipsis', 'Действия с проектом «' + f.name + '»', '', '', 17)}
    </div>
  </article>`
}
function emptyLibrary() {
  const [icon, heading, hint] = filterText.trim()
    ? ['search', 'Ничего не найдено', 'Попробуйте другое название или очистите поиск.']
    : category === 'starred'
      ? ['star', 'Здесь будут избранные проекты', 'Нажмите звезду рядом с названием проекта.']
      : category === 'archived'
        ? ['archive', 'Архив пуст', 'Отправить проект в архив можно через меню «…».']
        : category === 'folder'
          ? ['folder', 'Папка пуста', 'Создайте проект здесь или переместите его через меню «…».']
          : [
              'file-plus',
              'Пока нет проектов',
              'Создайте проект или перетащите сюда файл .forma, SVG или изображение.',
            ]
  return `<div class="libempty">${ico(icon, 26)}<b>${heading}</b><span>${hint}</span>${filterText.trim() ? btn('lib:clear', '', 'Очистить поиск', 'stroke', 'Очистить поиск') : ''}</div>`
}
function projectCards() {
  if (!homeActive || !$('#projects')) return
  const terms = filterText.trim().toLowerCase().split(/\s+/)
  let files = lib.files.filter((f) => {
    if (category === 'archived' ? !f.archived : f.archived) return false
    if ((category === 'starred' && !f.starred) || (category === 'folder' && f.folder !== folderName))
      return false
    const text = (f.name + ' ' + f.folder).toLowerCase()
    return terms.every((t) => text.includes(t))
  })
  if (workspace.sort === 'name') files.sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }))
  if (workspace.sort === 'old') files.reverse()
  $('.libcount').textContent = files.length
  $('#projects').className = 'libcards' + (workspace.rows ? ' rows' : '')
  $('#projects').innerHTML = files.map(projectCard).join('') || emptyLibrary()
  if (watchThumb) {
    watchThumb.disconnect()
    for (const card of $$('#projects .project')) watchThumb.observe(card)
  } else for (const f of files) loadThumb(f)
}
const pendingThumbs = new Map()
async function loadThumb(f) {
  const el = $('#cover-' + f.id)
  if (!el) return
  const key = f.id + '-' + f.rev
  try {
    if (!thumbs.has(key)) {
      if (!pendingThumbs.has(key)) {
        pendingThumbs.set(
          key,
          rpc('thumbnail', { file: f.id }).finally(() => pendingThumbs.delete(key)),
        )
      }
      const src = await pendingThumbs.get(key)
      if (thumbs.size > 40) thumbs.delete(thumbs.keys().next().value)
      thumbs.set(key, src)
    }
    const src = thumbs.get(key)
    if (src && el.isConnected) {
      const img = new Image()
      img.draggable = false
      img.src = src
      img.alt = ''
      el.replaceChildren(img)
    }
  } catch {}
}
async function organize(kind, opts) {
  lib = await rpc('organize', { kind, ...opts })
  if (homeActive) renderLibrary()
}
async function libaction(raw, el) {
  const [a, k, val] = raw.split(':'),
    f = lib.files.find((f) => f.id === k),
    folder = lib.folders[+k]
  switch (a) {
    case 'clear':
      filterText = ''
      $('#projectSearch').value = ''
      projectCards()
      $('#projectSearch').focus()
      return
    case 'filter':
      category = k
      filterText = ''
      return renderLibrary(0)
    case 'folder':
      category = 'folder'
      folderName = folder
      filterText = ''
      return renderLibrary(0)
    case 'grid':
    case 'list':
      workspace.rows = a === 'list'
      persistSpace()
      return renderLibrary()
    case 'sort':
      return menu(
        el,
        Object.entries(orders).map(([key, title]) => [
          'lib:order:' + key,
          key === (workspace.sort || 'recent') ? 'check' : '',
          title,
        ]),
      )
    case 'order':
      workspace.sort = k
      persistSpace()
      return renderLibrary(0)
    case 'starred':
    case 'archived':
      return organize(a, { file: k })
    case 'more':
      return menu(el, [
        ['switchTab:' + k, 'file', 'Открыть'],
        ['lib:rename:' + k, 'pencil', 'Переименовать'],
        ['lib:copy:' + k, 'copy', 'Создать копию'],
        ['lib:move:' + k, 'folder', 'Переместить в папку'],
        ['lib:save:' + k, 'download', 'Сохранить .forma'],
        '-',
        ['lib:archived:' + k, 'archive', f.archived ? 'Вернуть из архива' : 'В архив'],
      ])
    case 'rename':
      return ask('Имя проекта', f.name, async (name) => {
        const st = await rpc('edit', {
          file: k,
          rev: f.rev,
          label: 'Имя проекта',
          ops: [update(k, { name })],
        })
        if (doc.id === k) {
          doc.name = name
          state.rev = st.rev
        }
        const t = workspace.tabs.find((t) => t.id === k)
        if (t) t.name = name
        lib = await rpc('library')
        header()
        renderLibrary()
        persistSpace()
      })
    case 'copy':
      return openFile('clone', { file: k })
    case 'move':
      return menu(el, [
        ['lib:place:' + k + ':-1', 'layout-grid', 'Без папки'],
        ...lib.folders.map((folder, i) => ['lib:place:' + k + ':' + i, 'folder', folder]),
        '-',
        ['lib:addfolder:' + k, 'folder-plus', 'Новая папка'],
      ])
    case 'place':
      return organize('move', { file: k, name: lib.folders[val] || '' })
    case 'addfolder':
      return ask('Новая папка', 'Новая папка', async (name) => {
        await organize('folder', { name })
        if (k) await organize('move', { file: k, name })
        category = 'folder'
        folderName = name
        filterText = ''
        renderLibrary(0)
      })
    case 'folderMenu':
      return menu(el, [
        ['lib:renameFolder:' + k, 'pencil', 'Переименовать'],
        ['lib:unfolder:' + k, 'folder-open', 'Расформировать папку'],
      ])
    case 'renameFolder':
      return ask('Название папки', folder, (name) => {
        if (folderName === folder) folderName = name
        return organize('renameFolder', { name, old: folder })
      })
    case 'unfolder':
      category = 'all'
      return organize('unfolder', { name: folder })
    case 'save':
      return rpc('export', { file: k, id: k, format: 'forma' })
  }
}
let draggedProject = ''
function endProjectDrag() {
  draggedProject = ''
  $('.libfolder.drop-target')?.classList.remove('drop-target')
}
$('#library').addEventListener('dragstart', (e) => {
  const card = e.target.closest('[data-project][draggable="true"]')
  if (!card) return
  draggedProject = card.dataset.project
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('application/x-forma-project', draggedProject)
})
$('#library').addEventListener('dragover', (e) => {
  const folder = e.target.closest('[data-folder]')
  if (!draggedProject || !folder) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'move'
  folder.classList.add('drop-target')
})
$('#library').addEventListener('dragleave', (e) => {
  const folder = e.target.closest('[data-folder]')
  if (folder && !folder.contains(e.relatedTarget)) folder.classList.remove('drop-target')
})
$('#library').addEventListener('drop', async (e) => {
  const folder = e.target.closest('[data-folder]')
  if (!draggedProject || !folder) return
  e.preventDefault()
  const file = draggedProject,
    name = lib.folders[folder.dataset.folder]
  endProjectDrag()
  if (!name || lib.files.find((f) => f.id === file)?.folder === name) return
  await organize('move', { file, name })
  toast('Проект перемещён в «' + name + '»')
})
document.addEventListener('dragend', endProjectDrag)
$('#library').addEventListener('click', (e) => {
  const p = e.target.closest('[data-project]')
  if (!e.target.closest('button') && p) switchTab(p.dataset.project)
})
$('#library').addEventListener('contextmenu', (e) => {
  const p = e.target.closest('[data-project]')
  if (p) {
    e.preventDefault()
    libaction('more:' + p.dataset.project, { left: e.clientX, top: e.clientY, bottom: e.clientY })
  }
})
document.addEventListener(
  'keydown',
  (e) => {
    if (!homeActive || modal.firstChild) return
    if (e.isComposing) return
    if (e.target.matches?.('.project-open') && (e.key === 'F2' || (cmdKey(e) && e.code === 'KeyR'))) {
      e.preventDefault()
      runCommand('lib:rename:' + e.target.closest('[data-project]').dataset.project)
    }
    if (e.target.id === 'projectSearch' && e.key === 'ArrowDown') {
      e.preventDefault()
      $('#projects .project-open')?.focus()
    } else if (
      e.target.matches?.('.project-open') &&
      ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)
    ) {
      e.preventDefault()
      const buttons = $$('#projects .project-open'),
        i = buttons.indexOf(e.target)
      const cols = workspace.rows ? 1 : getComputedStyle($('#projects')).gridTemplateColumns.split(' ').length
      const next = {
        ArrowDown: i + cols,
        ArrowUp: i - cols,
        ArrowRight: i + 1,
        ArrowLeft: i - 1,
        Home: 0,
        End: buttons.length - 1,
      }[e.key]
      if (next < 0 && e.key === 'ArrowUp') $('#projectSearch').focus()
      else buttons[clamp(next, 0, buttons.length - 1)]?.focus()
    }
    if (cmdKey(e) && e.code === 'KeyK') {
      e.preventDefault()
      $('#projectSearch').focus()
      $('#projectSearch').select()
    }
    if (e.code === 'Escape') {
      e.preventDefault()
      if (popup.firstChild) hidePopup()
      else if (filterText) {
        filterText = ''
        $('#projectSearch').value = ''
        projectCards()
      } else if (choosing || workspace.tabs.length) runCommand('cancelChooser')
    }
    if (e.code === 'Enter' && (e.target.id === 'projectSearch' || e.target.dataset?.project)) {
      const id = e.target.dataset?.project || $('#projects [data-project]')?.dataset.project
      e.preventDefault()
      if (id) switchTab(id)
    }
    if (cmdKey(e) && e.code === 'KeyN') {
      e.preventDefault()
      runCommand('new')
    }
    if (cmdKey(e) && e.code === 'KeyO') {
      e.preventDefault()
      runCommand('open')
    }
    e.stopImmediatePropagation()
  },
  true,
)

// Import is staged in memory. Creation is a separate, explicit action.
let staged = null,
  conversionSeq = 0
function transferCmd(k) {
  if (k === 'back') {
    closeModal()
    return pickFile()
  }
  if (k === 'create' || k === 'here') return acceptSource(k)
}
function transferError(e) {
  staged = null
  dialog(
    'Импорт не завершён',
    `<p>${esc(e.message || 'Не удалось прочитать файл')}</p><div class="actions">${btn('close', '', 'Закрыть', 'soft', 'Закрыть')}${btn('transfer:back', 'undo-2', 'Назад', 'primary', 'Другой файл')}</div>`,
  )
}
async function importSvg(data, name, where = null) {
  const seq = ++conversionSeq
  dialog('Импорт SVG', '<div id="working" class="flex"><i class="spin"></i>Разбираю слои…</div>')
  try {
    const result = await rpc('convert', { format: 'svg', data, name })
    if (seq !== conversionSeq || !$('#working')) return
    const src = result.preview
    delete result.preview
    staged = { result, where }
    previewImport(src)
  } catch (e) {
    if (seq === conversionSeq && $('#working')) transferError(e)
  }
}
function previewImport(src) {
  const { result } = staged,
    info = result.importInfo || {},
    issues = Object.entries(info.issues || {})
  dialog(
    'Импорт SVG',
    `<div class="stack" id="importPreview">
  ${
    src
      ? `<div class="comparison">
  <div class="flex"><b>Слоёв · ${Number(info.layers || 0)}</b>${sp}
 <label class="flex dim"><input id="compareZoom" type="range" min="1" max="8" value="1" step=".25" aria-label="Масштаб предпросмотра"><span id="zoomReadout">100%</span></label></div>
 <div class="cover"><div class="compareCanvas"><img id="designPreview" alt="Эскиз проекта" src="${src}"></div></div></div>`
      : ''
  }
 <input id="importTitle" class="textinput" value="${esc(result.name)}" aria-label="Имя нового проекта">
 ${issues.length ? `<div class="warning"><b>Что изменится</b>${issues.map(([reason, n]) => `<div>${esc(reason)} · ${Number(n)}</div>`).join('')}</div>` : ''}
 <div class="actions">${btn('close', '', 'Отмена', '', 'Отмена')}${sp}${homeActive ? '' : btn('transfer:here', 'layers', 'Добавить в текущий проект', 'stroke', 'В текущий проект')}${btn('transfer:create', 'plus', 'Импортировать', 'primary', 'Создать проект')}</div>
 </div>`,
    true,
  )
  const view = $('#designPreview')
  if (!view) return
  $('#compareZoom').oninput = (e) => {
    const zoom = e.target.value * 100 + '%'
    $('#zoomReadout').textContent = zoom
    view.parentNode.style.width = zoom
    view.parentNode.style.height = zoom
  }
}
async function acceptSource(mode) {
  if (!staged) return
  const { result, where } = staged
  const name = $('#importTitle').value.trim() || result.name || 'Вектор'
  try {
    if (mode === 'create') {
      await importProject({ ...result, name })
    } else {
      const frame = result.children[0].children[0]
      const pt = where || center()
      const done = await addNode(
        { ...frame, name, x: round(pt.x - frame.w / 2), y: round(pt.y - frame.h / 2) },
        page,
        'Импорт SVG',
      )
      if (!done) return
      closeModal()
      fit(sel)
    }
    toast('Импортировано · ' + name)
  } catch (e) {
    transferError(e)
  }
}
async function importProject(project) {
  const folder = homeActive && category === 'folder' ? folderName : ''
  await openFile('import', { doc: project })
  if (folder) await organize('move', { file: doc.id, name: folder })
}
function readUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(Error('Не удалось прочитать файл'))
    reader.readAsDataURL(file)
  })
}
async function importFile(file, pt = null, replace = false) {
  if (!file) return
  try {
    const name = file.name.replace(/\.[^.]+$/, '') || 'Импорт'
    if (file.size > 96 * 1024 * 1024) throw Error('Выберите файл до 96 МБ.')
    if (!replace && /\.forma$/i.test(file.name)) {
      const d = JSON.parse(await file.text())
      if (d?.type !== 'document' || !Array.isArray(d.children))
        throw Error('Не удалось прочитать проект Forma.')
      return await importProject(d)
    }
    if (!replace && (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)))
      return await importSvg(await file.text(), name, pt)
    if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(file.type))
      throw Error('Выберите файл .forma, SVG, PNG, GIF, JPG или WebP.')
    if (file.size > 38 * 1024 * 1024) throw Error('Изображение больше 38 МБ')
    const src = await readUrl(file),
      img = new Image()
    img.src = src
    await img.decode()
    closeModal()
    if (replace) return patch({ src }, 'Заменить изображение')
    if (homeActive) {
      const node = {
        type: 'image',
        id: uid(),
        name,
        w: img.naturalWidth,
        h: img.naturalHeight,
        x: 0,
        y: 0,
        src,
      }
      return await importProject({
        type: 'document',
        name,
        children: [{ id: uid(), type: 'page', name: 'Страница 1', children: [node] }],
      })
    }
    const p = pt ? boundary(pt) : one()?.type === 'frame' ? one() : page
    const factor = Math.min(
      1,
      (p === page ? (stage.clientWidth * 0.65) / z : p.w) / img.width,
      (p === page ? (stage.clientHeight * 0.65) / z : p.h) / img.height,
    )
    let w = Math.max(1, Math.round(img.width * factor)),
      h = Math.max(1, Math.round(img.height * factor))
    const where = pt ? local(pt, p) : p === page ? center() : { x: p.w / 2, y: p.h / 2 }
    return await addNode(
      { name: file.name, x: round(where.x - w / 2), y: round(where.y - h / 2), w, h, src, type: 'image' },
      p,
      'Импорт изображения',
    )
  } catch (e) {
    transferError(e)
  }
}
document.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('Files')) {
    e.preventDefault()
    document.body.classList.add('dropping')
  }
})
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('dropping')
})
document.addEventListener(
  'drop',
  (e) => {
    document.body.classList.remove('dropping')
    const file = e.dataTransfer?.files[0]
    if (!file) return
    e.preventDefault()
    e.stopImmediatePropagation()
    importFile(file, !homeActive && e.target.closest('#stage') ? pointer(e) : null)
  },
  true,
)

// Choosing a preset creates one editable frame, never a new file until confirmed.
function newProject() {
  const folder = homeActive && category === 'folder' ? folderName : ''
  const usedNames = new Set([...lib.files, ...workspace.tabs].map((t) => t.name))
  let suggestion = 'Без названия'
  for (let i = 2; usedNames.has(suggestion); i++) suggestion = 'Без названия ' + i
  const options = [
    ['file', 'Холст', 'Без границ'],
    ['smartphone', 'Телефон', '390 × 844'],
    ['monitor', 'Веб', '1440 × 1024'],
    ['square', 'Пост', '1080 × 1080'],
  ]
  dialog(
    'Новый проект',
    `<div class="stack">
    <label class="dim small" for="answer">Название проекта</label>
    <input class="textinput" id="answer" value="${suggestion}" placeholder="Название проекта" autocomplete="off">
    <div class="choices" role="group" aria-label="Начальный размер">${options
      .map(
        ([ic, label, size], i) =>
          `<button type="button" class="choice" aria-pressed="${i === 0}">${ico(ic, 18)}<b>${label}</b><small>${size}</small></button>`,
      )
      .join('')}</div>
    ${folder ? `<div class="flex dim">${ico('folder', 15)}<span class="ell">${esc(folder)}</span></div>` : ''}</div>
    <div class="actions">${btn('close', '', 'Отмена', '', 'Отмена')}${btn('ok', '', 'Создать', 'primary', 'Создать')}</div>`,
  )
  let choice = 0
  const input = $('#answer')
  input.focus()
  input.select()
  const choices = $$('.choice')
  choices.forEach((b, i) => {
    b.onclick = () => {
      choice = i
      choices.forEach((el, j) => el.setAttribute('aria-pressed', String(i === j)))
    }
    b.onkeydown = (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
      e.preventDefault()
      const next = choices[(i + (e.key === 'ArrowRight' ? 1 : -1) + choices.length) % choices.length]
      next.focus()
      next.click()
    }
  })
  menuCallback = async (name) => {
    if (!choice) await openFile('new', { name })
    else {
      const [label, w, h] = presets[[0, 0, 4, 6][choice]]
      const id = uid()
      await openFile('import', {
        doc: {
          type: 'document',
          name,
          children: [
            {
              id: uid(),
              name: 'Страница 1',
              type: 'page',
              children: [{ id, type: 'frame', name: label, w, h, clip: true, children: [] }],
            },
          ],
        },
      })
      select([id])
    }
    if (folder) await organize('move', { file: doc.id, name: folder })
  }
}
function refreshProjects() {
  if (!homeActive || modal.firstChild || popup.firstChild || switching || draggedProject) return
  rpc('library')
    .then((next) => {
      if (draggedProject) return
      if (
        !homeActive ||
        switching ||
        modal.firstChild ||
        popup.firstChild ||
        JSON.stringify(lib) === JSON.stringify(next)
      )
        return
      const input = $('#projectSearch')
      const editing = document.activeElement === input
      lib = next
      renderLibrary()
      if (editing) {
        $('#projectSearch').focus()
        $('#projectSearch').setSelectionRange(input.selectionStart, input.selectionEnd)
      }
    })
    .catch((error) => toast(error.message, 5000))
}
async function backupDialog() {
  dialog('Резервные копии', `<div id="backupPanel" class="stack"><div role="status">Загрузка…</div></div>`)
  const panel = $('#backupPanel')
  try {
    const data = await rpc('backups')
    if (!panel.isConnected) return
    panel.innerHTML = `<p class="dim small">Автоматическая копия создаётся ежедневно. Хранятся 7 ежедневных и 3 ручных копии. Восстановленный проект откроется в новой вкладке.</p>
      <div class="actions">${btn('backupNow', 'plus', 'Создать копию', 'soft', 'Создать копию сейчас')}</div>
      ${data.items.length ? `<label class="stack small">Копия<select id="backupSnapshot" aria-label="Резервная копия">${data.items.map((item) => `<option value="${esc(item.name)}">${esc(new Date(item.time * 1000).toLocaleString())} · ${item.automatic ? 'Автоматическая' : 'Ручная'}</option>`).join('')}</select></label><div id="backupFiles" class="stack" aria-live="polite"></div>` : '<p class="dim">Создайте первую резервную копию.</p>'}
      <details class="small dim"><summary>Папка резервных копий</summary><p class="backup-path">${esc(data.path)}</p></details>`
    const select = $('#backupSnapshot')
    if (select) {
      select.onchange = showBackupFiles
      await showBackupFiles()
    }
  } catch (error) {
    if (panel.isConnected) panel.innerHTML = `<p role="alert">${esc(error.message)}</p>`
  }
}
async function showBackupFiles() {
  const select = $('#backupSnapshot'),
    container = $('#backupFiles')
  const snapshot = select.value
  container.textContent = 'Загрузка проектов…'
  try {
    const files = await rpc('backup_files', { snapshot })
    if (!container.isConnected || select.value !== snapshot) return
    container.innerHTML =
      files
        .map(
          (file) =>
            `<div class="backup-project"><span class="ell" title="${esc(file.name)}">${esc(file.name)}</span>${btn('recoverBackup:' + file.id, 'undo-2', 'Восстановить «' + file.name + '»', 'soft', 'Восстановить')}</div>`,
        )
        .join('') || '<p class="dim">В этой копии нет проектов.</p>'
  } catch (error) {
    if (container.isConnected && select.value === snapshot) container.textContent = error.message
  }
}
const watchThumb =
  typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue
            watchThumb.unobserve(entry.target)
            const f = lib.files.find((f) => f.id === entry.target.dataset.project)
            if (f) loadThumb(f)
          }
        },
        { rootMargin: '160px' },
      )
    : null
