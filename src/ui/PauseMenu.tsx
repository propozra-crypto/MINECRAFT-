import { useState } from 'react'
import type { Settings } from '../game/settings'
import { SettingsPanel } from './SettingsPanel'

interface PauseMenuProps {
  worldName: string
  seed: number
  settings: Settings
  settingsOpen: boolean
  onOpenSettings: () => void
  onCloseSettings: () => void
  onSettingsChange: (patch: Partial<Settings>) => void
  onResume: () => void
  onSave: () => Promise<void> | void
  onExit: () => void
  stats: { chunks: number; triangles: number; fps: number; modified: number } | null
}

export function PauseMenu({
  worldName,
  seed,
  settings,
  settingsOpen,
  onOpenSettings,
  onCloseSettings,
  onSettingsChange,
  onResume,
  onSave,
  onExit,
  stats,
}: PauseMenuProps) {
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  return (
    <div className="modal-backdrop">
      {settingsOpen ? (
        <SettingsPanel settings={settings} onChange={onSettingsChange} onBack={onCloseSettings} />
      ) : (
        <div className="panel pause-panel" role="dialog" aria-label="Пауза">
          <header className="panel-head">
            <h2>Пауза</h2>
            <span className="world-chip">{worldName}</span>
          </header>

          <div className="panel-body">
            <div className="stat-grid">
              <div className="stat">
                <span>Сида</span>
                <strong>{seed}</strong>
              </div>
              <div className="stat">
                <span>Чанков</span>
                <strong>{stats?.chunks ?? 0}</strong>
              </div>
              <div className="stat">
                <span>Полигонов</span>
                <strong>{Math.round((stats?.triangles ?? 0) / 1000)}k</strong>
              </div>
              <div className="stat">
                <span>FPS</span>
                <strong>{stats?.fps ?? 0}</strong>
              </div>
              <div className="stat">
                <span>Изменённых блоков</span>
                <strong>{stats?.modified ?? 0}</strong>
              </div>
            </div>

            <div className="menu-buttons">
              <button type="button" className="primary-btn" onClick={onResume}>
                Продолжить
              </button>
              <button type="button" className="secondary-btn" onClick={onOpenSettings}>
                Настройки
              </button>
              <button
                type="button"
                className="secondary-btn"
                onClick={async () => {
                  setSaving(true)
                  setSaved(false)
                  await onSave()
                  setSaving(false)
                  setSaved(true)
                }}
              >
                {saving ? 'Сохранение…' : saved ? 'Сохранено ✓' : 'Сохранить в Supabase'}
              </button>
              <button type="button" className="danger-btn" onClick={onExit}>
                Выйти в главное меню
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
