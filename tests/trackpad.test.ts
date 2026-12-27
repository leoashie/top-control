import { describe, expect, it } from 'vitest'
import { TAP_MAX_MS, TAP_SLOP_PX, TrackpadGesture } from '../src/phone/src/trackpad'

describe('phone trackpad tap detection', () => {
  it('treats an iPhone tap with finger jitter as a left click', () => {
    const gesture = new TrackpadGesture()
    expect(gesture.pointerDown(1, 100, 200, 1000)).toEqual([])
    expect(gesture.pointerMove(1, 108, 209)).toEqual([])
    expect(gesture.pointerMove(1, 111, 206)).toEqual([])
    expect(Math.hypot(11, 6)).toBeLessThanOrEqual(TAP_SLOP_PX)
    expect(gesture.pointerUp(1, 1000 + 320)).toEqual([{ type: 'mouse.click', button: 'left' }])
  })

  it('does not click when the finger drags past the tap slop', () => {
    const gesture = new TrackpadGesture()
    gesture.pointerDown(1, 40, 40, 0)
    const moves = gesture.pointerMove(1, 40 + TAP_SLOP_PX + 8, 40)
    expect(moves.some((action) => action.type === 'mouse.move')).toBe(true)
    expect(gesture.pointerUp(1, 80)).toEqual([])
  })

  it('does not click a long press', () => {
    const gesture = new TrackpadGesture()
    gesture.pointerDown(1, 10, 10, 0)
    expect(gesture.pointerUp(1, TAP_MAX_MS + 1)).toEqual([])
  })

  it('scrolls with two pointers and does not click on release', () => {
    const gesture = new TrackpadGesture()
    gesture.pointerDown(1, 20, 40, 0)
    gesture.pointerDown(2, 20, 80, 10)
    expect(gesture.pointerMove(2, 20, 96)).toEqual([{ type: 'mouse.scroll', dy: 16 }])
    expect(gesture.pointerUp(2, 40)).toEqual([])
    expect(gesture.pointerUp(1, 50)).toEqual([])
  })
})
