import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Game } from '../engine/game';
import type { ControlScheme } from '../lib/settings';
import type { GameMode } from '../lib/supabase';

interface Props {
  game: Game;
  scheme: ControlScheme;
  mode: GameMode;
  flying: boolean;
}

const DOUBLE_TAP_MS = 300;

/** Returns a function that reports true on the second tap within DOUBLE_TAP_MS. */
function useDoubleTap(): () => boolean {
  const last = useRef(0);
  return () => {
    const now = performance.now();
    const isDouble = now - last.current < DOUBLE_TAP_MS;
    last.current = isDouble ? 0 : now;
    return isDouble;
  };
}

const HOLD_MS = 220;
const MOVE_THRESHOLD = 10;

/* ------------------------------------------------------------------ */
/* Look area: swipe rotates camera; in classic mode tap = place, hold = break */
/* ------------------------------------------------------------------ */
function LookArea({ game, classic }: { game: Game; classic: boolean }) {
  const ptr = useRef<{
    id: number;
    sx: number;
    sy: number;
    lx: number;
    ly: number;
    moved: boolean;
    t0: number;
    breaking: boolean;
    timer: number;
  } | null>(null);

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (ptr.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const state = {
      id: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      moved: false,
      t0: performance.now(),
      breaking: false,
      timer: 0,
    };
    if (classic) {
      state.timer = window.setTimeout(() => {
        if (ptr.current === state && !state.moved) {
          state.breaking = true;
          game.breaking = true;
        }
      }, HOLD_MS);
    }
    ptr.current = state;
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = ptr.current;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.lx;
    const dy = e.clientY - p.ly;
    p.lx = e.clientX;
    p.ly = e.clientY;
    if (!p.moved && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > MOVE_THRESHOLD) {
      p.moved = true;
      if (!p.breaking && p.timer) window.clearTimeout(p.timer);
    }
    game.look(dx, dy);
  };

  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = ptr.current;
    if (!p || p.id !== e.pointerId) return;
    if (p.timer) window.clearTimeout(p.timer);
    if (p.breaking) {
      game.breaking = false;
    } else if (classic && !p.moved && performance.now() - p.t0 < HOLD_MS + 80 && e.type !== 'pointercancel') {
      game.place();
    }
    ptr.current = null;
  };

  return (
    <div
      className="look-area"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Classic PE D-pad with jump in the center                             */
/* ------------------------------------------------------------------ */
function DPad({ game }: { game: Game }) {
  const ref = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const [active, setActive] = useState({ up: false, down: false, left: false, right: false, jump: false });
  const doubleTap = useDoubleTap();

  const recompute = () => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const st = { up: false, down: false, left: false, right: false, jump: false };
    for (const p of pointers.current.values()) {
      const dx = p.x - cx;
      const dy = p.y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist < 32) {
        st.jump = true;
        continue;
      }
      if (-dy > dist * 0.38) st.up = true;
      if (dy > dist * 0.38) st.down = true;
      if (-dx > dist * 0.38) st.left = true;
      if (dx > dist * 0.38) st.right = true;
    }
    game.moveX = (st.right ? 1 : 0) - (st.left ? 1 : 0);
    game.moveZ = (st.up ? 1 : 0) - (st.down ? 1 : 0);
    game.jump = st.jump;
    setActive(st);
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = e.currentTarget.getBoundingClientRect();
    const dist = Math.hypot(e.clientX - (rect.left + rect.width / 2), e.clientY - (rect.top + rect.height / 2));
    if (dist < 32 && doubleTap()) game.toggleFly();
    recompute();
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    recompute();
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    recompute();
  };

  useEffect(
    () => () => {
      game.moveX = 0;
      game.moveZ = 0;
      game.jump = false;
    },
    [game],
  );

  return (
    <div ref={ref} className="dpad" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <div className={`key up ${active.up ? 'active' : ''}`}>▲</div>
      <div className={`key left ${active.left ? 'active' : ''}`}>◀</div>
      <div className={`key center ${active.jump ? 'active' : ''}`}>●</div>
      <div className={`key right ${active.right ? 'active' : ''}`}>▶</div>
      <div className={`key down ${active.down ? 'active' : ''}`}>▼</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Floating joystick: appears where the finger lands on the left half   */
/* ------------------------------------------------------------------ */
function FloatingJoystick({ game }: { game: Game }) {
  const [stick, setStick] = useState<{ ox: number; oy: number; dx: number; dy: number } | null>(null);
  const idRef = useRef<number | null>(null);
  const RADIUS = 55;

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (idRef.current !== null) return;
    idRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setStick({ ox: e.clientX, oy: e.clientY, dx: 0, dy: 0 });
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (idRef.current !== e.pointerId) return;
    setStick((s) => {
      if (!s) return s;
      let dx = e.clientX - s.ox;
      let dy = e.clientY - s.oy;
      const d = Math.hypot(dx, dy);
      if (d > RADIUS) {
        dx = (dx / d) * RADIUS;
        dy = (dy / d) * RADIUS;
      }
      const nx = dx / RADIUS;
      const ny = dy / RADIUS;
      const mag = Math.hypot(nx, ny);
      if (mag < 0.15) {
        game.moveX = 0;
        game.moveZ = 0;
      } else {
        game.moveX = nx;
        game.moveZ = -ny;
      }
      return { ...s, dx, dy };
    });
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (idRef.current !== e.pointerId) return;
    idRef.current = null;
    game.moveX = 0;
    game.moveZ = 0;
    setStick(null);
  };

  useEffect(
    () => () => {
      game.moveX = 0;
      game.moveZ = 0;
    },
    [game],
  );

  return (
    <div className="move-area" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      {!stick && <div className="joystick joystick-hint" />}
      {stick && (
        <div className="joystick" style={{ left: stick.ox - 75, top: stick.oy - 75 }}>
          <div className="thumb" style={{ transform: `translate(${stick.dx}px, ${stick.dy}px)` }} />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Action buttons for the joystick scheme                               */
/* ------------------------------------------------------------------ */
function HoldButton({
  className,
  label,
  icon,
  onChange,
  onTap,
}: {
  className: string;
  label: string;
  icon: string;
  onChange?: (down: boolean) => void;
  onTap?: () => void;
}) {
  const [down, setDown] = useState(false);
  return (
    <button
      type="button"
      className={`abtn ${className} ${down ? 'active' : ''}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDown(true);
        onChange?.(true);
        onTap?.();
      }}
      onPointerUp={() => {
        setDown(false);
        onChange?.(false);
      }}
      onPointerCancel={() => {
        setDown(false);
        onChange?.(false);
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="ico">{icon}</span>
      {label}
    </button>
  );
}

function ActionButtons({ game }: { game: Game }) {
  const doubleTap = useDoubleTap();
  useEffect(
    () => () => {
      game.jump = false;
      game.breaking = false;
    },
    [game],
  );
  return (
    <div className="action-buttons">
      <HoldButton
        className="jump"
        label="Прыжок"
        icon="⤒"
        onChange={(d) => (game.jump = d)}
        onTap={() => {
          if (doubleTap()) game.toggleFly();
        }}
      />
      <HoldButton className="break" label="Сломать" icon="⛏" onChange={(d) => (game.breaking = d)} />
      <HoldButton className="place" label="Поставить" icon="▣" onTap={() => game.place()} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Desktop fallback: WASD + mouse (pointer lock)                        */
/* ------------------------------------------------------------------ */
function useDesktopControls(game: Game) {
  useEffect(() => {
    const keys = new Set<string>();
    const apply = () => {
      game.moveX = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
      game.moveZ = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
      game.jump = keys.has('Space');
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code.startsWith('Digit')) {
        const n = Number(e.code.slice(5));
        if (n >= 1 && n <= 9) game.selectSlot(n - 1);
      }
      if (e.code === 'KeyF' && !e.repeat) game.toggleFly();
      if (e.code === 'ShiftLeft') game.flyDown = true;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].includes(e.code)) {
        keys.add(e.code);
        apply();
        e.preventDefault();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'ShiftLeft') game.flyDown = false;
      if (keys.delete(e.code)) apply();
    };
    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement) game.look(e.movementX, e.movementY);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (!document.pointerLockElement) return;
      if (e.button === 0) game.breaking = true;
      if (e.button === 2) game.place();
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) game.breaking = false;
    };
    const onBlur = () => {
      keys.clear();
      apply();
      game.breaking = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [game]);
}

/* Creative flight: ascend / descend buttons */
function FlyButtons({ game, offset }: { game: Game; offset: boolean }) {
  useEffect(
    () => () => {
      game.flyUp = false;
      game.flyDown = false;
    },
    [game],
  );
  return (
    <div className={`fly-buttons ${offset ? 'offset' : ''}`}>
      <HoldButton className="fly-up" label="Взлёт" icon="▲" onChange={(d) => (game.flyUp = d)} />
      <HoldButton className="fly-down" label="Вниз" icon="▼" onChange={(d) => (game.flyDown = d)} />
    </div>
  );
}

export function Controls({ game, scheme, mode, flying }: Props) {
  useDesktopControls(game);
  return (
    <div className="controls">
      <LookArea game={game} classic={scheme === 'classic'} />
      {mode === 'creative' && flying && <FlyButtons game={game} offset={scheme === 'joystick'} />}
      {scheme === 'classic' ? (
        <DPad game={game} />
      ) : (
        <>
          <FloatingJoystick game={game} />
          <ActionButtons game={game} />
        </>
      )}
    </div>
  );
}
