// Optional desktop navigation regression test. Use a disposable SQLite database.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { JSDOM } = require('jsdom')
const ui = (name) => fs.readFileSync(path.join(__dirname, '..', 'ui', name), 'utf8')
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forma-nav-'))
const binary =
  process.argv[2] ||
  path.join(
    process.env.CARGO_TARGET_DIR || 'target',
    'release',
    process.platform === 'win32' ? 'forma.exe' : 'forma',
  )
const proc = spawn(path.resolve(binary), ['--bridge'], {
  env: { ...process.env, FORMA_HOME: home },
  stdio: ['pipe', 'pipe', 'inherit'],
})
const dom = new JSDOM(ui('index.html').replace('<!--ICONS-->', ui('icons.svg')), {
  runScripts: 'outside-only',
  pretendToBeVisual: true,
})
const w = dom.window,
  d = w.document
const $ = (q) => d.querySelector(q)
const pending = []
w.ResizeObserver = class {
  observe() {}
}
const colorPreference = {
  matches: false,
  addEventListener(_type, listener) {
    this.listener = listener
  },
}
w.matchMedia = () => colorPreference
w.ipc = {
  postMessage: (s) => {
    pending.push(JSON.parse(s).seq)
    proc.stdin.write(s + '\n')
  },
}
createInterface({ input: proc.stdout }).on('line', (line) => w.receive(pending.shift(), JSON.parse(line)))
w.eval(
  ui('editor.js').replace('\ninit()', '\nwindow.ready=init()') +
    '\n' +
    ui('library.js') +
    '\n' +
    ui('animation.js') +
    '\nwindow.run=async(str)=>await eval(str)',
)
const call = (cmd) => w.run('runCommand(' + JSON.stringify(cmd) + ',$("#brand"))')
const key = (el, code, opts = {}) =>
  el.dispatchEvent(
    new w.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: code, code, ...opts }),
  )
