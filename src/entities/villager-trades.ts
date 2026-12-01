import { B } from '../blocks/registry';
import { Inventory } from '../inventory/inventory';
import { seedHash } from '../utils/math';

export interface VillagerTrade {
  id: string;
  costItem: number;
  costCount: number;
  costItem2?: number;
  costCount2?: number;
  resultItem: number;
  resultCount: number;
}

export interface VillagerProfile {
  profession: string;
  trades: VillagerTrade[];
}

const PROFESSIONS: VillagerProfile[] = [
  {
    profession: 'Fazendeiro',
    trades: [
      { id: 'farm-wheat-em',   costItem: B.wheat,      costCount: 16, resultItem: B.emerald,     resultCount: 1 },
      { id: 'farm-carrot-em',  costItem: B.carrot,     costCount: 14, resultItem: B.emerald,     resultCount: 1 },
      { id: 'farm-potato-em',  costItem: B.potato,     costCount: 15, resultItem: B.emerald,     resultCount: 1 },
      { id: 'farm-em-bread',   costItem: B.emerald,    costCount: 1,  resultItem: B.bread,       resultCount: 6 },
      { id: 'farm-em-apple',   costItem: B.emerald,    costCount: 1,  resultItem: B.apple,       resultCount: 4 },
      { id: 'farm-em-potato',  costItem: B.emerald,    costCount: 1,  resultItem: B.bakedPotato, resultCount: 5 },
    ],
  },
  {
    profession: 'Ferreiro',
    trades: [
      { id: 'smith-coal-em',   costItem: B.coal,       costCount: 12, resultItem: B.emerald,         resultCount: 1 },
      { id: 'smith-iron-em',   costItem: B.ironIngot,  costCount: 4,  resultItem: B.emerald,         resultCount: 1 },
      { id: 'smith-em-pick',   costItem: B.emerald,    costCount: 3,  resultItem: B.ironPick,        resultCount: 1 },
      { id: 'smith-em-sword',  costItem: B.emerald,    costCount: 3,  resultItem: B.ironsword,       resultCount: 1 },
      { id: 'smith-em-shield', costItem: B.emerald,    costCount: 4,  resultItem: B.shield,          resultCount: 1 },
      { id: 'smith-em-dia',    costItem: B.emerald,    costCount: 12, resultItem: B.diamondPick,     resultCount: 1 },
    ],
  },
  {
    profession: 'Armeiro',
    trades: [
      { id: 'armor-coal-em',   costItem: B.coal,       costCount: 12, resultItem: B.emerald,           resultCount: 1 },
      { id: 'armor-iron-em',   costItem: B.ironIngot,  costCount: 4,  resultItem: B.emerald,           resultCount: 1 },
      { id: 'armor-em-helm',   costItem: B.emerald,    costCount: 4,  resultItem: B.ironHelmet,        resultCount: 1 },
      { id: 'armor-em-chest',  costItem: B.emerald,    costCount: 7,  resultItem: B.ironChestplate,    resultCount: 1 },
      { id: 'armor-em-boots',  costItem: B.emerald,    costCount: 4,  resultItem: B.ironBoots,         resultCount: 1 },
      { id: 'armor-em-dchest', costItem: B.emerald,    costCount: 16, resultItem: B.diamondChestplate, resultCount: 1 },
    ],
  },
  {
    profession: 'Flecheiro',
    trades: [
      { id: 'fletch-stick-em', costItem: B.stick,      costCount: 16, resultItem: B.emerald,    resultCount: 1 },
      { id: 'fletch-flint-em', costItem: B.flint,      costCount: 10, resultItem: B.emerald,    resultCount: 1 },
      { id: 'fletch-em-arrow', costItem: B.emerald,    costCount: 1,  resultItem: B.arrow,      resultCount: 16 },
      { id: 'fletch-em-bow',   costItem: B.emerald,    costCount: 2,  resultItem: B.bow,        resultCount: 1 },
      { id: 'fletch-em-steak', costItem: B.emerald,    costCount: 2,  resultItem: B.cookedBeef, resultCount: 4 },
      { id: 'fletch-em-tnt',   costItem: B.emerald,    costCount: 5,  resultItem: B.tnt,        resultCount: 2 },
    ],
  },
];

export function profileForVillager(seedKey: string): VillagerProfile {
  const idx = seedHash(seedKey || 'villager') % PROFESSIONS.length;
  return PROFESSIONS[idx];
}

export function canAffordTrade(inventory: Inventory, trade: VillagerTrade): boolean {
  if (inventory.creative) return true;
  if (inventory.count(trade.costItem) < trade.costCount) return false;
  if (trade.costItem2 && trade.costCount2 && inventory.count(trade.costItem2) < trade.costCount2) return false;
  return true;
}

export function executeVillagerTrade(inventory: Inventory, trade: VillagerTrade): boolean {
  if (!canAffordTrade(inventory, trade)) return false;
  // Verify inventory has space before deducting payment
  const testInv = new Inventory(inventory.creative);
  testInv.load(inventory.serialize());
  if (!inventory.creative) {
    if (!testInv.remove(trade.costItem, trade.costCount)) return false;
    if (trade.costItem2 && trade.costCount2 && !testInv.remove(trade.costItem2, trade.costCount2)) return false;
  }
  const leftover = testInv.add(trade.resultItem, trade.resultCount);
  if (leftover > 0) return false;
  inventory.load(testInv.serialize());
  return true;
}
