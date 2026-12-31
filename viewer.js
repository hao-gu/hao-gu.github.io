const dialog = document.querySelector('dialog')
const stage = document.querySelector('#stage')
const options = document.querySelector('#options')
const picker = document.querySelector('#file')
const title = document.querySelector('#viewer-title')
let cleanup, session
function clear() {
  session?.abort()
  cleanup?.()
  cleanup = undefined
  stage.replaceChildren()
  options.replaceChildren()
}
function error(message) {
  stage.textContent = message
}
async function show(input, name) {
  clear()
  session = new AbortController()
  const {signal} = session
  title.textContent = name
  dialog.showModal()
  const local = input instanceof File
  const ext = (local ? input.name : input).split('.').pop().toLowerCase()
  if (ext === 'ply' || ext === 'splat') {
    stage.textContent = 'Loading splats…'
    try {
      const {mount} = await import('./splat.js')
      if (local && input.size > 512*1024*1024) throw Error('Please use a splat file under 512 MB.')
      const file = local ? input : await fetch(input, {signal})
      if (!local && !file.ok) throw Error('Could not load this splat.')
      const data = await file.arrayBuffer()
      if (!signal.aborted) cleanup = mount(stage, options, data, ext)
    } catch (e) {
      if (!signal.aborted) error(e.message)
    }
    return
  }
  if (ext === 'pdf') {
    const frame = document.createElement('iframe')
    frame.title = name
    const url = local ? URL.createObjectURL(input) : input
    frame.src = url
    stage.append(frame)
    if (local) cleanup = () => URL.revokeObjectURL(url)
    return
  }
  const video = local ? input.type.startsWith('video/') || ['mp4','webm','mov'].includes(ext) : ext === 'mp4'
  const node = document.createElement(video ? 'video' : 'img')
  if (video) {
    node.controls = true
    node.playsInline = true
    node.loop = true
    node.autoplay = !local
    node.muted = !local
  } else node.alt = name
  const src = local ? URL.createObjectURL(input) : input
  cleanup = () => {
    node.onerror = null
    if (video) node.pause()
    node.removeAttribute('src')
    if (video) node.load()
    if (local) URL.revokeObjectURL(src)
  }
  node.onerror = () => { if (!signal.aborted) error('This file cannot be displayed. Try a browser-supported image or video, a .splat file, or a binary Gaussian .ply file.') }
  node.src = src
  stage.append(node)
}
document.querySelectorAll('[data-file]').forEach(button => {
  button.onclick = e => {
    if (button.matches("a") && button.getAttribute("href") !== button.dataset.file) return
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    show(button.dataset.file, button.dataset.title)
  }
})
if (picker) document.querySelector('#open')?.addEventListener('click', () => picker.click())
if (picker) picker.onchange = () => {
  const file = picker.files[0]
  if (file) show(file, file.name)
  picker.value = ''
}
document.querySelector('#close').onclick = () => dialog.close()
dialog.onclose = clear
const demo = document.querySelector('#low-rank')
if (demo) {
  import('./rank.js').then(({setup}) => setup(demo, dialog, () => {
    clear()
    title.textContent = demo.dataset.title
    dialog.showModal()
    return {stage, options}
  }))
}
dialog.onclick = event => {
  if (event.target !== dialog) return
  const r = dialog.getBoundingClientRect()
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close()
}
