import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Surface,
  SurfaceCanvas,
  createGpuDataTexture,
  getCanvasViewport,
  getGpuHostStats,
  stepGpuFrame,
} from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import { coverage, rowOffsets } from './live-paint.js'
import { projectionDriver } from './projection-material.js'
import { WIDTH, HEIGHT, CONTENT } from './scene-paint.js'
import { gridLayout, panelPose, panelHit } from './scene-space.js'
enableSnapdomCapture()

function maskPainter() {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = CONTENT
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const empty = new Uint8Array(4)
  return (texture, strips) => {
    if (!strips?.length) {
      texture.update(1, 1, empty)
      return
    }
    ctx.clearRect(0, 0, WIDTH, CONTENT)
    for (const { x, y, w, h, dir, size, fixed } of strips) {
      const outline = dir === 'radius' || dir === 'border' || dir === 'surface'
      const width = Math.max(2, w)
      const height = Math.max(2, h)
      const left = x + (w - width) / 2,
        top = y + (h - height) / 2
      ctx.beginPath()
      if (dir === 'ink') ctx.roundRect(left - 3, top - 2, width + 6, height + 4, 3)
      else if (dir === 'radius') ctx.roundRect(left, top, width, height, size)
      else ctx.rect(left, top, width, height)
      ctx.lineWidth = outline ? 2.5 : 1.5
      ctx.setLineDash(fixed ? [5, 4] : [])
      ctx.strokeStyle = fixed ? '#f3bd74' : '#88bdff'
      if (!outline) {
        ctx.fillStyle = fixed ? '#fab75220' : dir === 'ink' ? '#66a7ff26' : '#509dff62'
        ctx.fill()
      }
      ctx.stroke()
    }
    const bytes = ctx.getImageData(0, 0, WIDTH, CONTENT).data
    texture.update(WIDTH, CONTENT, new Uint8Array(bytes.buffer))
  }
}

