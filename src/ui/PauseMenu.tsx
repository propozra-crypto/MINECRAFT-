import type { GameMode } from '../lib/supabase';

interface Props {
  worldName: string;
  worldId: string | null;
  mode: GameMode;
  onChangeMode: (m: GameMode) => void;
  saving: boolean;
  saveError: string | null;
  lastSaved: number | null;
  lastSaveCloud: boolean;
  onResume: () => void;
  onSettings: () => void;
  onSave: () => void;
  onQuit: () => void;
}

export function PauseMenu({ worldName, worldId, mode, onChangeMode, saving, saveError, lastSaved, lastSaveCloud, onResume, onSettings, onSave, onQuit }: Props) {
  return (
    <div className="screen overlay">
      <div className="panel" style={{ maxWidth: 340 }}>
        <h2 className="title" style={{ fontSize: 26 }}>
          Пауза
        </h2>
        <div className="hint" style={{ textAlign: 'center' }}>
          {worldName}
        </div>
        {worldId && (
          <div className="hint" style={{ textAlign: 'center', wordBreak: 'break-all' }}>
            ID для друзей: {worldId}
          </div>
        )}
        <button type="button" className="btn primary" onClick={onResume}>
          Продолжить
        </button>
        <div className="setting">
          <div className="label">Режим игры</div>
          <div className="segmented">
            <button type="button" className={mode === 'survival' ? 'active' : ''} onClick={() => onChangeMode('survival')}>
              Выживание
            </button>
            <button type="button" className={mode === 'creative' ? 'active' : ''} onClick={() => onChangeMode('creative')}>
              Креатив
            </button>
          </div>
        </div>
        <button type="button" className="btn" onClick={onSettings}>
          Настройки
        </button>
        <button type="button" className="btn" disabled={saving} onClick={onSave}>
          {saving ? 'Сохранение…' : 'Сохранить'}
        </button>
        <button type="button" className="btn danger" disabled={saving} onClick={onQuit}>
          Сохранить и выйти
        </button>
        {lastSaved && !saveError && (
          <div className="hint" style={{ textAlign: 'center' }}>
            {lastSaveCloud ? '☁ Сохранено в облаке' : '📱 Сохранено на устройстве'} в {new Date(lastSaved).toLocaleTimeString()}
          </div>
        )}
        {saveError && <div className="error">{saveError}</div>}
      </div>
    </div>
  );
}
