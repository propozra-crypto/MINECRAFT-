interface Props {
  worldName: string;
  saving: boolean;
  saveError: string | null;
  lastSaved: number | null;
  onResume: () => void;
  onSettings: () => void;
  onSave: () => void;
  onQuit: () => void;
}

export function PauseMenu({ worldName, saving, saveError, lastSaved, onResume, onSettings, onSave, onQuit }: Props) {
  return (
    <div className="screen overlay">
      <div className="panel" style={{ maxWidth: 340 }}>
        <h2 className="title" style={{ fontSize: 26 }}>
          Пауза
        </h2>
        <div className="hint" style={{ textAlign: 'center' }}>
          {worldName}
        </div>
        <button type="button" className="btn primary" onClick={onResume}>
          Продолжить
        </button>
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
            Сохранено в {new Date(lastSaved).toLocaleTimeString()}
          </div>
        )}
        {saveError && <div className="error">{saveError}</div>}
      </div>
    </div>
  );
}
