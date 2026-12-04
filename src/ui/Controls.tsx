import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ControlScheme } from '../game/settings'

export interface MoveVector {
  forward: number
  strafe: number
}

interface TouchControlsProps {
  scheme: ControlScheme
  onMove: (vector: MoveVector) => void
  onJump: (pressed: boolean) => void
  onSneak: (pressed: boolean) => void
  onMine: (pressed: boolean) => void
  onPlace: () => void
  disabled?: boolean
}

/**
 * Movement + action controls.
 *  - "pe": 8-way cross pad on the left, jump in the centre, break/place on the right.
 *  - "floating": analog joystick on the left, round action buttons on the right.
 * Every control uses pointer events with capture so multi-touch works
 * (walk + look + jump at the same time).
 */
export function TouchControls({
  scheme,
  onMove,
  onJump,
  onSneak,
  onMine,
  onPlace,
  disabled,
}: TouchControlsProps) {
  if (disabled) return null
  return scheme === 'pe' ? (
    <PeControls onMove={onMove} onJump={onJump} onSneak={onSneak} onMine={onMine} onPlace={onPlace} />
  ) : (
    <FloatingControls onMove={onMove} onJump={onJump} onSneak={onSneak} onMine={onMine} onPlace={onPlace} />
  )
}

interface InnerProps {
  onMove: (vector: MoveVector) => void
  onJump: (pressed: boolean) => void
  onSneak: (pressed: boolean) => void
  onMine: (pressed: boolean) => void
  onPlace: () => void
}

// --------------------------------------------------------------- classic PE

const PE_SIZE = 148

function PeControls({ onMove, onJump, onSneak, onMine, onPlace }: InnerProps) {
  const [active, setActive] = useState<string[]>([])
  const activeRef = useRef(new Set<string>())
  const padRef = useRef<HTMLDivElement>(null)

  const sync = useCallback(() => {
    const dirs = activeRef.current
    let forward = 0
    let strafe = 0
    if (dirs.has('up')) forward += 1
    if (dirs.has('down')) forward -= 1
    if (dirs.has('right')) strafe += 1
    if (dirs.has('left')) strafe -= 1
    onMove({ forward, strafe })
    setActive(Array.from(dirs))
  }, [onMove])

  // Drag across the pad moves between arrow cells (no need to lift the finger).
  const handlePointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.type === 'pointerdown') {
      event.currentTarget.setPointerCapture?.(event.pointerId)
      const pad = padRef.current
      if (!pad) return
      const rect = pad.getBoundingClientRect()
      const dx = event.clientX - (rect.left + rect.width / 2)
      const dy = event.clientY - (rect.top + rect.height / 2)
      activeRef.current.clear()
      if (Math.abs(dx) > Math.abs(dy)) {
        activeRef.current.add(dx > 0 ? 'right' : 'left')
      } else {
        activeRef.current.add(dy > 0 ? 'down' : 'up')
      }
      sync()
    } else if (event.type === 'pointerup' || event.type === 'pointercancel') {
      activeRef.current.clear()
      sync()
    }
  }

  // Cleanup when unmounting mid-press.
  useEffect(
    () => () => {
      activeRef.current.clear()
      onMove({ forward: 0, strafe: 0 })
    },
    [onMove],
  )

  useEffect(() => {
    document.body.classList.add('controls-pe')
    return () => document.body.classList.remove('controls-pe')
  }, [])

  return (
    <>
      {/* 8-way arrow cross */}
      <div
        className="pe-pad"
        ref={padRef}
        onPointerDown={handlePointer}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          const pad = padRef.current
          if (!pad) return
          const rect = pad.getBoundingClientRect()
          const dx = event.clientX - (rect.left + rect.width / 2)
          const dy = event.clientY - (rect.top + rect.height / 2)
          if (Math.hypot(dx, dy) < PE_SIZE * 0.16) return
          const next = new Set<string>()
          if (Math.abs(dx) > Math.abs(dy) * 0.6) next.add(dx > 0 ? 'right' : 'left')
          if (Math.abs(dy) > Math.abs(dx) * 0.6) next.add(dy > 0 ? 'down' : 'up')
          if (next.size !== activeRef.current.size || Array.from(next).some((d) => !activeRef.current.has(d))) {
            activeRef.current = next
            sync()
          }
        }}
        onPointerUp={handlePointer}
        onPointerCancel={handlePointer}
        onPointerLeave={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) return
          activeRef.current.clear()
          sync()
        }}
      >
        <span className={'pe-arrow up' + (active.includes('up') ? ' lit' : '')}>▲</span>
        <span className={'pe-arrow left' + (active.includes('left') ? ' lit' : '')}>◀</span>
        <span className={'pe-arrow right' + (active.includes('right') ? ' lit' : '')}>▶</span>
        <span className={'pe-arrow down' + (active.includes('down') ? ' lit' : '')}>▼</span>
      </div>

      {/* center jump */}
      <button
        type="button"
        className="action-btn jump center-jump"
        onPointerDown={(event) => {
          event.preventDefault()
          onJump(true)
        }}
        onPointerUp={() => onJump(false)}
        onPointerCancel={() => onJump(false)}
        onPointerLeave={() => onJump(false)}
      >
        <span className="btn-glyph">⇧</span>
        <span className="btn-caption">Прыжок</span>
      </button>

      {/* right action cluster */}
      <div className="action-cluster right-cluster">
        <button
          type="button"
          className="action-btn mine"
          onPointerDown={(event) => {
            event.preventDefault()
            onMine(true)
          }}
          onPointerUp={() => onMine(false)}
          onPointerCancel={() => onMine(false)}
          onPointerLeave={() => onMine(false)}
        >
          <span className="btn-glyph">⛏</span>
          <span className="btn-caption">Ломать</span>
        </button>
        <button
          type="button"
          className="action-btn place"
          onPointerDown={(event) => {
            event.preventDefault()
            onPlace()
          }}
        >
          <span className="btn-glyph">▣</span>
          <span className="btn-caption">Ставить</span>
        </button>
        <button type="button" className="action-btn sneak" onPointerDown={() => onSneak(true)} onPointerUp={() => onSneak(false)}>
          <span className="btn-glyph">▤</span>
          <span className="btn-caption">Сесть</span>
        </button>
      </div>
    </>
  )
}

