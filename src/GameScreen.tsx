import { useCallback, useEffect, useRef, useState } from 'react'
import { VoxelEngine, type HudSnapshot } from './game/engine'
import { settingsStore, type Settings } from './game/settings'
import { sound } from './game/audio'
import { Hud } from './ui/Hud'
import { LookLayer, TouchControls } from './ui/Controls'
import { PauseMenu } from './ui/PauseMenu'
import {
  getPlayerName,
  loadPlayerState,
  savePlayerState,
  saveWorldBlocks,
  type WorldRow,
} from './lib/supabase'
import {
  loadLocalPlayer,
  newLocalId,
  saveLocalPlayer,
  saveLocalWorld,
} from './lib/localStore'

interface GameScreenProps {
  world: WorldRow
  settings: Settings
  onSettingsChange: (patch: Partial<Settings>) => void
  onExit: () => void
}

type Overlay = 'none' | 'pause'

export function GameScreen({ world, settings, onSettingsChange, onExit }: GameScreenProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<VoxelEngine | null>(null)
  const worldRef = useRef<WorldRow>(world)

  const [hud, setHud] = useState<HudSnapshot | null>(null)
  const [overlay, setOverlay] = useState<Overlay>('none')
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [lastSaved, setLastSaved] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [flyMode, setFlyMode] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const touchMove = useRef({ forward: 0, strafe: 0 })
  const keys = useRef(new Set<string>())
  const jumpHeld = useRef(false)
  const sneakHeld = useRef(false)
  const mineHeld = useRef(false)
  const savedSnapshot = useRef('')
  const playerName = useRef(getPlayerName())

  // Local drafts get an id on first save so reopening keeps the same world.
  useEffect(() => {
    if (!world.id) worldRef.current = { ...world, id: newLocalId() }
    else worldRef.current = world
    savedSnapshot.current = JSON.stringify(world.modified_blocks ?? {})
  }, [world])

  // ---------------------------------------------------------------- engine
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    sound.unlock()
    sound.setEnabled(settings.sound)

    const engine = new VoxelEngine(container, {
      seed: world.seed,
      settings: settingsStore.get(),
      worldId: world.id || null,
      callbacks: { onHud: (next) => setHud(next) },
    })
    engineRef.current = engine
    engine.setModifiedBlocks(world.modified_blocks ?? {})
    engine.start()

    let cancelled = false
    void loadPlayerState(world.id, playerName.current)
      .then((state) => {
        if (cancelled || !state) return
        if (state.position && Number.isFinite(state.position.x)) engine.setPlayerTransform(state.position)
        if (Array.isArray(state.inventory?.hotbar) && state.inventory.hotbar.length > 0) {
          engine.setHotbar(state.inventory.hotbar, state.inventory.selected ?? 0)
        }
        engine.setHealthHunger(state.health ?? 20, state.hunger ?? 20)
      })
      .catch(() => {
        /* offline: fall back to the IndexedDB snapshot */
        void loadLocalPlayer(worldRef.current.id).then((record) => {
          if (cancelled || !record) return
          engine.setPlayerTransform(record.position)
          engine.setHotbar(record.inventory.hotbar, record.inventory.selected)
          engine.setHealthHunger(record.health, record.hunger)
        })
      })
      .finally(() => {
        if (!cancelled) setReady(true)
      })

    return () => {
      cancelled = true
      engine.dispose()
      engineRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world.id, world.seed])

  useEffect(() => {
    engineRef.current?.applySettings(settings)
  }, [settings])

  // ------------------------------------------------------------- persistence
  const persist = useCallback(async (silent = false) => {
    const engine = engineRef.current
    if (!engine) return
    const active = worldRef.current
    const snapshot = engine.getSnapshot()
    const blocks = engine.getModifiedBlocks()
    const serialised = JSON.stringify(blocks)
    const inventory = { hotbar: snapshot.hotbar, selected: snapshot.selected }

    if (!silent) setSaving(true)
    try {
      // Always write the local snapshot - it works offline.
      await saveLocalWorld({
        id: active.id,
        name: active.name || 'Мир',
        seed: active.seed,
        modified_blocks: blocks,
        updated_at: new Date().toISOString(),
      })
      await saveLocalPlayer({
        world_id: active.id,
        position: snapshot.position,
        inventory,
        health: snapshot.health,
        hunger: snapshot.hunger,
        updated_at: new Date().toISOString(),
      })

      if (!active.id.startsWith('local-')) {
        if (serialised !== savedSnapshot.current) {
          await saveWorldBlocks(active.id, blocks)
          savedSnapshot.current = serialised
        }
        await savePlayerState(
          active.id,
          playerName.current,
          snapshot.position,
          inventory,
          snapshot.health,
          snapshot.hunger,
        )
      }
      setLastSaved(new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }))
      setSaveError(null)
    } catch (error) {
      // Local save already succeeded, so never block gameplay on network errors.
      setSaveError(error instanceof Error ? error.message : 'Не удалось сохранить')
    } finally {
      if (!silent) setSaving(false)
    }
  }, [])

  useEffect(() => {
    const interval = window.setInterval(() => void persist(true), 20000)
    const onHidden = () => {
      if (document.visibilityState === 'hidden') void persist(true)
    }
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onHidden)
      void persist(true)
    }
  }, [persist])

  // ----------------------------------------------------------- input plumbing
  const syncMove = useCallback(() => {
    const engine = engineRef.current
    if (!engine) return
    const k = keys.current
    const kbForward = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0)
    const kbStrafe = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0)
    engine.setMoveInput({
      forward: Math.max(-1, Math.min(1, touchMove.current.forward + kbForward)),
      strafe: Math.max(-1, Math.min(1, touchMove.current.strafe + kbStrafe)),
      jump: jumpHeld.current || k.has(' '),
      sneak: sneakHeld.current || k.has('shift'),
      sprint: k.has('control'),
      mine: mineHeld.current,
    })
  }, [])

  const onMove = useCallback(
    (vector: { forward: number; strafe: number }) => {
      touchMove.current = vector
      syncMove()
    },
    [syncMove],
  )

  const onJump = useCallback(
    (pressed: boolean) => {
      jumpHeld.current = pressed
      syncMove()
    },
    [syncMove],
  )

  const onSneak = useCallback(
    (pressed: boolean) => {
      sneakHeld.current = pressed
      syncMove()
    },
    [syncMove],
  )

  const onMine = useCallback(
    (pressed: boolean) => {
      mineHeld.current = pressed
      syncMove()
    },
    [syncMove],
  )

  const onPlace = useCallback(() => {
    const engine = engineRef.current
    if (!engine) return
    sound.unlock()
    engine.queuePlace()
  }, [])

  const onLook = useCallback((dx: number, dy: number) => {
    engineRef.current?.lookDelta(dx, dy)
  }, [])

  const toggleFly = useCallback(() => {
    const engine = engineRef.current
    if (!engine) return
    const next = !engine.isFlying()
    engine.setFlyMode(next)
    setFlyMode(next)
  }, [])

  const pauseGame = useCallback(() => {
    setOverlay('pause')
    if (document.pointerLockElement) document.exitPointerLock()
    mineHeld.current = false
    jumpHeld.current = false
    sneakHeld.current = false
    touchMove.current = { forward: 0, strafe: 0 }
    engineRef.current?.setMoveInput({ forward: 0, strafe: 0, jump: false, sneak: false, mine: false })
  }, [])

  // Keyboard, pointer lock and desktop mouse.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      if (key === 'escape') {
        if (document.pointerLockElement) document.exitPointerLock()
        setOverlay((prev) => (prev === 'none' ? 'pause' : prev))
        setSettingsOpen(false)
        return
      }
      if (key.length === 1 && '12345678'.includes(key)) {
        engineRef.current?.selectHotbar(Number(key) - 1)
        return
      }
      if (key === 'f') {
        toggleFly()
        return
      }
      keys.current.add(key)
      if (key === ' ') event.preventDefault()
      syncMove()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      keys.current.delete(event.key.toLowerCase())
      syncMove()
    }
    const onBlur = () => {
      keys.current.clear()
      jumpHeld.current = false
      sneakHeld.current = false
      mineHeld.current = false
      syncMove()
    }
    const onMouseMove = (event: MouseEvent) => {
      if (document.pointerLockElement) engineRef.current?.lookDelta(event.movementX, event.movementY)
    }
    const onMouseDown = (event: MouseEvent) => {
      if (!document.pointerLockElement) return
      if (event.button === 0) onMine(true)
      if (event.button === 2) onPlace()
    }
    const onMouseUp = (event: MouseEvent) => {
      if (event.button === 0) onMine(false)
    }
    const onWheel = (event: WheelEvent) => {
      if (!document.pointerLockElement) return
      const engine = engineRef.current
      if (!engine) return
      const { selectedIndex } = engine.getHotbarAndSelection()
      engine.selectHotbar(selectedIndex + (event.deltaY > 0 ? 1 : -1))
    }
    const onContextMenu = (event: MouseEvent) => {
      if ((event.target as HTMLElement)?.closest('.game-root')) event.preventDefault()
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('contextmenu', onContextMenu)
    window.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('wheel', onWheel)
    }
  }, [onMine, onPlace, toggleFly, syncMove])

  // Freeze input while a menu is open.
  useEffect(() => {
    if (overlay === 'none' && !settingsOpen) return
    keys.current.clear()
    jumpHeld.current = false
    sneakHeld.current = false
    mineHeld.current = false
    touchMove.current = { forward: 0, strafe: 0 }
    engineRef.current?.setMoveInput({ forward: 0, strafe: 0, jump: false, sneak: false, mine: false })
  }, [overlay, settingsOpen])

  const paused = overlay !== 'none' || settingsOpen

  return (
    <div className="game-root">
      <div className="canvas-host" ref={containerRef} />

      <LookLayer
        onLook={onLook}
        onActivate={() => {
          sound.unlock()
          if (!paused) engineRef.current?.requestPointerLock()
        }}
      />

      <Hud
        hud={hud}
        visible={!paused}
        onSelectSlot={(index) => engineRef.current?.selectHotbar(index)}
        onPause={pauseGame}
        onToggleFly={toggleFly}
        flyMode={flyMode}
        saving={saving}
        lastSaved={lastSaved}
      />

      <TouchControls
        scheme={settings.scheme}
        onMove={onMove}
        onJump={onJump}
        onSneak={onSneak}
        onMine={onMine}
        onPlace={onPlace}
        disabled={paused}
      />

      {saveError ? <div className="toast error">Supabase: {saveError}</div> : null}
      {!ready || (hud?.chunksLoaded ?? 0) < 4 ? (
        <div className="loading-veil">
          <div className="spinner" />
          <span>Генерация мира…</span>
        </div>
      ) : null}

      {paused ? (
        <PauseMenu
          worldName={worldRef.current.name || world.name}
          seed={world.seed}
          settings={settings}
          settingsOpen={settingsOpen}
          onOpenSettings={() => setSettingsOpen(true)}
          onCloseSettings={() => setSettingsOpen(false)}
          onSettingsChange={onSettingsChange}
          onResume={() => {
            setOverlay('none')
            setSettingsOpen(false)
            sound.unlock()
          }}
          onSave={async () => {
            await persist(false)
          }}
          onExit={async () => {
            await persist(true)
            onExit()
          }}
          stats={engineRef.current?.stats ?? null}
        />
      ) : null}

      <div className="desktop-hint">
        ПК: клик по миру — захват мыши · WASD — ходьба · ЛКМ — ломать · ПКМ — ставить · 1–8 — слоты · F — полёт ·
        Esc — пауза
      </div>
    </div>
  )
}
