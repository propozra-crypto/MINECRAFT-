import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Settings } from './game/settings'
import { SettingsPanel } from './ui/SettingsPanel'
import {
  createWorld,
  deleteWorld,
  getPlayerName,
  listWorlds,
  pingSupabase,
  setPlayerName,
  type WorldRow,
} from './lib/supabase'
import { deleteLocalWorld, listLocalWorlds, newLocalId, saveLocalWorld } from './lib/localStore'
import { sound } from './game/audio'

interface MainMenuProps {
  settings: Settings
  onSettingsChange: (patch: Partial<Settings>) => void
  onPlay: (world: WorldRow) => void
}

function randomSeed(): number {
  return Math.floor(Math.random() * 2147483000) - 1000000
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

export function MainMenu({ settings, onSettingsChange, onPlay }: MainMenuProps) {
  const [worlds, setWorlds] = useState<WorldRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [online, setOnline] = useState<boolean | null>(null)
  const [name, setName] = useState(() => getPlayerName())
  const [newName, setNewName] = useState('Новый мир')
  const [newSeed, setNewSeed] = useState(() => randomSeed())
  const [showSettings, setShowSettings] = useState(false)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await listWorlds()
      setWorlds(rows)
      setOnline(true)
      setError(null)
    } catch (err) {
      setOnline(false)
      setError(err instanceof Error ? err.message : 'Нет соединения с Supabase')
      // Offline: show worlds stored in IndexedDB instead.
      const local = await listLocalWorlds()
      setWorlds(local)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void pingSupabase().then(setOnline)
    void refresh()
  }, [refresh])

  const startLocal = useCallback(async () => {
    sound.unlock()
    const draft: WorldRow = {
      id: newLocalId(),
      name: newName.trim() || 'Локальный мир',
      seed: newSeed,
      modified_blocks: {},
      updated_at: new Date().toISOString(),
    }
    await saveLocalWorld(draft)
    onPlay(draft)
  }, [newName, newSeed, onPlay])

  const create = useCallback(async () => {
    sound.unlock()
    sound.click()
    const label = newName.trim() || 'Новый мир'
    if (!online) {
      void startLocal()
      return
    }
    setBusy(true)
    try {
      const row = await createWorld(label, newSeed)
      setWorlds((prev) => [row, ...prev])
      setNewSeed(randomSeed())
      onPlay(row)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать мир')
      setOnline(false)
    } finally {
      setBusy(false)
    }
  }, [newName, newSeed, online, onPlay, startLocal])

  const remove = useCallback(async (world: WorldRow) => {
    setBusy(true)
    try {
      if (world.id.startsWith('local-')) await deleteLocalWorld(world.id)
      else await deleteWorld(world.id)
      setWorlds((prev) => prev.filter((w) => w.id !== world.id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить мир')
    } finally {
      setBusy(false)
    }
  }, [])

  const statusLabel = useMemo(() => {
    if (online === null) return 'Проверка Supabase…'
    if (!online) return 'Офлайн-режим (локальная сессия)'
    return 'Supabase подключён'
  }, [online])

  if (showSettings) {
    return (
      <div className="menu-root">
        <div className="menu-bg" aria-hidden="true" />
        <SettingsPanel settings={settings} onChange={onSettingsChange} onBack={() => setShowSettings(false)} />
      </div>
    )
  }

  return (
    <div className="menu-root">
      <div className="menu-bg" aria-hidden="true">
        <div className="voxel-sun" />
        <div className="voxel-hills" />
      </div>

      <div className="menu-content">
        <header className="hero">
          <h1>
            Voxel<span>Craft</span>
            <small>PE</small>
          </h1>
          <p className="tagline">Воксельная песочница · Vite + React + TypeScript + Three.js</p>
          <div className={'status-pill ' + (online ? 'ok' : online === false ? 'warn' : '')}>
            <span className="dot" />
            {statusLabel}
          </div>
        </header>

        <div className="menu-grid">
          <section className="panel">
            <header className="panel-head">
              <h2>Новый мир</h2>
            </header>
            <div className="panel-body">
              <label className="field">
                <span>Название мира</span>
                <input
                  value={newName}
                  maxLength={48}
                  onChange={(event) => setNewName(event.target.value)}
                  placeholder="Мой мир"
                />
              </label>
              <label className="field">
                <span>Сид</span>
                <div className="seed-row">
                  <input
                    value={newSeed}
                    inputMode="numeric"
                    onChange={(event) => {
                      const value = Number(event.target.value.replace(/[^0-9-]/g, ''))
                      setNewSeed(Number.isFinite(value) ? value : 0)
                    }}
                  />
                  <button type="button" className="icon-btn" onClick={() => setNewSeed(randomSeed())} aria-label="Случайный сид">
                    🎲
                  </button>
                </div>
              </label>
              <label className="field">
                <span>Имя игрока</span>
                <input
                  value={name}
                  maxLength={32}
                  onChange={(event) => {
                    setName(event.target.value)
                    setPlayerName(event.target.value)
                  }}
                />
              </label>
              <button type="button" className="primary-btn big" disabled={busy} onClick={() => void create()}>
                {busy ? 'Создание…' : 'Играть'}
              </button>
              <button type="button" className="secondary-btn" onClick={() => void startLocal()}>
                Локальная сессия
              </button>
            </div>
          </section>

          <section className="panel">
            <header className="panel-head">
              <h2>Мои миры</h2>
              <button type="button" className="text-btn small" onClick={() => void refresh()}>
                Обновить
              </button>
            </header>
            <div className="panel-body worlds-list">
              {loading ? <div className="muted">Загрузка миров…</div> : null}
              {!loading && worlds.length === 0 ? (
                <div className="muted">Пока нет сохранённых миров. Создайте первый!</div>
              ) : null}
              {worlds.map((world) => (
                <div className="world-card" key={world.id}>
                  <div className="world-main">
                    <strong>
                      {world.id.startsWith('local-') ? '📱 ' : ''}
                      {world.name}
                    </strong>
                    <span className="muted small">
                      Сид {world.seed} · изменено {Object.keys(world.modified_blocks ?? {}).length} блоков ·{' '}
                      {formatDate(world.updated_at)}
                    </span>
                  </div>
                  <div className="world-actions">
                    <button
                      type="button"
                      className="icon-btn play"
                      onClick={() => {
                        sound.unlock()
                        onPlay(world)
                      }}
                      aria-label="Играть"
                    >
                      ▶
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger"
                      onClick={() => void remove(world)}
                      aria-label="Удалить"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
              {error ? <div className="inline-error">{error}</div> : null}
            </div>
          </section>
        </div>

        <div className="menu-footer">
          <button type="button" className="secondary-btn" onClick={() => setShowSettings(true)}>
            ⚙ Настройки
          </button>
          <span className="muted small">Откройте на телефоне и добавьте на главный экран для полноэкранного режима.</span>
        </div>
      </div>
    </div>
  )
}