// ------------------------------------------------------------ floating stick

function FloatingControls({ onMove, onJump, onSneak, onMine, onPlace }: InnerProps) {
  const baseRef = useRef<HTMLDivElement>(null)
  const [knob, setKnob] = useState({ x: 0, y: 0 })
  const pointerId = useRef<number | null>(null)
  const origin = useRef({ x: 0, y: 0 })
  const [active, setActive] = useState(false)
  const moveRef = useRef(onMove)
  moveRef.current = onMove

  const compute = (clientX: number, clientY: number) => {
    const dx = clientX - origin.current.x
    const dy = clientY - origin.current.y
    const maxRadius = 52
    const dist = Math.hypot(dx, dy)
    const clamped = Math.min(dist, maxRadius)
    const angle = Math.atan2(dy, dx)
    const kx = Math.cos(angle) * clamped
    const ky = Math.sin(angle) * clamped
    setKnob({ x: kx, y: ky })
    const deadzone = 0.16
    const nx = kx / maxRadius
    const ny = ky / maxRadius
    const magnitude = Math.hypot(nx, ny)
    if (magnitude < deadzone) {
      moveRef.current({ forward: 0, strafe: 0 })
      return
    }
    const scale = Math.min(1, (magnitude - deadzone) / (1 - deadzone))
    moveRef.current({ forward: -ny * scale, strafe: nx * scale })
  }

  const release = useCallback(() => {
    pointerId.current = null
    setActive(false)
    setKnob({ x: 0, y: 0 })
    moveRef.current({ forward: 0, strafe: 0 })
  }, [])

  useEffect(() => {
    document.body.classList.add('controls-floating')
    return () => {
      document.body.classList.remove('controls-floating')
    }
  }, [])

  return (
    <>
      <div
        className={'joystick' + (active ? ' active' : '')}
        ref={baseRef}
        onPointerDown={(event) => {
          event.preventDefault()
          pointerId.current = event.pointerId
          event.currentTarget.setPointerCapture(event.pointerId)
          const rect = event.currentTarget.getBoundingClientRect()
          origin.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
          setActive(true)
          compute(event.clientX, event.clientY)
        }}
        onPointerMove={(event) => {
          if (pointerId.current !== event.pointerId) return
          compute(event.clientX, event.clientY)
        }}
        onPointerUp={(event) => {
          if (pointerId.current !== event.pointerId) return
          release()
        }}
        onPointerCancel={() => release()}
      >
        <div className="joystick-ring" />
        <div className="joystick-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
        <span className="joystick-label">Ходьба</span>
      </div>

      <div className="action-cluster right-cluster floating-cluster">
        <button
          type="button"
          className="action-btn jump"
          onPointerDown={(event) => {
            event.preventDefault()
            onJump(true)
          }}
          onPointerUp={() => onJump(false)}
          onPointerCancel={() => onJump(false)}
          onPointerLeave={() => onJump(false)}
        >
          <span className="btn-glyph">⇧</span>
          <span className="btn-caption">Прыжок</span>
        </button>
        <button
          type="button"
          className="action-btn mine"
          onPointerDown={(event) => {
            event.preventDefault()
            onMine(true)
          }}
          onPointerUp={() => onMine(false)}
          onPointerCancel={() => onMine(false)}
          onPointerLeave={() => onMine(false)}
        >
          <span className="btn-glyph">⛏</span>
          <span className="btn-caption">Ломать</span>
        </button>
        <button
          type="button"
          className="action-btn place"
          onPointerDown={(event) => {
            event.preventDefault()
            onPlace()
          }}
        >
          <span className="btn-glyph">▣</span>
          <span className="btn-caption">Ставить</span>
        </button>
        <button
          type="button"
          className="action-btn sneak small-btn"
          onPointerDown={() => onSneak(true)}
          onPointerUp={() => onSneak(false)}
          onPointerLeave={() => onSneak(false)}
        >
          <span className="btn-glyph">▤</span>
        </button>
      </div>
    </>
  )
}