let serial = 0
export function mountRenderer(host, labels, scene, ready, failed, onView) {
  const id = 'inbox-projections-' + ++serial
  const root = createRoot(host)
  const count = labels.length
  const textures = labels.map(() => createGpuDataTexture())
  const originals = labels.map(() => createGpuDataTexture())
  const masks = labels.map(() => createGpuDataTexture())
  const paintMask = maskPainter()
  const weights = labels.map(() => createGpuDataTexture('r8unorm'))
  const noTint = [0, 0, 0, 0]
  let tint = noTint
  let prepared = null
  let current = []
  for (const texture of weights) texture.update(1, 1, new Uint8Array(1))
  let regions = [],
    selected = null
  function updateMasks() {
    if (selected) masks.forEach((mask, i) => paintMask(mask, regions[i]?.get(selected)))
  }
  for (const tex of [...textures, ...originals, ...masks]) tex.update(1, 1, new Uint8Array([22, 24, 28, 255]))
  const surfaces = labels.map((label, index) => {
    const driver = projectionDriver(
      textures[0],
      textures[index],
      originals[index],
      masks[0],
      masks[index],
      weights[0],
      weights[index],
    )
    return { label, index, driver, shown: false, pose: null }
  })
  let renderer,
    closed = false,
    complete = false,
    dataReady = false,
    paintId = 0
  let queued = false,
    waiting,
    startFrame,
    lastDraw = performance.now()
  function schedule() {
    if (closed || !renderer || queued || waiting) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (closed || !renderer) return
      if (renderer.framesInFlight() >= 2) {
        waiting = renderer.onFrameComplete(() => {
          waiting = undefined
          schedule()
        })
        return
      }
      const time = performance.now()
      stepGpuFrame(id, time - lastDraw)
      lastDraw = time
    })
  }
  function prepare() {
    if (closed || complete) return
    schedule()
    startFrame = requestAnimationFrame(prepare)
  }
  const sizeObserver = new ResizeObserver(schedule)
  sizeObserver.observe(host)
  function check() {
    if (complete || closed || !dataReady || !renderer || !surfaces.every(s => s.shown)) return
    schedule()
    complete = true
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (closed) return
        if (renderer.validationErrors.length) {
          failed(renderer.validationErrors.join(' '))
          return
        }
        host.style.opacity = '1'
        ready()
      }),
    )
  }
  let grid
  function sheet(entry) {
    const { index, driver, label } = entry
    const draw = ctx => {
      const vp = ctx.viewport
      if (!grid || grid.width !== vp.width || grid.height !== vp.height) {
        grid = { ...gridLayout(count, vp.width, vp.height), width: vp.width, height: vp.height }
      }
      const { zoom, panX, panY } = scene
      const stable =
        entry.pose &&
        entry.progress === scene.progress &&
        entry.depth === scene.depth &&
        entry.width === vp.width &&
        entry.height === vp.height
      const p = stable ? entry.pose : panelPose(index, count, scene.progress, scene.depth, vp, grid)
      if (!stable)
        Object.assign(entry, {
          pose: p,
          progress: scene.progress,
          depth: scene.depth,
          width: vp.width,
          height: vp.height,
        })
      if (index === 0 && (!stable || zoom !== entry.zoom)) onView(p.natural, p.visible)
      ctx.setPose(p.pose)
      const alpha = p.opacity
      const offset = scene.scroll
      driver.writeUniforms(ctx.material, {
        camera: [zoom, (2 * panX) / vp.width, (-2 * panY) / vp.height, 0],
        view: [WIDTH, p.visible, offset, CONTENT],
        modes: [index === 0 && scene.diff === 3 ? 1 : p.amount, scene.diff, alpha, p.fan],
        tint,
        cut: [scene.threshold, scene.gain, selected ? 1 : 0, 0],
      })
      if (index === 0) paintId++
      if (stable && zoom === entry.zoom && panX === entry.panX && panY === entry.panY) return
      Object.assign(entry, { zoom, panX, panY })
      const x = vp.width / 2 + (p.x - vp.width / 2) * zoom + panX
      const y = vp.height / 2 + (p.y - vp.height / 2) * zoom + panY
      label.style.maxWidth = Math.max(0, WIDTH * p.natural * zoom) + 'px'
      const transform =
        'translate3d(' + Math.round(x) + 'px,' + Math.round(y - 21) + 'px,0) translateX(' + -100 * p.labelSide + '%)'
      const opacity = String(index === 0 ? 1 : scene.progress < 0.22 ? 0 : alpha)
      if (label.style.transform !== transform) label.style.transform = transform
      if (label.style.opacity !== opacity) label.style.opacity = opacity
    }
    const status = value => {
      if (closed) return
      entry.shown = value.presentation === 'scene' && value.sceneReady
      label.dataset.status = value.reason ?? value.waitingFor ?? value.presentation ?? 'starting'
      if (!value.supported) failed(value.reason)
      check()
    }
    return (
      <div className="planeOrigin" key={index}>
        <Surface
          canvasId={id}
          size={[WIDTH, HEIGHT]}
          placement="manual"
          inScene
          refresh="manual"
          resolution={1}
          pointerEvents="none"
          renderOrder={count - index}
          pixelSnap={false}
          materialFactory={driver.factory}
          onFrame={draw}
          onStatusChange={status}
        >
          <div style={{ width: WIDTH, height: HEIGHT, backgroundColor: '#191c22' }} />
        </Surface>
      </div>
    )
  }
  const onReady = r => {
    renderer = r
    prepare()
    host.dataset.adapter = r.isFallbackAdapter ? 'software' : 'hardware'
    host.dataset.gpu = r.device.adapterInfo?.architecture ?? 'WebGPU'
    r.device.addEventListener('uncapturederror', e => {
      if (!closed) failed(e.error.message)
    })
    check()
  }
  root.render(
    <SurfaceCanvas
      id={id}
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
      fov={38}
      overscan={-1}
      frameloop="manual"
      softwareRendering="allow"
      onReady={onReady}
      onRendererLost={failed}
    >
      {surfaces.map(sheet)}
    </SurfaceCanvas>,
  )
  return {
    update(images, baseline) {
      if (closed) return
      if (images.length !== count) throw Error('Incomplete projection set')
      for (const [i, image] of images.entries())
        if (current[i] !== image) textures[i].update(image.width, image.height, image.bytes)
      current = images
      prepared = null
      tint = noTint
      if (baseline)
        for (const [i, image] of baseline.entries()) originals[i].update(image.width, image.height, image.bytes)
      regions = images.map(image => image.regions)
      updateMasks()
      dataReady = true
      schedule()
      check()
    },
    previewSpacing(key, change) {
      prepared = null
      for (const [i, image] of current.entries()) rowOffsets(weights[i], image, key, change)
      tint = [0, 0, 0, 2]
      schedule()
    },
    preview(key, from, to) {
      if (prepared !== key) {
        for (const [i, image] of current.entries()) coverage(weights[i], image, key, from)
        prepared = key
      }
      tint = [...to.map((v, i) => (v - from[i]) / 255), 1]
      schedule()
    },
    highlight(key) {
      if (closed || key === selected) return
      selected = key
      updateMasks()
      schedule()
    },
    request() {
      if (!closed) schedule()
    },
    hit(x, y) {
      const vp = getCanvasViewport(id)
      return vp
        ? panelHit(
            x,
            y,
            vp,
            surfaces.map(s => s.pose),
            scene,
          )
        : null
    },
    stats() {
      return {
        ...getGpuHostStats(id),
        paintId,
        errors: renderer?.validationErrors ?? [],
        poses: surfaces.map(s => s.pose?.pose),
      }
    },
    close() {
      closed = true
      cancelAnimationFrame(startFrame)
      sizeObserver.disconnect()
      waiting?.()
      root.unmount()
      for (const texture of [...textures, ...originals, ...masks, ...weights]) texture.dispose()
    },
  }
}
