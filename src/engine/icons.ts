import { ATLAS_TILE_PX, BLOCKS, Block, ITEM_ID_BASE, Item } from './blocks';
import { tileDataURL } from './atlas';
import { getItemDef, type ToolMaterial } from './items';

type RGB = string;

const MATERIAL_COLORS: Record<ToolMaterial, { main: RGB; light: RGB }> = {
  wood: { main: '#8a6a3c', light: '#b48c56' },
  stone: { main: '#7d7d7d', light: '#a3a3a3' },
  iron: { main: '#d8d8d8', light: '#f4f4f4' },
  diamond: { main: '#4ee0e0', light: '#a8ffff' },
};

const HANDLE = '#6b4a24';
const HANDLE_LIGHT = '#8c6633';

/** Draw a 16x16 pixel-art icon for a non-block item. */
function drawItem(ctx: CanvasRenderingContext2D, id: number): void {
  const px = (x: number, y: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(x, y, 1, 1);
  };
  const def = getItemDef(id);

  if (def.tool && def.material) {
    const col = MATERIAL_COLORS[def.material];
    // Handle: diagonal from bottom-left to centre
    const handleLen = def.tool.type === 'sword' ? 4 : 9;
    for (let i = 0; i < handleLen; i++) {
      px(2 + i, 13 - i, HANDLE);
      px(3 + i, 13 - i, HANDLE_LIGHT);
    }
    switch (def.tool.type) {
      case 'pickaxe': {
        const head: [number, number][] = [
          [6, 2], [7, 2], [8, 2], [9, 2], [10, 2],
          [5, 3], [11, 3], [4, 4], [12, 4], [4, 5], [12, 5], [3, 6], [13, 6], [3, 7], [13, 7],
          [7, 3], [8, 3], [9, 3],
        ];
        for (const [x, y] of head) px(x, y, col.main);
        for (let x = 6; x < 11; x++) px(x, 2, col.light);
        px(4, 4, col.light); px(12, 4, col.light);
        break;
      }
      case 'axe':
        for (let y = 2; y < 8; y++) for (let x = 8; x < 13; x++) if (!(y === 2 && x === 12) && !(y === 7 && x === 8)) px(x, y, col.main);
        for (let y = 3; y < 6; y++) px(12, y, col.light);
        px(9, 2, col.light); px(10, 2, col.light); px(11, 2, col.light);
        px(8, 7, HANDLE);
        break;
      case 'shovel':
        for (let y = 1; y < 6; y++) for (let x = 9; x < 14; x++) px(x, y, col.main);
        for (let x = 10; x < 13; x++) px(x, 1, col.light);
        px(9, 6, col.main); px(10, 6, col.main);
        break;
      case 'sword':
        for (let i = 0; i < 9; i++) {
          px(5 + i, 10 - i, col.main);
          px(6 + i, 10 - i, col.light);
        }
        px(14, 1, col.light);
        // cross guard
        px(4, 8, '#555'); px(5, 9, '#555'); px(6, 7, '#555'); px(7, 6, '#555'); px(3, 9, '#555');
        break;
      default:
        break;
    }
    return;
  }

  switch (id) {
    case Item.Stick:
      for (let i = 0; i < 10; i++) {
        px(3 + i, 12 - i, HANDLE);
        px(4 + i, 12 - i, HANDLE_LIGHT);
      }
      break;
    case Item.Coal:
      for (let y = 4; y < 12; y++) for (let x = 4; x < 12; x++) if (!((x === 4 || x === 11) && (y === 4 || y === 11))) px(x, y, '#222');
      px(6, 6, '#444'); px(7, 5, '#444'); px(9, 8, '#3a3a3a'); px(5, 9, '#333');
      break;
    case Item.IronIngot:
    case Item.GoldIngot: {
      const main = id === Item.IronIngot ? '#d4d4d4' : '#f1c232';
      const light = id === Item.IronIngot ? '#f5f5f5' : '#ffe680';
      const dark = id === Item.IronIngot ? '#8e8e8e' : '#a67c00';
      for (let y = 0; y < 5; y++) for (let x = 0; x < 9; x++) px(3 + x + (4 - y) / 2, 6 + y, main);
      for (let x = 0; x < 9; x++) px(5 + x, 6, light);
      for (let y = 0; y < 5; y++) px(3 + (4 - y) / 2, 6 + y, light);
      for (let x = 0; x < 9; x++) px(3 + x, 10, dark);
      for (let y = 0; y < 5; y++) px(11 + (4 - y) / 2, 6 + y, dark);
      break;
    }
    case Item.Diamond:
      for (let y = 0; y < 4; y++) for (let x = 3 + y; x < 13 - y; x++) px(x, 7 + y, '#3fd6d6');
      for (let x = 5; x < 11; x++) { px(x, 4, '#7cf2f2'); px(x, 5, '#5ae6e6'); px(x, 6, '#5ae6e6'); }
      px(4, 6, '#3fd6d6'); px(11, 6, '#3fd6d6'); px(7, 10, '#1aa8a8'); px(8, 10, '#1aa8a8');
      px(6, 5, '#ffffff'); px(7, 4, '#ffffff');
      break;
    case Item.RawMeat:
    case Item.CookedMeat: {
      const meat = id === Item.RawMeat ? '#e0607a' : '#9b5a2e';
      const fat = id === Item.RawMeat ? '#f6c0cc' : '#d9a066';
      for (let y = 3; y < 12; y++) for (let x = 3; x < 12; x++) if (Math.hypot(x - 7, y - 7) < 4.6) px(x, y, meat);
      px(6, 5, fat); px(7, 5, fat); px(5, 8, fat); px(9, 9, fat); px(8, 7, fat);
      for (let i = 0; i < 4; i++) px(11 + i, 11 + i > 14 ? 14 : 11 + i, '#e8dcc0');
      px(10, 10, '#e8dcc0'); px(14, 13, '#e8dcc0'); px(13, 14, '#e8dcc0');
      break;
    }
    case Item.Apple:
      for (let y = 5; y < 13; y++) for (let x = 4; x < 12; x++) if (Math.hypot(x - 7.5, y - 8.5) < 4.2) px(x, y, '#d8282e');
      px(6, 6, '#ff7b7b'); px(5, 7, '#ff7b7b');
      px(8, 4, HANDLE); px(8, 3, HANDLE); px(9, 3, '#4caf50'); px(10, 2, '#4caf50');
      break;
    default:
      ctx.fillStyle = '#f0f';
      ctx.fillRect(4, 4, 8, 8);
  }
}

export class IconCache {
  private cache = new Map<number, string>();
  constructor(private readonly atlas: HTMLCanvasElement) {}

  get(id: number): string {
    let url = this.cache.get(id);
    if (url) return url;
    if (id < ITEM_ID_BASE) {
      const def = BLOCKS[id];
      url = def ? tileDataURL(this.atlas, id === Block.Torch ? def.faces[0] : def.faces[4]) : '';
    } else {
      const c = document.createElement('canvas');
      const scale = 3;
      c.width = ATLAS_TILE_PX * scale;
      c.height = ATLAS_TILE_PX * scale;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = false;
        ctx.scale(scale, scale);
        drawItem(ctx, id);
      }
      url = c.toDataURL();
    }
    this.cache.set(id, url);
    return url;
  }
}
