import { useCallback, useEffect, useRef, useState } from 'react';
import { Game, type HudState } from '../engine/game';
import { IconCache } from '../engine/icons';
import { emptySlot } from '../engine/inventory';
import {
  loadPlayerState,
  savePlayerState,
  saveWorldBlocks,
  saveWorldMode,
  saveWorldTime,
  type GameMode,
  type WorldRow,
} from '../lib/supabase';
import { InventoryScreen } from './InventoryScreen';
import { settings } from '../lib/settings';
import { synth } from '../audio/synth';
import { MainMenu } from './MainMenu';
import { SettingsPanel } from './SettingsPanel';
import { HUD } from './HUD';
import { Controls } from './Controls';
import { PauseMenu } from './PauseMenu';
import { useSettings } from './useSettings';

type Screen = 'menu' | 'loading' | 'game';

const AUTOSAVE_MS = 20000;

const EMPTY_HUD: HudState = {
  mode: 'survival',
  flying: false,
  ui: null,
  held: emptySlot(),
  placeMode: 'all',
  craftGrid: [],
  craftSize: 2,
  craftResult: null,
  furnace: null,
  message: null,
  clock: '06:00',
  mobs: 0,
  health: 20,
  hunger: 20,
  air: 1,
  inventory: [],
  selectedSlot: 0,
  breakProgress: 0,
  targetName: null,
  underwater: false,
  fps: 0,
  chunks: 0,
  position: { x: 0, y: 0, z: 0 },
  damageFlash: 0,
};

export function App() {
  const s = useSettings();
  const [screen, setScreen] = useState<Screen>('menu');
  const [showSettings, setShowSettings] = useState(false);
  const [paused, setPaused] = useState(false);
  const [world, setWorld] = useState<WorldRow | null>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [icons, setIcons] = useState<IconCache | null>(null);
  const [hud, setHud] = useState<HudState>(EMPTY_HUD);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const worldRef = useRef<WorldRow | null>(null);

  const save = useCallback(async (): Promise<boolean> => {
    const g = gameRef.current;
    const w = worldRef.current;
    if (!g || !w) return false;
    setSaving(true);
    try {
      const data = g.getSaveData();
      const tasks: Promise<void>[] = [
        savePlayerState({
          world_id: w.id,
          player_name: settings.get().playerName || 'Steve',
          position: data.position,
          inventory: data.inventory,
          health: data.health,
          hunger: data.hunger,
        }),
      ];
      if (g.worldDirty) tasks.push(saveWorldBlocks(w.id, data.modified, data.entities));
      tasks.push(saveWorldTime(w.id, data.timeOfDay));
      await Promise.all(tasks);
      g.markSaved();
      setSaveError(null);
      setLastSaved(Date.now());
      return true;
    } catch (e) {
      setSaveError(`Ошибка сохранения: ${(e as Error).message}`);
      return false;
    } finally {
      setSaving(false);
    }
  }, []);

  const startGame = useCallback(
    async (w: WorldRow) => {
      setLoadError(null);
      setWorld(w);
      worldRef.current = w;
      setScreen('loading');
      try {
        const playerName = settings.get().playerName || 'Steve';
        const state = await loadPlayerState(w.id, playerName);
        const canvas = canvasRef.current;
        if (!canvas) throw new Error('Canvas не найден');
        const g = new Game(canvas, w, state, setHud);
        gameRef.current = g;
        setGame(g);
        setIcons(new IconCache(g.atlasCanvas));
        g.start();
        setPaused(false);
        setScreen('game');
      } catch (e) {
        setLoadError((e as Error).message);
        setScreen('menu');
      }
    },
    [],
  );

  const quit = useCallback(async () => {
    await save();
    const g = gameRef.current;
    if (g) g.dispose();
    gameRef.current = null;
    setGame(null);
    setIcons(null);
    setWorld(null);
    worldRef.current = null;
    setPaused(false);
    setShowSettings(false);
    setHud(EMPTY_HUD);
    setScreen('menu');
  }, [save]);

  // Pause/resume side effects
  useEffect(() => {
    const g = gameRef.current;
    if (!g) return;
    g.setPaused(paused || showSettings);
    if (paused && document.pointerLockElement) document.exitPointerLock();
  }, [paused, showSettings]);

  // Autosave
  useEffect(() => {
    if (screen !== 'game') return;
    const id = window.setInterval(() => void save(), AUTOSAVE_MS);
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        setPaused(true);
        void save();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [screen, save]);

  // Escape toggles pause on desktop
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (screen !== 'game') return;
      const g = gameRef.current;
      if (e.code === 'Escape') {
        if (g?.uiOpen) g.closeUI();
        else setPaused((p) => !p);
      }
      if (e.code === 'KeyE' && g && !paused) {
        if (g.uiOpen) g.closeUI();
        else g.openInventory();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [screen, paused]);

  const changeMode = useCallback(async (mode: GameMode) => {
    const g = gameRef.current;
    const w = worldRef.current;
    if (!g || !w) return;
    g.setMode(mode);
    const updated = { ...w, game_mode: mode };
    worldRef.current = updated;
    setWorld(updated);
    try {
      await saveWorldMode(w.id, mode);
    } catch (e) {
      setSaveError(`Не удалось сохранить режим: ${(e as Error).message}`);
    }
  }, []);

  const uiOpen = hud.ui !== null;

  const onCanvasClick = () => {
    if (!paused && !showSettings && !uiOpen && matchMedia('(pointer: fine)').matches && canvasRef.current) {
      canvasRef.current.requestPointerLock?.();
    }
  };

  return (
    <>
      <canvas
        ref={canvasRef}
        className="game-canvas"
        style={{ visibility: screen === 'game' ? 'visible' : 'hidden' }}
        onClick={onCanvasClick}
      />

      {screen === 'menu' && !showSettings && (
        <MainMenu
          onPlay={(w) => void startGame(w)}
          onSettings={() => {
            synth.unlock();
            setShowSettings(true);
          }}
        />
      )}
      {screen === 'menu' && loadError && (
        <div className="error" style={{ position: 'fixed', bottom: 8, left: 8, right: 8, textAlign: 'center' }}>
          {loadError}
        </div>
      )}

      {screen === 'loading' && (
        <div className="loading">
          <div className="subtitle">Загрузка мира «{world?.name}»…</div>
          <div className="bar">
            <div style={{ width: '60%' }} />
          </div>
          <div className="hint">Генерация чанков в фоновых потоках</div>
        </div>
      )}

      {screen === 'game' && game && icons && (
        <>
          <HUD
            state={hud}
            icons={icons}
            onSelectSlot={(i) => game.selectSlot(i)}
            onPause={() => setPaused(true)}
            onInventory={() => game.openInventory()}
          />
          {!paused && !showSettings && !uiOpen && (
            <Controls game={game} scheme={s.controlScheme} mode={hud.mode} flying={hud.flying} />
          )}
          {!paused && !showSettings && uiOpen && <InventoryScreen game={game} state={hud} icons={icons} />}
          {paused && !showSettings && (
            <PauseMenu
              worldName={world?.name ?? ''}
              mode={hud.mode}
              onChangeMode={(m) => void changeMode(m)}
              saving={saving}
              saveError={saveError}
              lastSaved={lastSaved}
              onResume={() => setPaused(false)}
              onSettings={() => setShowSettings(true)}
              onSave={() => void save()}
              onQuit={() => void quit()}
            />
          )}
        </>
      )}

      {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} />}
    </>
  );
}
