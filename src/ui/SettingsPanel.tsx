import { useMemo, useState } from 'react'
import { settingsStore, type ControlScheme, type Settings } from '../game/settings'
import { sound } from '../game/audio'
import { Slider, Toggle } from './slider'

interface SettingsPanelProps {
  settings: Settings
  /** Called for every change so the running engine can react immediately. */
  onChange: (patch: Partial<Settings>) => void
  onBack: () => void
}

type Tab = 'controls' | 'graphics'

const SCHEMES: { id: ControlScheme; title: string; description: string }[] = [
  {
    id: 'pe',
    title: 'Классика PE',
    description: 'Крестовина со стрелками слева, прыжок в центре',
  },
  {
    id: 'floating',
    title: 'Плавающий стик',
    description: 'Джойстик слева, кнопки Прыжок / Сломать / Поставить справа',
  },
]

export function SettingsPanel({ settings, onChange, onBack }: SettingsPanelProps) {
  const [tab, setTab] = useState<Tab>('controls')

  const sensitivityLabel = useMemo(() => settings.sensitivity.toFixed(1) + '×', [settings.sensitivity])

  const update = (patch: Partial<Settings>) => {
    sound.click()
    onChange(patch)
  }

  return (
    <div className="panel settings-panel" role="dialog" aria-label="Настройки">
      <header className="panel-head">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Назад">
          ←
        </button>
        <h2>Настройки</h2>
        <button
          type="button"
          className="text-btn small"
          onClick={() => {
            const next = settingsStore.reset()
            onChange(next)
          }}
        >
          Сброс
        </button>
      </header>

      <div className="segmented" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'controls'}
          className={'segment' + (tab === 'controls' ? ' active' : '')}
          onClick={() => {
            setTab('controls')
            sound.click()
          }}
        >
          Управление
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'graphics'}
          className={'segment' + (tab === 'graphics' ? ' active' : '')}
          onClick={() => {
            setTab('graphics')
            sound.click()
          }}
        >
          Графика и звук
        </button>
      </div>

      <div className="panel-body">
        {tab === 'controls' ? (
          <>
            <h3 className="section-title">Схема управления</h3>
            <div className="scheme-grid">
              {SCHEMES.map((scheme) => (
                <button
                  type="button"
                  key={scheme.id}
                  className={'scheme-card' + (settings.scheme === scheme.id ? ' selected' : '')}
                  onClick={() => update({ scheme: scheme.id })}
                >
                  <SchemePreview scheme={scheme.id} />
                  <span className="scheme-title">{scheme.title}</span>
                  <span className="scheme-desc">{scheme.description}</span>
                </button>
              ))}
            </div>

            <Slider
              label="Чувствительность камеры"
              value={settings.sensitivity}
              min={0.4}
              max={2.4}
              step={0.1}
              format={() => sensitivityLabel}
              onChange={(value) => onChange({ sensitivity: value })}
            />

            <div className="hint-card">
              Справа экрана — свайп для поворота камеры. В центре — прицел. Кнопка паузы — сверху справа.
            </div>
          </>
        ) : (
          <>
            <Slider
              label="Дальность прорисовки"
              value={settings.renderDistance}
              min={2}
              max={8}
              step={1}
              format={(value) => value + ' чанк' + (value > 4 ? 'ов' : value > 1 ? 'а' : '')}
              onChange={(value) => onChange({ renderDistance: value })}
            />
            <Slider
              label="Угол обзора"
              value={settings.fov}
              min={55}
              max={100}
              step={1}
              format={(value) => value + '°'}
              onChange={(value) => onChange({ fov: value })}
            />
            <Toggle
              label="Тени"
              hint="Мягкие тени от солнца. Отключите для производительности."
              checked={settings.shadows}
              onChange={(value) => update({ shadows: value })}
            />
            <Toggle
              label="Туман"
              hint="Прячет границу загруженных чанков."
              checked={settings.fog}
              onChange={(value) => update({ fog: value })}
            />
            <Toggle
              label="Звук"
              hint="Процедурные шаги, удары, разрушение блоков."
              checked={settings.sound}
              onChange={(value) => update({ sound: value })}
            />
            <p className="muted small">
              Дальность 2–3 чанка — максимальный FPS на слабых телефонах. 7–8 — красиво, но тяжелее.
            </p>
          </>
        )}
      </div>
    </div>
  )
}

function SchemePreview({ scheme }: { scheme: ControlScheme }) {
  if (scheme === 'pe') {
    return (
      <div className="scheme-preview pe">
        <span className="preview-dpad">
          <i className="pv-up" />
          <i className="pv-left" />
          <i className="pv-center" />
          <i className="pv-right" />
          <i className="pv-down" />
        </span>
        <span className="preview-actions">
          <i />
          <i />
        </span>
      </div>
    )
  }
  return (
    <div className="scheme-preview floating">
      <span className="preview-stick" />
      <span className="preview-actions round">
        <i />
        <i />
        <i />
      </span>
    </div>
  )
}
