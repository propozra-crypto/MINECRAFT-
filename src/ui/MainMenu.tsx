import { useCallback, useEffect, useState } from 'react';
import {
  createWorld,
  deleteWorld,
  fetchWorldById,
  listAllWorlds,
  uploadLocalWorld,
  type LocalWorld,
} from '../lib/persistence';
import { supabaseConfigured, type GameMode } from '../lib/supabase';
import { settings } from '../lib/settings';
import { synth } from '../audio/synth';
import { useSettings } from './useSettings';

export type PlayKind = 'single' | 'multi';

interface Props {
  onPlay: (world: LocalWorld, kind: PlayKind) => void;
  onSettings: () => void;
}

function randomSeed(): number {
  return Math.floor(Math.random() * 2147483647);
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h | 0;
}

export function MainMenu({ onPlay, onSettings }: Props) {
  const s = useSettings();
  const [kind, setKind] = useState<PlayKind>('single');
  const [worlds, setWorlds] = useState<LocalWorld[]>([]);
  const [online, setOnline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('Новый мир');
  const [seed, setSeed] = useState<string>(String(randomSeed()));
  const [mode, setMode] = useState<GameMode>('survival');
  const [busy, setBusy] = useState(false);
  const [joinId, setJoinId] = useState('');
  const [copied, setCopied] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    const res = await listAllWorlds();
    setWorlds(res.worlds);
    setOnline(res.online);
    setError(res.error ? `Облако недоступно: ${res.error}` : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const onNet = () => void refresh();
    window.addEventListener('online', onNet);
    window.addEventListener('offline', onNet);
    return () => {
      window.removeEventListener('online', onNet);
      window.removeEventListener('offline', onNet);
    };
  }, [refresh]);

  const nickname = s.playerName.trim();
  const nickOk = nickname.length >= 2;

  const play = (w: LocalWorld) => {
    synth.unlock();
    synth.click();
    onPlay(w, kind);
  };

  const handleCreate = async () => {
    synth.unlock();
    synth.click();
    const parsed = Number.parseInt(seed, 10);
    const finalSeed = Number.isFinite(parsed) ? parsed | 0 : hashString(seed);
    setBusy(true);
    try {
      const w = await createWorld(name.trim() || 'Мир', finalSeed, mode, kind === 'multi' || online);
      if (kind === 'multi' && w.local) {
        setError('Нет соединения с облаком — сетевой мир создать нельзя. Мир создан локально.');
        await refresh();
        return;
      }
      onPlay(w, kind);
    } catch (e) {
      setError(`Ошибка создания мира: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async () => {
    const id = joinId.trim();
    if (!id) return;
    setBusy(true);
    try {
      const w = await fetchWorldById(id);
      if (!w) {
        setError('Мир с таким ID не найден');
        return;
      }
      play(w);
    } catch (e) {
      setError(`Не удалось подключиться: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (w: LocalWorld) => {
    if (!window.confirm(`Удалить мир «${w.name}»?`)) return;
    await deleteWorld(w);
    setWorlds((prev) => prev.filter((x) => x.id !== w.id));
  };

  const handleUpload = async (w: LocalWorld) => {
    setBusy(true);
    try {
      await uploadLocalWorld(w, nickname || 'Steve');
      await refresh();
    } catch (e) {
      setError(`Не удалось загрузить мир в облако: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const copyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(id);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      window.prompt('ID мира:', id);
    }
  };

  const visible = kind === 'multi' ? worlds.filter((w) => !w.local) : worlds;

  return (
    <div className="screen menu-bg">
      <div className="panel">
        <h1 className="title">POCKETCRAFT 3D</h1>
        <div className="hint" style={{ textAlign: 'center', marginTop: -8 }}>
          {online ? '● Онлайн — облачные сохранения и мультиплеер' : '○ Офлайн — игра и сохранения на устройстве'}
        </div>

        <div className="field">
          <label htmlFor="player">Никнейм</label>
          <input
            id="player"
            type="text"
            maxLength={16}
            placeholder="Минимум 2 символа"
            value={s.playerName}
            onChange={(e) => settings.update({ playerName: e.target.value })}
          />
        </div>

        <div className="segmented" style={{ margin: '8px 0' }}>
          <button type="button" className={kind === 'single' ? 'active' : ''} onClick={() => setKind('single')}>
            Одиночная игра
          </button>
          <button
            type="button"
            className={kind === 'multi' ? 'active' : ''}
            disabled={!supabaseConfigured}
            onClick={() => setKind('multi')}
          >
            Сетевая игра
          </button>
        </div>

        {kind === 'multi' && (
          <>
            <div className="subtitle">Войти по ID мира</div>
            <div className="row">
              <input
                type="text"
                placeholder="UUID мира"
                value={joinId}
                onChange={(e) => setJoinId(e.target.value)}
                style={{ padding: 10, background: '#15171c', border: '2px solid #0b0c10', color: '#fff', borderRadius: 4 }}
              />
              <button type="button" className="btn primary small" disabled={busy || !nickOk || !online} onClick={() => void handleJoin()}>
                Войти
              </button>
            </div>
          </>
        )}

        <div className="subtitle">{kind === 'multi' ? 'Облачные миры' : 'Мои миры'}</div>
        {loading && <div className="hint">Загрузка…</div>}
        {!loading && visible.length === 0 && <div className="hint">Пока нет миров — создайте первый.</div>}
        <div className="world-list">
          {visible.map((w) => (
            <div className="world-item" key={w.id}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="name">
                  {w.local ? '📱 ' : w.pendingSync ? '☁⟳ ' : '☁ '}
                  {w.name}
                </div>
                <div className="meta">
                  {w.game_mode === 'creative' ? 'Креатив' : 'Выживание'} · seed {w.seed} ·{' '}
                  {Object.keys(w.modified_blocks ?? {}).length} изм. · {new Date(w.updated_at).toLocaleString()}
                </div>
                {!w.local && (
                  <button type="button" className="link" onClick={() => void copyId(w.id)}>
                    {copied === w.id ? 'ID скопирован ✓' : `ID: ${w.id.slice(0, 8)}… (копировать)`}
                  </button>
                )}
              </div>
              {w.local && online && kind === 'single' && (
                <button type="button" className="btn small" disabled={busy} onClick={() => void handleUpload(w)} title="Загрузить в облако">
                  ☁↑
                </button>
              )}
              <button type="button" className="btn primary small" disabled={!nickOk || busy} onClick={() => play(w)}>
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
        <button
          type="button"
          className="btn primary"
          disabled={busy || !nickOk || (kind === 'multi' && !online)}
          onClick={() => void handleCreate()}
        >
          {busy ? 'Подождите…' : kind === 'multi' ? 'Создать сетевой мир' : 'Создать и играть'}
        </button>
        {!nickOk && <div className="hint">Введите никнейм, чтобы играть.</div>}
        {error && <div className="error">{error}</div>}

        <button type="button" className="btn" onClick={onSettings}>
          Настройки
        </button>
      </div>
    </div>
  );
}
