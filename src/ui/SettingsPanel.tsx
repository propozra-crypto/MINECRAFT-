import { settings } from '../lib/settings';
import { synth } from '../audio/synth';
import { useSettings } from './useSettings';

interface Props {
  onClose: () => void;
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      className={`toggle ${value ? 'on' : ''}`}
      aria-pressed={value}
      onClick={() => {
        synth.click();
        onChange(!value);
      }}
    />
  );
}

export function SettingsPanel({ onClose }: Props) {
  const s = useSettings();
  return (
    <div className="screen overlay">
      <div className="panel">
        <h2 className="title" style={{ fontSize: 26 }}>
          Настройки
        </h2>

        <div className="subtitle">Управление</div>
        <div className="setting">
          <div className="label">Схема</div>
          <div className="segmented">
            <button
              type="button"
              className={s.controlScheme === 'classic' ? 'active' : ''}
              onClick={() => settings.update({ controlScheme: 'classic' })}
            >
              Классика PE
            </button>
            <button
              type="button"
              className={s.controlScheme === 'joystick' ? 'active' : ''}
              onClick={() => settings.update({ controlScheme: 'joystick' })}
            >
              Плавающий стик
            </button>
          </div>
        </div>
        <div className="hint">
          {s.controlScheme === 'classic'
            ? 'Крестовина слева, прыжок в центре. Справа: свайп — камера, тап — поставить блок, удержание — сломать.'
            : 'Джойстик слева (появляется под пальцем), справа кнопки Прыжок / Сломать / Поставить. Свайп справа — камера.'}
        </div>
        <div className="setting">
          <div className="label">Чувствительность камеры</div>
          <input
            type="range"
            min={0.2}
            max={2}
            step={0.05}
            value={s.sensitivity}
            onChange={(e) => settings.update({ sensitivity: Number(e.target.value) })}
          />
          <div className="value">{s.sensitivity.toFixed(2)}×</div>
        </div>

        <div className="subtitle">Графика</div>
        <div className="setting">
          <div className="label">Дальность прорисовки</div>
          <input
            type="range"
            min={2}
            max={8}
            step={1}
            value={s.renderDistance}
            onChange={(e) => settings.update({ renderDistance: Number(e.target.value) })}
          />
          <div className="value">{s.renderDistance} ч.</div>
        </div>
        <div className="setting">
          <div className="label">Тени</div>
          <Toggle value={s.shadows} onChange={(v) => settings.update({ shadows: v })} />
        </div>
        <div className="setting">
          <div className="label">Туман</div>
          <Toggle value={s.fog} onChange={(v) => settings.update({ fog: v })} />
        </div>

        <div className="subtitle">Звук</div>
        <div className="setting">
          <div className="label">Звуковые эффекты</div>
          <Toggle value={s.sound} onChange={(v) => settings.update({ sound: v })} />
        </div>

        <button type="button" className="btn primary" style={{ marginTop: 16 }} onClick={onClose}>
          Готово
        </button>
      </div>
    </div>
  );
}
