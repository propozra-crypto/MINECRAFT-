import { memo, useEffect, useMemo, useState } from 'react';
import { BLOCKS } from '../engine/blocks';
import { tileDataURL } from '../engine/atlas';
import type { HudState } from '../engine/game';

interface Props {
  state: HudState;
  atlas: HTMLCanvasElement;
  onSelectSlot: (i: number) => void;
  onPause: () => void;
}

function Hearts({ value }: { value: number }) {
  const items = [];
  for (let i = 0; i < 10; i++) {
    const hp = value - i * 2;
    items.push(
      <span key={i} className={hp <= 0 ? 'dim' : ''}>
        {hp >= 2 ? '♥' : hp === 1 ? '♡' : '♥'}
      </span>,
    );
  }
  return <div className="hearts">{items}</div>;
}

function Food({ value }: { value: number }) {
  const items = [];
  for (let i = 0; i < 10; i++) {
    const v = value - i * 2;
    items.push(
      <span key={i} className={v <= 0 ? 'dim' : ''} style={{ opacity: v === 1 ? 0.6 : undefined }}>
        🍖
      </span>,
    );
  }
  return <div className="food">{items}</div>;
}

export const HUD = memo(function HUD({ state, atlas, onSelectSlot, onPause }: Props) {
  const icons = useMemo(() => {
    const map = new Map<number, string>();
    for (let id = 1; id < BLOCKS.length; id++) map.set(id, tileDataURL(atlas, BLOCKS[id].faces[0]));
    return map;
  }, [atlas]);

  const [flash, setFlash] = useState(0);
  useEffect(() => {
    if (state.damageFlash > 0) setFlash(state.damageFlash);
  }, [state.damageFlash]);

  const ring = state.breakProgress > 0 ? state.breakProgress * 360 : 0;

  return (
    <div className="hud">
      {state.underwater && <div className="water-tint" />}
      {flash > 0 && performance.now() - flash < 500 && <div className="damage-flash" key={flash} />}

      <div className="crosshair" />
      {ring > 0 && (
        <div
          className="break-ring"
          style={{ background: `conic-gradient(rgba(255,255,255,0.85) ${ring}deg, rgba(0,0,0,0.25) ${ring}deg)` }}
        />
      )}

      {state.targetName && <div className="target-name">{state.targetName}</div>}

      <div className="debug">
        {state.fps} FPS · {state.chunks} чанков
        <br />
        XYZ: {state.position.x.toFixed(1)} / {state.position.y.toFixed(1)} / {state.position.z.toFixed(1)}
      </div>

      <button type="button" className="pause-btn" onClick={onPause} aria-label="Пауза">
        ⏸
      </button>

      {state.air < 1 && (
        <div className="air">
          <div style={{ width: `${state.air * 100}%` }} />
        </div>
      )}

      <div className="stats">
        <Hearts value={state.health} />
        <Food value={state.hunger} />
      </div>

      <div className="hotbar">
        {state.inventory.map((slot, i) => (
          <div
            key={i}
            className={`slot ${i === state.selectedSlot ? 'selected' : ''}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelectSlot(i);
            }}
          >
            {slot.id !== 0 && slot.count > 0 && (
              <>
                <img src={icons.get(slot.id)} alt={BLOCKS[slot.id].name} draggable={false} />
                <span className="count">{slot.count}</span>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
});
