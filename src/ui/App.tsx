import { useCallback, useEffect, useRef, useState } from 'react';
import { Game, type HudState } from '../engine/game';
import { IconCache } from '../engine/icons';
import { emptySlot } from '../engine/inventory';
import { loadPlayer, loadWorld, saveAll, saveMode, type LocalWorld } from '../lib/persistence';
import { NetSession, type ChatMessage } from '../lib/net';
import type { GameMode } from '../lib/supabase';
import { settings } from '../lib/settings';
import { synth } from '../audio/synth';
import { MainMenu, type PlayKind } from './MainMenu';
import { SettingsPanel } from './SettingsPanel';
import { HUD } from './HUD';
import { Controls } from './Controls';
import { PauseMenu } from './PauseMenu';
import { InventoryScreen } from './InventoryScreen';
import { Chat } from './Chat';
import { useSettings } from './useSettings';

type Screen = 'menu' | 'loading' | 'game';
type NetStatus = 'connecting' | 'connected' | 'error' | 'closed';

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

let chatCounter = 0;

export function App() {
  const s = useSettings();
  const [screen, setScreen] = useState<Screen>('menu');
  const [showSettings, setShowSettings] = useState(false);
  const [paused, setPaused] = useState(false);
  const [world, setWorld] = useState<LocalWorld | null>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [icons, setIcons] = useState<IconCache | null>(null);
  const [hud, setHud] = useState<HudState>(EMPTY_HUD);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<number | null>(null);
  const [lastSaveCloud, setLastSaveCloud] = useState(false);
  const [multiplayer, setMultiplayer] = useState(false);
  const [netStatus, setNetStatus] = useState<NetStatus>('closed');
  const [players, setPlayers] = useState<string[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const worldRef = useRef<LocalWorld | null>(null);
  const netRef = useRef<NetSession | null>(null);

  const pushChat = useCallback((name: string, text: string, system = false) => {
    setChat((prev) => [...prev.slice(-99), { id: ++chatCounter, name, text, time: Date.now(), system }]);
  }, []);

  const save = useCallback(async (): Promise<boolean> => {
    const g = gameRef.current;
    const w = worldRef.current;
    if (!g || !w) return false;
    setSaving(true);
    try {
      const data = g.getSaveData();
      const res = await saveAll({
        world: w,
        playerName: settings.get().playerName.trim() || 'Steve',
        position: data.position,
        inventory: data.inventory,
        health: data.health,
        hunger: data.hunger,
        modified: data.modified,
        entities: data.entities,
        timeOfDay: data.timeOfDay,
        worldDirty: g.worldDirty,
      });
      if (res.cloud || w.local) g.markSaved();
      setSaveError(res.error);
      setLastSaved(Date.now());
      setLastSaveCloud(res.cloud);
      return true;
    } catch (e) {
      setSaveError(`Ошибка сохранения: ${(e as Error).message}`);
      return false;
    } finally {
      setSaving(false);
    }
  }, []);

  const stopNet = useCallback(async () => {
    const n = netRef.current;
    netRef.current = null;
    if (n) await n.stop();
    setNetStatus('closed');
    setPlayers([]);
  }, []);

  const startNet = useCallback(
    (g: Game, w: LocalWorld, playerName: string) => {
      const names: Record<string, string> = {};
      const net = new NetSession(w.id, playerName, {
        onPlayerState: (st) => g.remotePlayers.applyState(st),
        onPlayerLeave: (id) => {
          g.remotePlayers.remove(id);
          if (names[id]) pushChat('', `${names[id]} вышел`, true);
          delete names[id];
        },
        onPresence: (ids, newNames) => {
          for (const id of ids) {
            if (!names[id] && newNames[id]) pushChat('', `${newNames[id]} присоединился`, true);
            names[id] = newNames[id];
          }
          g.remotePlayers.syncPresence(ids, newNames);
          setPlayers(ids.map((id) => newNames[id]));
        },
        onBlock: (b) => g.applyRemoteBlock(b.x, b.y, b.z, b.id),
        onChat: (name, text) => {
          pushChat(name, text);
          synth.click();
        },
        onStatus: (status, detail) => {
          setNetStatus(status);
          if (status === 'error') pushChat('', `Ошибка соединения: ${detail ?? ''}`, true);
        },
      });
      g.world.onLocalChange = (x, y, z, id) => net.sendBlock({ x, y, z, id });
      net.start();
      netRef.current = net;
      pushChat('', `Вы вошли в мир «${w.name}». ID: ${w.id}`, true);
    },
    [pushChat],
  );

  const startGame = useCallback(
    async (w0: LocalWorld, kind: PlayKind) => {
      setLoadError(null);
      setScreen('loading');
      setChat([]);
      try {
        const playerName = settings.get().playerName.trim() || 'Steve';
        const w = await loadWorld(w0);
        setWorld(w);
        worldRef.current = w;
        const state = await loadPlayer(w.id, playerName);
        const canvas = canvasRef.current;
        if (!canvas) throw new Error('Canvas не найден');
        const g = new Game(canvas, w, state, setHud);
        gameRef.current = g;
        setGame(g);
        setIcons(new IconCache(g.atlasCanvas));
        g.start();
        setPaused(false);
        const multi = kind === 'multi' && !w.local;
        setMultiplayer(multi);
        if (multi) startNet(g, w, playerName);
        setScreen('game');
      } catch (e) {
        setLoadError((e as Error).message);
        setScreen('menu');
      }
    },
    [startNet],
  );

  const quit = useCallback(async () => {
    await save();
    await stopNet();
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
    setMultiplayer(false);
    setScreen('menu');
  }, [save, stopNet]);

  // Pause/resume side effects
  useEffect(() => {
    const g = gameRef.current;
    if (!g) return;
    g.setPaused(paused || showSettings || chatOpen);
    if (paused && document.pointerLockElement) document.exitPointerLock();
  }, [paused, showSettings, chatOpen]);

  // Autosave + network state broadcast
  useEffect(() => {
    if (screen !== 'game') return;
    const saveId = window.setInterval(() => void save(), AUTOSAVE_MS);
    const netId = window.setInterval(() => {
      const g = gameRef.current;
      const n = netRef.current;
      if (g && n) n.sendState(g.netState());
    }, 100);
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        setPaused(true);
        void save();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.clearInterval(saveId);
      window.clearInterval(netId);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [screen, save]);

  // Keyboard shortcuts (desktop)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (screen !== 'game') return;
      if (e.target instanceof HTMLInputElement) return;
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
    await saveMode(w, mode);
  }, []);

  const sendChat = useCallback(
    (text: string) => {
      netRef.current?.sendChat(text);
      pushChat(settings.get().playerName.trim() || 'Steve', text);
    },
    [pushChat],
  );

  const uiOpen = hud.ui !== null;
  const blockingOverlay = paused || showSettings || uiOpen || chatOpen;

  const onCanvasClick = () => {
    if (!blockingOverlay && matchMedia('(pointer: fine)').matches && canvasRef.current) {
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
          onPlay={(w, kind) => void startGame(w, kind)}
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
          <div className="subtitle">Загрузка мира…</div>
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
          {multiplayer && !paused && !showSettings && !uiOpen && (
            <Chat messages={chat} players={players} status={netStatus} onSend={sendChat} onOpenChange={setChatOpen} />
          )}
          {!blockingOverlay && <Controls game={game} scheme={s.controlScheme} mode={hud.mode} flying={hud.flying} />}
          {!paused && !showSettings && uiOpen && <InventoryScreen game={game} state={hud} icons={icons} />}
          {paused && !showSettings && (
            <PauseMenu
              worldName={world?.name ?? ''}
              worldId={world && !world.local ? world.id : null}
              mode={hud.mode}
              onChangeMode={(m) => void changeMode(m)}
              saving={saving}
              saveError={saveError}
              lastSaved={lastSaved}
              lastSaveCloud={lastSaveCloud}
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
