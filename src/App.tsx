import { useCallback, useEffect, useState } from 'react'
import { MainMenu } from './MainMenu'
import { GameScreen } from './GameScreen'
import { settingsStore, type Settings } from './game/settings'
import type { WorldRow } from './lib/supabase'
import { sound } from './game/audio'

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => settingsStore.get())
  const [activeWorld, setActiveWorld] = useState<WorldRow | null>(null)

  useEffect(() => settingsStore.subscribe((next) => setSettings(next)), [])

  const applySettings = useCallback((patch: Partial<Settings>) => {
    settingsStore.set(patch)
  }, [])

  useEffect(() => {
    // Unlock Web Audio on the first interaction anywhere in the app.
    const unlock = () => {
      sound.unlock()
      sound.setEnabled(settingsStore.get().sound)
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  if (activeWorld) {
    return (
      <GameScreen
        key={activeWorld.id || 'local-' + activeWorld.seed}
        world={activeWorld}
        settings={settings}
        onSettingsChange={applySettings}
        onExit={() => setActiveWorld(null)}
      />
    )
  }

  return <MainMenu settings={settings} onSettingsChange={applySettings} onPlay={setActiveWorld} />
}
