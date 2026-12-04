# Voxel Sandbox (Minecraft-like, mobile-first)

3D воксельная песочница на **Vite + React + TypeScript + Three.js** с сохранением миров в **Supabase**.

## Возможности

- Чанки **16×16×80**, генерация и мешинг в **Web Workers** (пул по числу ядер), face culling + вершинный ambient occlusion.
- Процедурный **текстурный атлас** (Canvas, 16×16 px на блок) — без внешних файлов.
- Биомы: лес (трава, дуб, листва), пустыня (песок, песчаник, кактусы), горы (камень, снег), вода на уровне Y=25.
- Подземелья: пещеры на 3D-шуме (червячные туннели + «сырные» полости), жилы угля, железа, золота, алмазов, бедрок внизу.
- Физика: AABB-коллизии, гравитация, урон от падения, плавание и утопление.
- **Процедурный звук** на Web Audio API: шаги (трава/камень/песок/дерево), удар, разрушение, установка, урон.
- Мобильное управление: **Классика PE** (крестовина + прыжок в центре) и **Плавающий стик** (джойстик + кнопки Прыжок / Сломать / Поставить). Правая половина экрана — поворот камеры свайпом, прицел в центре.
- Настройки: чувствительность камеры, дальность прорисовки 2–8 чанков, тени, туман, звук.
- Выживание: здоровье, голод, автосохранение позиции, инвентаря и изменённых блоков в Supabase.
- Десктоп: WASD + мышь (pointer lock), ЛКМ — ломать, ПКМ — ставить, 1–9 — слоты.

## Запуск

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production сборка в dist/
```

Ключи Supabase лежат в `.env` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).

## Схема БД (Supabase)

- `worlds(id uuid pk, name text, seed int4, modified_blocks jsonb, updated_at timestamptz)`
- `player_states(id uuid pk, world_id uuid fk, player_name text, position jsonb, inventory jsonb, health int4, hunger int4, updated_at timestamptz, unique(world_id, player_name))`

RLS включён с публичными политиками на чтение/запись для роли `anon`.
