export const TAP_SLOP_PX = 18
export const TAP_MAX_MS = 500

export type TrackpadAction =
  | { type: 'mouse.move'; dx: number; dy: number }
  | { type: 'mouse.click'; button: 'left' }
  | { type: 'mouse.scroll'; dy: number }

interface PointerSample {
  x: number
  y: number
}

export class TrackpadGesture {
  private startX = 0
  private startY = 0
  private lastX = 0
  private lastY = 0
  private startAt = 0
  private dragging = false
  private scrolling = false
  private active = false
  private readonly pointers = new Map<number, PointerSample>()

  pointerDown(id: number, x: number, y: number, now = Date.now()): TrackpadAction[] {
    this.pointers.set(id, { x, y })
    if (this.pointers.size === 1) {
      this.active = true
      this.dragging = false
      this.scrolling = false
      this.startX = x
      this.startY = y
      this.lastX = x
      this.lastY = y
      this.startAt = now
      return []
    }
    this.scrolling = true
    this.dragging = false
    this.lastX = x
    this.lastY = y
    return []
  }

  pointerMove(id: number, x: number, y: number): TrackpadAction[] {
    if (!this.pointers.has(id) || !this.active) {
      return []
    }
    this.pointers.set(id, { x, y })
    const dx = x - this.lastX
    const dy = y - this.lastY
    this.lastX = x
    this.lastY = y

    if (this.pointers.size >= 2 || this.scrolling) {
      this.scrolling = true
      return dy === 0 ? [] : [{ type: 'mouse.scroll', dy }]
    }

    const distance = Math.hypot(x - this.startX, y - this.startY)
    if (!this.dragging && distance <= TAP_SLOP_PX) {
      return []
    }
    this.dragging = true
    if (dx === 0 && dy === 0) {
      return []
    }
    return [{ type: 'mouse.move', dx: dx * 1.35, dy: dy * 1.35 }]
  }

  pointerUp(id: number, now = Date.now()): TrackpadAction[] {
    const existed = this.pointers.delete(id)
    if (!existed || !this.active) {
      return []
    }
    if (this.pointers.size > 0) {
      return []
    }

    const elapsed = now - this.startAt
    const shouldClick = !this.dragging && !this.scrolling && elapsed <= TAP_MAX_MS
    this.active = false
    this.dragging = false
    this.scrolling = false
    return shouldClick ? [{ type: 'mouse.click', button: 'left' }] : []
  }

  pointerCancel(id: number): void {
    this.pointers.delete(id)
    if (this.pointers.size === 0) {
      this.active = false
      this.dragging = false
      this.scrolling = false
    }
  }
}
