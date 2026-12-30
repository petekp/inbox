import { $, page, say, DATA, plainName } from './workspace.js'
import { diff, toFile, fromFile } from './source.js'
export function designFiles({ remember, resetHistory, changed, drawControls }) {
  const fileText = (values = page.values) => JSON.stringify(toFile(values, DATA.sources, DATA.base), null, 2) + '\n'
  const storageKey = 'inbox-design:' + DATA.base
  let linked = null
  function keep() {
    try {
      localStorage.setItem(storageKey, fileText())
    } catch {}
    try {
      history.replaceState(
        null,
        '',
        Object.keys(page.values).length
          ? '#' + encodeURIComponent(JSON.stringify(toFile(page.values, DATA.sources, DATA.base)))
          : location.pathname + location.search,
      )
    } catch {}
  }
  function checkedValues({ values, unknown, stale, review }) {
    const rejected = [...unknown, ...stale].map(plainName)
    if (rejected.length) review.push('Unknown or changed settings in ' + rejected.join(', ') + '.')
    if (review.length) throw new Error(review.join(' '))
    return values
  }
  function parseDesign(text) {
    if (!text.trim()) throw new Error('The design file is empty.')
    return checkedValues(fromFile(text, DATA.sources, DATA.base))
  }
  function applyDesign(values, startHistory = false) {
    page.values = values
    if (startHistory) resetHistory()
    else remember()
    page.isBefore = false
    changed()
    drawControls()
  }
  function take(text, from) {
    try {
      const values = parseDesign(text)
      disconnect()
      showFileStatus()
      applyDesign(values)
      say('Loaded ' + from + '.')
    } catch (error) {
      say('Could not load ' + from + '. ' + fileError(error))
    }
  }
  const download = () => {
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([fileText()], { type: 'application/json' })),
      download: 'inbox-ui-studio.json',
    })
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    say('Requested a download of inbox-ui-studio.json.')
  }

  const share = $('#share')
  const openSync = $('#openSync')
  const saveSync = $('#saveSync')
  const stopSync = $('#stopSync')
  const types = [{ accept: { 'application/json': ['.json'] } }]
  const appTitle = document.title
  const fileStatus = $('#fileStatus')
  const syncDetails = $('#syncDetails')
  const warning = $('#syncWarning')

  function showFileStatus(name = '', state = '', reason = '') {
    for (const row of [fileStatus, syncDetails]) {
      row.hidden = !name
      row.querySelector('bdi').textContent = name
      row.querySelector('span').textContent = state
      row.classList.toggle('saving', state === 'Saving…')
      row.classList.toggle('failed', !!reason)
    }
    fileStatus.title = name ? name + ' · ' + (reason || state) : ''
    warning.hidden = !reason
    warning.textContent = reason
    document.title = name ? state + ' · ' + name + ' · ' + appTitle : appTitle
  }

  function markEdited() {
    if (!linked?.ready || linked.saving || linked.browser === fileText()) return
    linked.saving = true
    showFileStatus(linked.handle.name, 'Saving…')
  }

  function syncButtons() {
    const syncing = !!linked?.ready
    openSync.hidden = syncing || typeof window.showOpenFilePicker !== 'function'
    saveSync.hidden = syncing || typeof window.showSaveFilePicker !== 'function'
    openSync.disabled = saveSync.disabled = !!linked
    stopSync.hidden = !syncing
  }
  function disconnect() {
    clearTimeout(linked?.timer)
    linked = null
    syncButtons()
  }
  function fileError(error) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError')
      return 'File access was denied. Your edits are still in the browser.'
    if (error.name === 'NoModificationAllowedError')
      return 'The file is read-only or in use. Your edits are still in the browser.'
    if (error.name === 'NotFoundError') return 'The file was moved or deleted. Your edits are still in the browser.'
    if (error.name === 'SyntaxError') return 'The file contains invalid JSON.'
    return error.message
  }
  const read = async handle => (await handle.getFile()).text()
  const conflict = 'The file also changed. Your edits are still in the browser.'

  async function write(session, content) {
    const writer = await session.handle.createWritable()
    try {
      await writer.write(content)
      const latest = await read(session.handle)
      if (session !== linked) {
        await writer.abort()
        return
      }
      if (latest !== session.disk) throw new Error(conflict)
      session.committing = writer.close()
      await session.committing
      session.committing = null
      session.disk = session.browser = content
    } catch (error) {
      await writer.abort().catch(() => {})
      throw error
    }
  }

  async function poll(session) {
    if (linked !== session) return
    try {
      const content = await read(session.handle)
      if (linked !== session) return
      const browser = fileText()
      if (content !== session.disk) {
        if (browser !== session.browser) throw new Error(conflict)
        const values = parseDesign(content)
        session.disk = content
        session.browser = fileText(values)
        applyDesign(values)
        if (share.open) refreshReview()
        say('Loaded ' + session.handle.name + '.')
      } else if (browser !== session.browser) {
        await write(session, browser)
      }
      if (linked !== session) return
      if (session.saving && session.browser === fileText()) {
        session.saving = false
        showFileStatus(session.handle.name, 'Saved')
      }
      session.timer = setTimeout(() => poll(session), 300)
    } catch (error) {
      if (linked !== session) return
      const unsaved = session.browser !== fileText()
      const reason = fileError(error)
      disconnect()
      showFileStatus(session.handle.name, unsaved ? 'Not saved' : 'Sync stopped', reason)
      if (!share.open) say('Sync stopped. ' + reason)
    }
  }

  async function openAndSync(session) {
    const [handle] = await window.showOpenFilePicker({ types, multiple: false })
    const disk = await read(handle)
    const values = parseDesign(disk)
    if (linked !== session) return
    const permission = await handle.requestPermission({ mode: 'readwrite' })
    if (permission !== 'granted') throw new Error('Allow editing to sync, or use Open file to load a copy.')
    if (linked !== session) return
    if ((await read(handle)) !== disk) throw new Error('The file changed while opening. Open it again.')
    if (linked !== session) return
    applyDesign(values, true)
    Object.assign(session, { handle, disk, browser: fileText() })
  }

  async function saveAndSync(session) {
    const handle = await window.showSaveFilePicker({ suggestedName: 'inbox-ui-studio.json', types })
    const disk = await read(handle)
    if (linked !== session) return
    if (disk !== '') throw new Error('Choose a new filename, or use Open and sync to load an existing design.')
    Object.assign(session, { handle, disk })
    showFileStatus(handle.name, 'Saving…')
    await write(session, fileText())
  }

  async function pick(start) {
    if (linked) return
    const session = { ready: false }
    linked = session
    syncButtons()
    $('#dialogResult').textContent = ''
    try {
      await start(session)
      if (linked !== session) return
      session.ready = true
      syncButtons()
      share.close()
      session.saving = session.browser !== fileText()
      showFileStatus(session.handle.name, session.saving ? 'Saving…' : 'Saved')
      poll(session)
    } catch (error) {
      if (linked !== session) return
      disconnect()
      if (session.handle) showFileStatus(session.handle.name, 'Not saved', fileError(error))
      else if (error.name !== 'AbortError') say('Could not start sync. ' + fileError(error))
    }
  }

  function refreshReview() {
    const n = Object.keys(page.values).length
    const changes = diff(page.values, DATA.sources)
    $('#share pre').textContent = changes || 'No changes yet.'
    $('#copyDiff').disabled = !changes
    $('#changesTitle').textContent = n ? 'Changes (' + n + ')' : 'Design file'
    if (!$('#share details').open) $('#share textarea').value = n ? fileText() : ''
  }

  function openShare() {
    $('#share details').open = false
    refreshReview()
    $('#dialogResult').textContent = ''
    share.showModal()
  }

  fileStatus.onclick = openShare
  $('#shareButton').onclick = openShare
  $('#save').onclick = download
  syncButtons()
  share.addEventListener('close', () => {
    if (linked && !linked.ready) {
      if (linked.handle) showFileStatus()
      disconnect()
    }
  })
  openSync.onclick = () => pick(openAndSync)
  saveSync.onclick = () => pick(saveAndSync)
  stopSync.onclick = async () => {
    const session = linked
    if (session.committing) {
      try {
        await session.committing
      } catch {
        return
      }
      if (linked !== session) return
    }
    if (session.browser !== fileText())
      showFileStatus(session.handle.name, 'Not saved', 'Sync stopped before saving finished.')
    else showFileStatus()
    disconnect()
    say('File sync stopped.')
  }
  const copy = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text)
      say('Copied the ' + what + '.')
    } catch {
      if (what === 'file') $('#share details').open = true
      say('The browser did not allow the copy. Select the text instead.')
    }
  }
  $('#copy').onclick = () => copy(fileText(), 'file')
  $('#copyDiff').onclick = () => copy(diff(page.values, DATA.sources), 'code change')
  $('#openText').onclick = () => {
    share.close()
    take($('#share textarea').value, 'the text')
  }
  $('#open').onchange = async e => {
    const f = e.target.files[0]
    if (f) {
      share.close()
      take(await f.text(), f.name)
    }
    e.target.value = ''
  }

  addEventListener('dragover', e => e.preventDefault())
  addEventListener('drop', async e => {
    e.preventDefault()
    const f = e.dataTransfer.files[0]
    if (f) take(await f.text(), f.name)
  })

  {
    let start = null
    try {
      start = JSON.parse(decodeURIComponent(location.hash.slice(1)))
    } catch {}
    try {
      if (start && typeof start === 'object') {
        page.values = checkedValues(fromFile(start, DATA.sources, DATA.base))
      } else {
        const t = localStorage.getItem(storageKey)
        if (t) page.values = checkedValues(fromFile(t, DATA.sources, DATA.base))
      }
    } catch (error) {
      say('Could not restore your edits. ' + error.message)
    }
  }

  return { keep, markEdited }
}