/**
 * Full-screen invisible layer that turns swipes into camera rotation.
 * Mouse presses also bubble up through `onActivate`, which the game uses to
 * grab the pointer lock.
 */
export function LookLayer({
  onLook,
  onActivate,
}: {
  onLook: (dx: number, dy: number) => void
  onActivate?: () => void
}) {
  const last = useRef<{ id: number; x: number; y: number } | null>(null)
  const multi = useRef(new Set<number>())

  const handlers = useMemo(
    () => ({
      onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
        // On touch devices the left third belongs to the movement controls; the
        // rest of the screen rotates the camera (spec: swipe on the right side).
        const touch = event.pointerType !== 'mouse'
        if (touch && event.clientX < window.innerWidth * 0.32) return
        multi.current.add(event.pointerId)
        if (last.current) return
        last.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
        event.currentTarget.setPointerCapture?.(event.pointerId)
        if (!touch) onActivate?.()
      },
      onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
        const current = last.current
        if (!current || current.id !== event.pointerId) return
        const dx = event.clientX - current.x
        const dy = event.clientY - current.y
        current.x = event.clientX
        current.y = event.clientY
        onLook(dx, dy)
      },
      onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
        multi.current.delete(event.pointerId)
        if (last.current?.id === event.pointerId) {
          const nextId = multi.current.values().next().value
          last.current = nextId === undefined ? null : { id: nextId, x: event.clientX, y: event.clientY }
        }
      },
      onPointerCancel: () => {
        multi.current.clear()
        last.current = null
      },
    }),
    [onLook, onActivate],
  )

  // Desktop: drag with the mouse also rotates the camera.
  return <div className="look-layer" {...handlers} />
}