async function until(test) {
  for (let i = 0; i < 100; i++) {
    if (await test()) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.fail('Timed out waiting for ' + test.toString())
}
async function test() {
  await w.ready
  assert.equal($('.home-button').textContent.trim(), '')
  assert.equal($('.home-button').getAttribute('aria-current'), 'page')
  assert.equal(d.querySelectorAll('#library [data-c=open]').length, 1)
  assert.equal(d.querySelectorAll('#library [data-c="lib:addfolder"]').length, 1)
  await w.run("organize('folder',{name:'Mobile'})")
  const dataTransfer = { setData() {}, types: [], files: [] }
  function drag(el, type) {
    const ev = new w.Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'dataTransfer', { value: dataTransfer })
    el.dispatchEvent(ev)
  }
  drag($('.project'), 'dragstart')
  drag($('.libfolder'), 'dragover')
  assert.ok($('.libfolder.drop-target'))
  drag($('.libfolder'), 'drop')
  await until(() => w.run("lib.files[0].folder==='Mobile'"))
  await call('lib:folder:0')
  const search = $('#projectSearch')
  search.value = '  APP   alto '
  search.dispatchEvent(new w.Event('input'))
  assert.equal(d.querySelectorAll('.project').length, 1)
  key(search, 'ArrowDown')
  assert.equal(d.activeElement, $('.project-open'))
  await call('chooseTab')
  assert.equal(d.activeElement, $('#projectSearch'))
  assert.equal($('#projectSearch').value, '')
  await call('cancelChooser')
  assert.equal($('.libtitle').textContent, 'Mobile')
  assert.equal($('#projectSearch').value, search.value)
  await call('switchTab:alto')
  await call('files')
  assert.equal($('.libtitle').textContent, 'Mobile')
  assert.equal($('#projectSearch').value, search.value)
  await call('lib:clear')
  await call('new')
  $('#answer').value = '  '
  await call('ok')
  assert.ok($('#answer[aria-invalid=true]'))
  $('#answer').value = 'Карточка'
  key($('.choice'), 'ArrowRight')
  assert.equal(d.querySelectorAll('.choice')[1].getAttribute('aria-pressed'), 'true')
  await call('ok')
  const id = await w.run('doc.id')
  assert.equal(await w.run('lib.files.find(f=>f.id===doc.id).folder'), 'Mobile')
  assert.equal(await w.run('page.children[0].w'), 390)
  await call('files')
  await call('lib:more:' + id)
  const move = $('#popup [data-c^="lib:move:"]')
  move.getBoundingClientRect = () => ({ left: 327, top: 294, bottom: 326 })
  move.click()
  assert.equal($('#popup').style.left, '327px')
  assert.equal($('#popup').style.top, '330px')
  key(d.body, 'ArrowDown')
  assert.ok(d.activeElement.matches('.menuitem'))
  key(d.activeElement, 'Escape')
  assert.ok(!$('#popup').childElementCount)
  await call('switchTab:alto')
  await call('closeTab:alto')
  await w.run('persistSpace(true)')
  assert.equal((await w.run("rpc('workspace')")).closedTabs.at(-1).id, 'alto')
  key(d.body, 'KeyT', { metaKey: true, shiftKey: true })
  await until(() => w.run("doc.id==='alto' && workspace.tabs[0].id==='alto'"))
  await call('chooseTab')
  await call('switchTab:' + id)
  assert.equal(await w.run('workspace.tabs.length'), 2)
  let picks = 0
  $('#import').click = () => picks++
  await call('open')
  assert.equal(picks, 1)
  assert.equal($('#import').accept, '.forma,image/svg+xml,image/png,image/jpeg,image/gif,image/webp')
  assert.equal($('#modal').childElementCount, 0)
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="90" height="50" fill="red"/></svg>'
  w.fixture = svg
  await w.run("importSvg(window.fixture,'Demo')")
  assert.ok($('#importPreview'))
  assert.equal(await w.run('doc.id'), id)
  await call('transfer:here')
  assert.equal(await w.run('doc.id'), id)
  assert.equal(await w.run('page.children.at(-1).name'), 'Demo')
  await call('files')
  const paste = (text) => {
    const ev = new w.Event('paste', { cancelable: true, bubbles: true })
    Object.defineProperty(ev, 'clipboardData', {
      value: { getData: (m) => (m === 'text/plain' ? text : ''), files: [] },
    })
    d.body.dispatchEvent(ev)
    return ev.defaultPrevented
  }
  assert.equal(paste('https://example.test/design/abc'), false)
  assert.equal(paste(svg), true)
  await until(() => $('#importPreview'))
  $('#importTitle').value = 'Vector'
  await call('transfer:create')
  assert.equal(await w.run('doc.name'), 'Vector')
  assert.equal(await w.run('workspace.tabs.length'), 3)
  await w.run("importFile({name:'Copy.forma',text:async()=>JSON.stringify({...doc,name:'Copy'})})")
  assert.equal(await w.run('doc.name'), 'Copy')
  const beforeTheme = await w.run('JSON.stringify(doc)')
  await call('theme:dark')
  assert.equal(d.documentElement.dataset.theme, 'dark')
  assert.equal((await w.run("rpc('workspace')")).theme, 'dark')
  colorPreference.matches = true
  colorPreference.listener()
  await call('theme:light')
  assert.equal(d.documentElement.dataset.theme, 'light')
  colorPreference.listener()
  assert.equal(d.documentElement.dataset.theme, 'light')
  await call('theme:system')
  assert.equal(d.documentElement.dataset.theme, 'dark')
  colorPreference.matches = false
  colorPreference.listener()
  assert.equal(d.documentElement.dataset.theme, 'light')
  assert.equal(await w.run('JSON.stringify(doc)'), beforeTheme)
  assert.equal((await w.run("rpc('workspace')")).theme, 'system')
  await call('close')
  await call('backups')
  assert.ok($('#backupPanel'))
  await call('backupNow')
  assert.ok($('#backupSnapshot'))
  assert.ok(d.querySelectorAll('[data-c^="recoverBackup:"]').length >= 4)
  const originalID = await w.run('doc.id')
  await call('recoverBackup:' + originalID)
  assert.equal(await w.run('doc.name'), 'Copy · Восстановлено')
  assert.notEqual(await w.run('doc.id'), originalID)
  assert.equal(await w.run('workspace.tabs.length'), 5)
  await w.run("addNode({id:'untouched',name:'Unchanged',type:'rect',x:200,y:15,w:40,h:30})")
  await w.run("addNode({id:'moving',name:'Moving rectangle',type:'rect',x:10,y:15,w:40,h:30,fill:'#345CF4'})")
  const untouched = $('[data-node="untouched"]')
  await w.run("changeProp('x',20)")
  assert.equal($('[data-node="untouched"]'), untouched)
  await w.run("changeProp('x',10)")
  await call('anim:toggle')
  assert.ok($('#animationTimeline'))
  await call('anim:key')
  await w.run('seekAnimation(500)')
  await until(() => w.run('animationPoses.moving'))
  await w.run("changeProp('x',110)")
  assert.equal(await w.run('obj("moving").x'), 10)
  assert.equal(await w.run('obj("moving").keyframes[1].values.x'), 110)
  await until(() => w.run('currentAnimationPose()'))
  const canvas = $('#stage')
  canvas.setPointerCapture = () => {}
  await w.run('z=1')
  $('[data-node="moving"]').dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true, clientX: 100 }))
  canvas.dispatchEvent(new w.MouseEvent('pointermove', { bubbles: true, clientX: 120 }))
  canvas.dispatchEvent(new w.MouseEvent('pointerup', { bubbles: true, clientX: 120 }))
  await until(() => w.run('obj("moving").keyframes[1].values.x === 130'))
  assert.equal(await w.run('obj("moving").x'), 10)
  await call('undo')
  await w.run('seekAnimation(250)')
  await until(() => w.run('Math.abs(animationPoses.moving.x-60)<0.001'))
  const scale = $('#animationScrub')
  await call('anim:zoomIn')
  assert.equal($('#animationZoom').textContent, '150%')
  await call('anim:fit')
  assert.equal($('#animationZoom').textContent, '100%')
  assert.equal($('#animationScrub'), scale)
  key($('.timeline-resize'), 'ArrowUp')
  assert.match($('main').style.getPropertyValue('--timeline-height'), /px$/)
  const tracks = $('#animationTracks')
  const originalKey = $('[data-anim-key="500"]')
  originalKey.parentElement.getBoundingClientRect = () => ({ width: 1000 })
  tracks.setPointerCapture = () => {}
  const pointer = (node, type, clientX, shiftKey = false) =>
    node.dispatchEvent(new w.MouseEvent(type, { bubbles: true, clientX, shiftKey }))
  pointer(originalKey, 'pointerdown', 500)
  pointer(tracks, 'pointermove', 580, true)
  pointer(tracks, 'pointerup', 580)
  await until(() => w.run('timelineKey(obj("moving"))?.time === 600'))
  await call('undo')
  const marker = $('[data-anim-key="500"]')
  marker.click()
  assert.equal(d.activeElement, marker)
  assert.ok($('[data-c="anim:delete"] use').getAttribute('href').endsWith('i-trash'))
  await call('anim:copy')
  await w.run('seekAnimation(700)')
  await call('anim:paste')
  assert.equal(await w.run('obj("moving").keyframes.at(-1).values.x'), 110)
  const time = $('#animationKeyTime')
  time.value = 800
  time.dispatchEvent(new w.Event('change'))
  await until(() => w.run('timelineKey(obj("moving"))?.time === 800'))
  const easing = $('#animationEasing')
  easing.value = 'ease-in-out'
  easing.dispatchEvent(new w.Event('change'))
  await until(() => w.run('timelineKey(obj("moving"))?.easing === "ease-in-out"'))
  $('[data-anim-key="800"]').click()
  assert.equal(key(d.activeElement, 'Delete'), false)
  await until(() => w.run('obj("moving")?.keyframes.length === 2'))
  await call('undo')
  assert.equal(await w.run('obj("moving").keyframes.at(-1).time'), 800)
  await call('redo')
  assert.equal(await w.run('obj("moving").keyframes.at(-1).time'), 500)
  $('[data-anim-key="0"]').click()
  $('[data-anim-key="500"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true, shiftKey: true }))
  assert.equal(d.querySelectorAll('.timeline-marker.current').length, 2)
  await call('anim:curve')
  $('[data-curve="0"]').value = '0.2'
  await call('anim:curveSave')
  assert.equal(await w.run('obj("moving").keyframes[1].curve[0]'), 0.2)
  await call('anim:delete')
  assert.equal(await w.run('obj("moving").keyframes.length'), 0)
  await call('undo')
  await call('anim:loop')
  assert.equal($('[data-c="anim:loop"]').getAttribute('aria-pressed'), 'true')
  await call('anim:export')
  assert.ok($('#animationFormat option[value="gif"]'))
  await call('close')
  await call('anim:close')
  assert.equal(await w.run('animationTime'), 0)
  assert.equal(await w.run('obj("moving").x'), 10)
  const keyed = (await w.run("rpc('load')")).doc
  await call('prototype')
  assert.ok(d.querySelector('#props [data-prop="transitionDuration"]'))
  assert.ok(d.querySelector('#props option[value="smart"]'))
  assert.ok(!$('#toast').textContent.includes('before initialization'))
  await call('design')
  assert.ok(JSON.stringify(keyed).includes('keyframes'))
  await call('mcp')
  const client = $('#mcpClient')
  function chooseMcp(id) {
    client.value = id
    client.dispatchEvent(new w.Event('change'))
    return $('#mcpConfig').textContent
  }
  assert.match(chooseMcp('claude'), /^claude mcp add --transport stdio --scope user forma -- /)
  assert.match(chooseMcp('opencode'), /^opencode mcp add forma --global -- /)
  assert.equal(JSON.parse(chooseMcp('opencode1')).mcp.forma.command[1], '--mcp')
  assert.equal(JSON.parse(chooseMcp('vscode')).servers.forma.type, 'stdio')
  assert.equal(JSON.parse(chooseMcp('cursor')).mcpServers.forma.args[0], '--mcp')
  const scope = $('#mcpScope')
  scope.value = await w.run('doc.id')
  scope.dispatchEvent(new w.Event('change'))
  assert.deepEqual(JSON.parse($('#mcpConfig').textContent).mcpServers.forma.args, [
    '--mcp',
    '--file',
    scope.value,
  ])
  $('#mcpCheck').click()
  await until(() => $('#mcpStatus').textContent.includes('Проектов: 1.'))
  await call('close')
  const targetProject = await w.run('doc.id')
  await w.run("openFile('new',{name:'Component kit'})")
  await w.run(
    "addNode({id:'library-button',name:'Library button',type:'component',w:120,h:40,fill:'#345CF4',children:[]})",
  )
  const sourceProject = await w.run('doc.id')
  await call('switchTab:' + targetProject)
  await call('componentLibraries')
  const libraryFile = $('#componentLibraryFile')
  libraryFile.value = sourceProject
  libraryFile.dispatchEvent(new w.Event('change'))
  await until(() => $('#componentLibraryMaster').value === 'library-button')
  $('#componentLibraryInsert').click()
  await until(() => w.run('one()?.type === "instance"'))
  assert.ok(
    await w.run(
      "doc.children.some((pg) => pg.componentLibrary && pg.children[0].libraryOrigin.id === 'library-button')",
    ),
  )
  await call('undo')
  assert.equal(await w.run('doc.children.some((pg) => pg.componentLibrary)'), false)
  await w.run('persistSpace(true)')
  const savedPost = w.ipc.postMessage
  let closed = false
  w.ipc.postMessage = (raw) => {
    if (JSON.parse(raw).action === 'shutdown') {
      closed = true
      return
    }
    savedPost(raw)
  }
  const rename = w.run("edit([update(doc.id,{name:'Saved before close'})])")
  await w.run('prepareClose()')
  await rename
  assert.equal(closed, true)
  assert.equal((await w.run("rpc('load')")).doc.name, 'Saved before close')
  console.log('Navigation, projects, tabs, SVG import, backup recovery and save-before-close passed.')
}
const timeout = setTimeout(() => {
  proc.kill()
  process.exitCode = 1
  console.error('Timeout')
}, 25000)
proc.on('close', () => {
  clearTimeout(timeout)
  fs.rmSync(home, { force: true, recursive: true })
})
proc.on('error', (e) => {
  console.error(e)
  process.exitCode = 1
})
test()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    w.close()
    proc.stdin.end()
  })
