import { useCallback, useEffect, useState } from 'react';
import { createWorld, deleteWorld, listWorlds, supabaseConfigured, type GameMode, type WorldRow } from '../lib/supabase';
import { settings } from '../lib/settings';
import { synth } from '../audio/synth';
import { useSettings } from './useSettings';

interface Props {
  onPlay: (world: WorldRow) => void;
  onSettings: () => void;
}

function randomSeed(): number {
  return Math.floor(Math.random() * 2147483647);
}

export function MainMenu({ onPlay, onSettings }: Props) {
  const s = useSettings();
  const [worlds, setWorlds] = useState<WorldRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('Новый мир');
  const [seed, setSeed] = useState<string>(String(randomSeed()));
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState<GameMode>('survival');

  const refresh = useCallback(async () => {
    if (!supabaseConfigured) {
      setError('Supabase не настроен: укажите VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY');
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setWorlds(await listWorlds());
      setError(null);
    } catch (e) {
      setError(`Не удалось загрузить миры: ${(e as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleCreate = async () => {
    synth.unlock();
    synth.click();
    const parsed = Number.parseInt(seed, 10);
    const finalSeed = Number.isFinite(parsed) ? parsed | 0 : hashString(seed);
    setCreating(true);
    try {
      const w = await createWorld(name.trim() || 'Мир', finalSeed, mode);
      onPlay(w);
    } catch (e) {
      setError(`Ошибка создания мира: ${(e as Error).message}`);
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (w: WorldRow) => {
    if (!window.confirm(`Удалить мир «${w.name}»?`)) return;
    try {
      await deleteWorld(w.id);
      setWorlds((prev) => prev.filter((x) => x.id !== w.id));
    } catch (e) {
      setError(`Ошибка удаления: ${(e as Error).message}`);
    }
  };

  return (
    <div className="screen menu-bg">
      <div className="panel">
        <h1 className="title">VOXEL SANDBOX</h1>

        <div className="field">
          <label htmlFor="player">Имя игрока</label>
          <input
            id="player"
            type="text"
            maxLength={24}
            value={s.playerName}
            onChange={(e) => settings.update({ playerName: e.target.value })}
          />
        </div>

        <div className="subtitle">Мои миры</div>
        {loading && <div className="hint">Загрузка…</div>}
        {!loading && worlds.length === 0 && !error && <div className="hint">Пока нет миров — создайте первый.</div>}
        <div className="world-list">
          {worlds.map((w) => (
            <div className="world-item" key={w.id}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="name">{w.name}</div>
                <div className="meta">
                  {w.game_mode === 'creative' ? 'Креатив' : 'Выживание'} · seed {w.seed} ·{' '}
                  {Object.keys(w.modified_blocks ?? {}).length} изм. ·{' '}
                  {new Date(w.updated_at).toLocaleString()}
                </div>
              </div>
              <button
                type="button"
                className="btn primary small"
                onClick={() => {
                  synth.unlock();
                  synth.click();
                  onPlay(w);
                }}
              >
                Играть
              </button>
              <button type="button" className="btn danger small" onClick={() => void handleDelete(w)} aria-label="Удалить">
                ✕
              </button>
            </div>
          ))}
        </div>

        <div className="subtitle">Создать мир</div>
        <div className="row">
          <div className="field">
            <label htmlFor="wname">Название</label>
            <input id="wname" type="text" maxLength={32} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="wseed">Сид</label>
            <input id="wseed" type="text" value={seed} onChange={(e) => setSeed(e.target.value)} />
          </div>
        </div>
        <div className="setting">
          <div className="label">Режим</div>
          <div className="segmented">
            <button type="button" className={mode === 'survival' ? 'active' : ''} onClick={() => setMode('survival')}>
              Выживание
            </button>
            <button type="button" className={mode === 'creative' ? 'active' : ''} onClick={() => setMode('creative')}>
              Креатив
            </button>
          </div>
        </div>
        <button type="button" className="btn primary" disabled={creating || !supabaseConfigured} onClick={() => void handleCreate()}>
          {creating ? 'Создание…' : 'Создать и играть'}
        </button>
        {error && <div className="error">{error}</div>}

        <button type="button" className="btn" onClick={onSettings}>
          Настройки
        </button>
        <div className="hint">Чанки 16×16×80 · Web Workers · процедурные текстуры и звук · сохранение в Supabase</div>
      </div>
    </div>
  );
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h | 0;
}
