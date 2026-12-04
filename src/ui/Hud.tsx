import { useEffect, useMemo, useState } from 'react'
import { Block, blockDef } from '../game/blocks'
import { tileToDataUrl } from '../game/textures'
import type { HudSnapshot } from '../game/engine'

interface HudProps {
  hud: HudSnapshot | null
  onSelectSlot: (index: number) => void
  onPause: () => void
  onToggleFly: () => void
  flyMode: boolean
  visible: boolean
  saving: boolean
  lastSaved: string | null
}

/** Blocks whose icon gets prepared eagerly (keeps the hotbar snappy). */
const ICON_BLOCKS: Block[] = [
  Block.Grass,
  Block.Dirt,
  Block.Stone,
  Block.Cobblestone,
  Block.Sand,
  Block.OakLog,
  Block.Planks,
  Block.Glass,
  Block.Snow,
  Block.Sandstone,
  Block.Gravel,
  Block.OakLeaves,
  Block.Cactus,
  Block.CoalOre,
  Block.IronOre,
  Block.GoldOre,
  Block.DiamondOre,
  Block.Bedrock,
]

export function Hud({ hud, onSelectSlot, onPause, onToggleFly, flyMode, visible, saving, lastSaved }: HudProps) {
  const [icons, setIcons] = useState<Map<number, string>>(() => new Map())

  useEffect(() => {
    // Icons are painted once from the procedural atlas (16x16 pixels each).
    const map = new Map<number, string>()
    for (const block of ICON_BLOCKS) map.set(block, tileToDataUrl(blockDef(block).side))
    setIcons(map)
  }, [])

  const iconFor = useMemo(() => {
    const resolved = new Map<number, string>()
    if (hud) {
      for (const block of hud.hotbar) {
        const cached = icons.get(block)
        if (cached) resolved.set(block, cached)
      }
    }
    return resolved
  }, [hud, icons])

  if (!visible) return null

  const hearts = hud ? Math.ceil(hud.health / 2) : 10
  const hunger = hud ? Math.ceil(hud.hunger / 2) : 10

  return (
    <div className="hud">
      <div className="hud-top">
        <div className="hud-badges">
          <span className="badge">{hud ? hud.biome : '—'}</span>
          <span className="badge mono">
            {hud ? `${hud.position.x} ${hud.position.y} ${hud.position.z}` : '0 0 0'}
          </span>
          <span className="badge mono">{hud ? hud.fps : 0} FPS</span>
          <span className="badge save-badge">
            {saving ? 'Сохранение…' : lastSaved ? 'Сохранено ' + lastSaved : 'Локально'}
          </span>
        </div>
        <div className="hud-buttons">
          <button
            type="button"
            className={'icon-btn small-btn' + (flyMode ? ' active' : '')}
            onClick={onToggleFly}
            aria-label="Полёт"
            title="Режим полёта"
          >
            ✈
          </button>
          <button type="button" className="icon-btn" onClick={onPause} aria-label="Пауза">
            ⏸
          </button>
        </div>
      </div>

      <div className="crosshair" aria-hidden="true">
        <span />
        <span />
      </div>

      {hud?.miningProgress ? (
        <div className="mine-progress" style={{ opacity: Math.min(1, hud.miningProgress * 3) }}>
          <div className="mine-bar" style={{ width: Math.round(hud.miningProgress * 100) + '%' }} />
        </div>
      ) : null}

      {hud?.targetName ? <div className="target-name">{hud.targetName}</div> : null}

      <div className="hud-bottom">
        <div className="status-bars">
          <div className="hearts" aria-label={'Здоровье ' + (hud?.health ?? 20) + ' из 20'}>
            {Array.from({ length: 10 }, (_, i) => (
              <span key={i} className={'heart' + (i < hearts ? ' full' : '')}>
                ♥
              </span>
            ))}
          </div>
          <div className="hunger" aria-label={'Голод ' + (hud?.hunger ?? 20) + ' из 20'}>
            {Array.from({ length: 10 }, (_, i) => (
              <span key={i} className={'food' + (i < hunger ? ' full' : '')}>
                ●
              </span>
            ))}
          </div>
        </div>

        <div className="hotbar">
          {(hud?.hotbar ?? []).map((block, index) => (
            <button
              type="button"
              key={block + '-' + index}
              className={'slot' + (hud?.selected === index ? ' selected' : '')}
              onClick={() => onSelectSlot(index)}
              aria-label={blockDef(block).name}
            >
              {iconFor.get(block) ? (
                <img src={iconFor.get(block)} alt="" draggable={false} />
              ) : (
                <span className="slot-fallback">{blockDef(block).name.slice(0, 2)}</span>
              )}
              <span className="slot-index">{index + 1}</span>
            </button>
          ))}
        </div>
        {hud ? <div className="selected-name">{blockDef(hud.selected).name}</div> : null}
      </div>
    </div>
  )
}
