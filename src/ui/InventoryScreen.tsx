import { useMemo } from 'react';
import type { Game, HudState } from '../engine/game';
import type { IconCache } from '../engine/icons';
import type { InventorySlot } from '../engine/blocks';
import { HOTBAR_SIZE } from '../engine/blocks';
import { CREATIVE_CATALOGUE, itemName } from '../engine/items';
import { SMELT_TIME } from '../engine/recipes';

interface Props {
  game: Game;
  state: HudState;
  icons: IconCache;
}

function Slot({
  slot,
  icons,
  onTap,
  highlight,
  dim,
  size = 44,
}: {
  slot: InventorySlot | null;
  icons: IconCache;
  onTap: () => void;
  highlight?: boolean;
  dim?: boolean;
  size?: number;
}) {
  const has = slot && slot.count > 0;
  return (
    <div
      className={`islot ${highlight ? 'hl' : ''} ${dim ? 'dim' : ''}`}
      style={{ width: size, height: size }}
      onClick={onTap}
      title={has ? itemName(slot.id) : undefined}
    >
      {has && (
        <>
          <img src={icons.get(slot.id)} alt={itemName(slot.id)} draggable={false} />
          {slot.count > 1 && <span className="count">{slot.count}</span>}
        </>
      )}
    </div>
  );
}

export function InventoryScreen({ game, state, icons }: Props) {
  const ui = state.ui;
  const inv = state.inventory;
  const hotbar = inv.slice(0, HOTBAR_SIZE);
  const main = inv.slice(HOTBAR_SIZE);
  const heldName = state.held.count > 0 ? `${itemName(state.held.id)} ×${state.held.count}` : null;
  const catalogue = useMemo(() => CREATIVE_CATALOGUE, []);
  if (!ui) return null;

  const title =
    ui.kind === 'table' ? 'Верстак' : ui.kind === 'furnace' ? 'Печка' : state.mode === 'creative' ? 'Креатив' : 'Инвентарь';

  const craftN = state.craftSize;
  const showCraft = ui.kind === 'table' || (ui.kind === 'inventory' && state.mode === 'survival');

  return (
    <div className="screen overlay inv-screen" onPointerDown={(e) => e.stopPropagation()}>
      <div className="panel inv-panel">
        <div className="inv-header">
          <div className="subtitle" style={{ margin: 0 }}>
            {title}
          </div>
          <div className="row" style={{ flex: 'none', gap: 6 }}>
            <button
              type="button"
              className={`btn small ${state.placeMode === 'single' ? 'primary' : ''}`}
              onClick={() => game.togglePlaceMode()}
              title="Режим переноса"
            >
              {state.placeMode === 'single' ? '½ / 1 шт.' : 'Вся стопка'}
            </button>
            <button type="button" className="btn small danger" onClick={() => game.closeUI()}>
              ✕
            </button>
          </div>
        </div>

        <div className="held-bar">
          {heldName ? (
            <>
              <img src={icons.get(state.held.id)} alt="" draggable={false} />
              <span>В руке: {heldName}</span>
              <button type="button" className="btn small" onClick={() => game.clearHeld()}>
                {state.mode === 'creative' ? 'Выбросить' : 'Вернуть'}
              </button>
            </>
          ) : (
            <span className="hint" style={{ margin: 0 }}>
              Тап по ячейке — взять / положить. {state.mode === 'creative' ? 'В каталоге: тап — взять стопку.' : ''}
            </span>
          )}
        </div>

        {ui.kind === 'furnace' && state.furnace && (
          <div className="furnace">
            <div className="furnace-col">
              <div className="hint">Сырьё</div>
              <Slot slot={state.furnace.input} icons={icons} onTap={() => game.tapFurnace('input')} />
              <div className="flame">
                <div
                  className="flame-fill"
                  style={{
                    height: `${state.furnace.burnTotal > 0 ? (state.furnace.burnLeft / state.furnace.burnTotal) * 100 : 0}%`,
                  }}
                />
              </div>
              <Slot slot={state.furnace.fuel} icons={icons} onTap={() => game.tapFurnace('fuel')} />
              <div className="hint">Топливо</div>
            </div>
            <div className="arrow">
              <div className="arrow-fill" style={{ width: `${(state.furnace.progress / SMELT_TIME) * 100}%` }} />
            </div>
            <div className="furnace-col">
              <div className="hint">Результат</div>
              <Slot slot={state.furnace.output} icons={icons} onTap={() => game.tapFurnace('output')} size={52} highlight />
            </div>
          </div>
        )}

        {showCraft && (
          <div className="craft">
            <div className="craft-grid" style={{ gridTemplateColumns: `repeat(${craftN}, 44px)` }}>
              {Array.from({ length: craftN * craftN }, (_, i) => {
                const x = i % craftN;
                const y = Math.floor(i / craftN);
                return <Slot key={i} slot={state.craftGrid[y * 3 + x]} icons={icons} onTap={() => game.tapCraft(x, y)} />;
              })}
            </div>
            <div className="arrow">
              <div className="arrow-fill" style={{ width: state.craftResult ? '100%' : '0%' }} />
            </div>
            <div className="craft-result">
              <Slot slot={state.craftResult} icons={icons} onTap={() => game.tapCraftResult()} size={52} highlight />
              <button
                type="button"
                className="btn small"
                disabled={!state.craftResult}
                onClick={() => game.craftAllToInventory()}
              >
                Всё
              </button>
            </div>
          </div>
        )}

        {ui.kind === 'inventory' && state.mode === 'creative' && (
          <>
            <div className="hint">Каталог</div>
            <div className="catalogue">
              {catalogue.map((id) => (
                <Slot key={id} slot={{ id, count: 1 }} icons={icons} onTap={() => game.tapCreative(id)} size={40} />
              ))}
            </div>
          </>
        )}

        <div className="hint">Инвентарь</div>
        <div className="inv-grid">
          {main.map((slot, i) => (
            <Slot key={i} slot={slot} icons={icons} onTap={() => game.tapInventory(i + HOTBAR_SIZE)} size={40} />
          ))}
        </div>
        <div className="hint">Хотбар</div>
        <div className="inv-grid">
          {hotbar.map((slot, i) => (
            <Slot key={i} slot={slot} icons={icons} onTap={() => game.tapInventory(i)} size={40} highlight={i === state.selectedSlot} />
          ))}
        </div>
      </div>
    </div>
  );
}
