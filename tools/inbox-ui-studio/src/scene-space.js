import { planeScale, planeToScreen, screenToPlane } from '@petepetrash/munari/gpu'
import { WIDTH, HEIGHT } from './scene-paint.js'

const lerp = (a, b, f) => a + (b - a) * f
const smooth = t => t * t * (3 - 2 * t)
const clamp = v => Math.min(1, Math.max(0, v))
function point() {
  return {
    x: 0,
    y: 0,
    z: 0,
    set(x, y, z) {
      this.x = x
      this.y = y
      this.z = z
      return this
    },
  }
}

const gutter = 10
const label = 21
const margin = 8

export function gridLayout(count, w, h) {
  let best
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols)
    const width = Math.max(1, (w - 2 * margin - (cols - 1) * gutter) / cols)
    const height = Math.max(1, (h - 2 * margin - (rows - 1) * gutter) / rows - label)
    const fit = Math.min(width / WIDTH, height / HEIGHT)
    if (!best || fit > best.fit) best = { cols, rows, width, height, fit }
  }
  const { cols, rows, width, height } = best
  const scale = Math.min(width / WIDTH, height / 320, 2)
  const visible = Math.min(680, height / scale)
  const stepX = WIDTH * scale + gutter
  const stepY = visible * scale + label + gutter
  return { cols, rows, scale, visible, stepX, stepY }
}

export function panelPose(i, count, progress, depth, vp, grid) {
  const { width: w, height: h, left, top, cameraZ } = vp
  const { cols, rows, stepX, stepY } = grid
  const row = Math.floor(i / cols)
  const inRow = Math.min(cols, count - row * cols)
  const base = Math.max(0.12, Math.min((w - 60) / WIDTH, (h - 100) / HEIGHT, 1.34))
  const across = (i % cols) - (inRow - 1) / 2
  const gridX = w * 0.5 + across * stepX
  const gridY = h * 0.5 + (row - (rows - 1) / 2) * stepY + label / 2
  const index = i / (count - 1)
  const fanSize = Math.min((w * 0.36) / WIDTH, (h * 0.63) / HEIGHT, 1.09)
  const fanX = w / 2 + (index - 0.5) * Math.max(40, w - fanSize * WIDTH - 74) * (depth / 1.15)
  const fanY = h / 2 + (index - 0.5) * Math.min(160, h * 0.22) * depth + 8
  const stagger = 0.07 * index
  const opening = smooth(clamp((progress - stagger) / (0.5 - stagger)))
  const closing = smooth(clamp((progress - 0.5) / (0.5 - stagger)))
  const fan = opening * (1 - closing)
  const x = lerp(lerp(w * 0.5, fanX, opening), gridX, closing)
  const y = lerp(lerp(h * 0.5 + 8, fanY, opening), gridY, closing)
  const z = (0.15 - 0.36 * index) * cameraZ * fan * depth
  const yaw = -0.6 * fan * depth
  const center = screenToPlane(left + x, top + y, vp, z, point())
  const natural = lerp(lerp(base, fanSize, opening), grid.scale, closing)
  const visible = lerp(HEIGHT, grid.visible, smooth(clamp(2 * progress - 1)))
  const scale = natural / planeScale(cameraZ, z)
  const pose = { x: center.x, y: center.y, z, ry: yaw, sx: scale, sy: (scale * visible) / HEIGHT }
  const labelSide = smooth(clamp((fan - 0.08) / 0.75))
  const tagX = WIDTH * scale * (labelSide - 0.5)
  const labelAt = planeToScreen(
    { x: center.x + Math.cos(yaw) * tagX, y: center.y + (visible * scale) / 2, z: z - Math.sin(yaw) * tagX },
    vp,
  )
  return {
    pose,
    scale,
    visible,
    natural,
    yaw,
    labelSide,
    x: labelAt.x - left,
    y: labelAt.y - top,
    amount: i === 0 ? 0 : smooth(clamp((progress - 0.05 - 0.12 * index) / 0.33)),
    opacity: i === 0 ? 1 : smooth(clamp(opening * 3.6)),
    fan,
  }
}

function localPoint(x, y, vp, plane) {
  const { pose, scale, yaw } = plane
  const ray = screenToPlane(x, y, vp, pose.z, point())
  const slope = (vp.cameraX - (x - vp.left - vp.width / 2)) / vp.cameraZ
  const axis = (ray.x - pose.x) / (Math.cos(yaw) + slope * Math.sin(yaw))
  const hit = screenToPlane(x, y, vp, pose.z - Math.sin(yaw) * axis, point())
  return { x: axis / scale + WIDTH / 2, y: plane.visible / 2 - (hit.y - pose.y) / scale }
}

export function panelHit(x, y, vp, panels, view) {
  const { zoom, panX, panY } = view
  const midX = vp.left + vp.width / 2,
    midY = vp.top + vp.height / 2
  for (const [index, plane] of panels.entries()) {
    if (!plane || plane.opacity < 0.4) continue
    const project = (cx, cy) =>
      localPoint(midX + (cx - midX - panX) / zoom, midY + (cy - midY - panY) / zoom, vp, plane)
    const p = project(x, y)
    if (p.x < 0 || p.x > WIDTH || p.y < 0 || p.y > plane.visible) continue
    return { ...p, index, project, height: plane.visible, amount: plane.amount }
  }
  return null
}
