// Move these lines to change playback order. No rebuild needed.
const photoOrder = [
  'DSC01583.JPG',
  'IMG_7249.JPG',
  'IMG_7697.JPG',
  'IMG_8509.JPG',
  'IMG_8290.JPG',
  'IMG_8513.JPG',
  'IMG_7912.jpg',
  'IMG_8662.JPG',
]

function decode(buffer) {
  if (typeof Float16Array !== 'undefined') return new Float32Array(new Float16Array(buffer))
  // Finite half-precision values for browsers without Float16Array.
  return Float32Array.from(new Uint16Array(buffer), bits => {
    const exponent = (bits >> 10) & 31
    const fraction = bits & 1023
    const value = exponent ? (1024 + fraction) * 2 ** (exponent - 25) : fraction * 2 ** -24
    return bits & 32768 ? -value : value
  })
}

function renderer(canvas) {
  const {width, height} = canvas
  const context = canvas.getContext('2d')
  const image = context.createImageData(width, height)
  const rgb = new Float64Array(width * height * 3)
  let current, count = 0
  return (vectors, target) => {
    if (current !== vectors || target < count / 2) {
      current = vectors
      count = 0
      rgb.fill(0)
    }
    const step = target > count ? 1 : -1
    while (count !== target) {
      const component = step > 0 ? count : count - 1
      for (let c = 0; c < 3; c++) {
        const start = (3 * component + c) * (width + height)
        let i = c
        for (let y = 0; y < height; y++) {
          const scale = step * vectors[start + y]
          for (let x = 0; x < width; x++, i += 3) {
            rgb[i] += scale * vectors[start + height + x]
          }
        }
      }
      count += step
    }
    for (let i = 0, p = 0; i < rgb.length; p += 4) {
      image.data[p] = rgb[i++]
      image.data[p + 1] = rgb[i++]
      image.data[p + 2] = rgb[i++]
      image.data[p + 3] = 255
    }
    context.putImageData(image, 0, 0)
  }
}

export function setup(button, dialog, open) {
  const preview = button.querySelector('canvas')
  const caption = button.querySelector('#preview-rank')
  const render = renderer(preview)
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const photos = [...photoOrder]
  let factors, upcoming
  let loading = false
  let index = 0
  const max = 64
  let rank = 1
  let visible = false
  let timer
  let phase = 0

  function paint() {
    render(factors, rank)
    caption.textContent = '· Rank ' + rank
  }

  function animate() {
    clearInterval(timer)
    if (!visible || document.hidden || dialog.open || !photos.length) return
    if (!factors) {
      prepare()
      return
    }
    if (motion.matches) return
    prepare()
    timer = setInterval(() => {
      // Spend more time at low ranks where each step changes the image most.
      phase = (phase + 1) % 160
      if (phase === 0 && upcoming) {
        factors = upcoming
        upcoming = null
        rank = 1
        paint()
        prepare()
        return
      }
      const t = 1 - Math.abs(phase - 80) / 80
      const next = 1 + Math.round((max - 1) * t * t)
      if (next !== rank) {
        rank = next
        paint()
      }
    }, 55)
  }

  function show() {
    const {stage, options} = open()
    clearInterval(timer)
    const canvas = preview.cloneNode()
    canvas.className = 'reconstruction'
    canvas.setAttribute('aria-label', 'Low-rank photo reconstruction')
    stage.append(canvas)
    options.innerHTML = '<label class="rank-control">Rank <input type="range" min="1"><output></output></label>'
    const slider = options.querySelector('input')
    const output = options.querySelector('output')
    slider.max = max
    slider.value = rank
    const draw = renderer(canvas)
    slider.oninput = () => {
      const k = slider.valueAsNumber
      draw(factors, k)
      output.value = k + ' / ' + max
    }
    slider.oninput()
    slider.focus()
  }

  button.disabled = true
  caption.textContent = '· Loading…'
  async function load(name) {
    const url = new URL('./memorabilia/rank-data/' + encodeURIComponent(name) + '.bin', import.meta.url)
    const response = await fetch(url)
    if (!response.ok) throw Error('HTTP ' + response.status)
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength !== max * 3 * (preview.width + preview.height) * 2) {
      throw Error('Unexpected SVD data size')
    }
    return decode(buffer)
  }

  // Preload one photo while the current one plays.
  async function prepare() {
    if (loading || upcoming || (factors && photos.length < 2)) return
    loading = true
    try {
      const result = await load(photos[index])
      index = (index + 1) % photos.length
      if (factors) {
        upcoming = result
        return
      }
      factors = result
      rank = motion.matches ? 12 : 1
      paint()
      button.disabled = false
      button.onclick = show
    } catch (error) {
      console.warn('Skipping photo', photos[index], error)
      photos.splice(index, 1)
      if (!photos.length) caption.textContent = '· Preview unavailable'
      else index %= photos.length
    } finally {
      loading = false
    }
    animate()
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    animate()
  })
  observer.observe(button)
  dialog.addEventListener('close', animate)
  document.addEventListener('visibilitychange', animate)
  motion.addEventListener('change', animate)
}
