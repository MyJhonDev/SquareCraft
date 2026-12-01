import { armorSlotIndex, canHoldInOffhand, itemInfo } from '../blocks/registry';
import { furnaceAccept, type ContainerData } from '../containers/containers';
import type { Inventory, Stack } from './inventory';

export type DragDistributeMode = 'even' | 'single';

const cloneStack = (s: Stack | null | undefined): Stack | null => (s ? { ...s } : null);

export interface SlotContext {
  inventory: Inventory;
  container?: ContainerData;
  partnerContainer?: ContainerData;
}

export function readSlot(ctx: SlotContext, index: number): Stack | null {
  const { inventory, container, partnerContainer } = ctx;
  if (index >= 0 && index < 36) return inventory.slots[index] ?? null;
  if (index === 36) return inventory.offhand;
  if (index >= 37 && index < 46) return inventory.crafting[index - 37] ?? null;
  if (index >= 46 && index < 50) return inventory.armor[index - 46] ?? null;
  if (container && index >= 100 && index < 100 + container.slots.length) {
    return container.slots[index - 100] ?? null;
  }
  if (
    container &&
    partnerContainer &&
    index >= 100 + container.slots.length &&
    index < 100 + container.slots.length + partnerContainer.slots.length
  ) {
    return partnerContainer.slots[index - 100 - container.slots.length] ?? null;
  }
  return null;
}

export function writeSlot(ctx: SlotContext, index: number, stack: Stack | null): void {
  const { inventory, container, partnerContainer } = ctx;
  const clean = stack && stack.count > 0 ? { ...stack } : null;
  if (index >= 0 && index < 36) {
    inventory.slots[index] = clean;
    return;
  }
  if (index === 36) {
    inventory.offhand = clean;
    return;
  }
  if (index >= 37 && index < 46) {
    inventory.crafting[index - 37] = clean;
    return;
  }
  if (index >= 46 && index < 50) {
    inventory.armor[index - 46] = clean;
    return;
  }
  if (container && index >= 100 && index < 100 + container.slots.length) {
    container.slots[index - 100] = clean;
    return;
  }
  if (
    container &&
    partnerContainer &&
    index >= 100 + container.slots.length &&
    index < 100 + container.slots.length + partnerContainer.slots.length
  ) {
    partnerContainer.slots[index - 100 - container.slots.length] = clean;
  }
}

export function canAcceptSlot(ctx: SlotContext, index: number, stack: Stack): boolean {
  const { container, partnerContainer } = ctx;
  if (index >= 0 && index < 36) return true;
  if (index === 36) return canHoldInOffhand(stack.id);
  if (index >= 37 && index < 46) return true;
  if (index >= 46 && index < 50) return armorSlotIndex(stack.id) === index - 46;
  if (container && index >= 100 && index < 100 + container.slots.length) {
    return container.kind === 'chest' || furnaceAccept(index - 100, stack);
  }
  if (
    container &&
    partnerContainer &&
    index >= 100 + container.slots.length &&
    index < 100 + container.slots.length + partnerContainer.slots.length
  ) {
    return partnerContainer.kind === 'chest';
  }
  return false;
}

export function compatibleForDistribute(ctx: SlotContext, index: number, origin: Stack, base: Stack | null): boolean {
  if (!canAcceptSlot(ctx, index, origin)) return false;
  const max = itemInfo(origin.id).stackSize;
  if (!base) return max >= 1;
  return base.id === origin.id && base.durability === origin.durability && base.count < max;
}

/**
 * Stateful Minecraft-style mouse hold-and-drag stack distributor:
 * - `'even'` (M1 / left drag): divides `originCursor` evenly across all visited compatible slots.
 * - `'single'` (M2 / right drag): places 1 item from `originCursor` into each visited compatible slot.
 */
export class DragDistributor {
  readonly originCursor: Stack;
  readonly visited: number[] = [];
  private readonly baseSnapshots = new Map<number, Stack | null>();
  applied = false;

  constructor(
    readonly ctx: SlotContext,
    readonly mode: DragDistributeMode,
    originCursor?: Stack,
  ) {
    const cur = originCursor ?? ctx.inventory.cursor;
    if (!cur || cur.count <= 0) throw new Error('DragDistributor requires a non-empty cursor stack.');
    this.originCursor = { ...cur };
  }

  visit(slotIndex: number, applyImmediately = true): boolean {
    if (this.visited.includes(slotIndex)) return false;
    const base = this.baseSnapshots.has(slotIndex)
      ? this.baseSnapshots.get(slotIndex)!
      : cloneStack(readSlot(this.ctx, slotIndex));
    if (!compatibleForDistribute(this.ctx, slotIndex, this.originCursor, base)) return false;
    if (this.mode === 'single' && this.visited.length >= this.originCursor.count) return false;
    this.baseSnapshots.set(slotIndex, base);
    this.visited.push(slotIndex);
    if (applyImmediately) this.apply();
    return true;
  }

  apply(): void {
    for (const [slotIndex, base] of this.baseSnapshots) {
      writeSlot(this.ctx, slotIndex, base);
    }
    const n = this.visited.length;
    if (n === 0) {
      this.ctx.inventory.cursor = { ...this.originCursor };
      this.ctx.inventory.revision++;
      return;
    }
    const max = itemInfo(this.originCursor.id).stackSize;
    let remaining = this.originCursor.count;

    if (this.mode === 'single') {
      for (const slotIndex of this.visited) {
        if (remaining <= 0) break;
        const base = this.baseSnapshots.get(slotIndex) ?? null;
        const curCount = base?.count ?? 0;
        if (curCount >= max) continue;
        writeSlot(this.ctx, slotIndex, { ...this.originCursor, count: curCount + 1 });
        remaining -= 1;
      }
    } else {
      const perSlot = n <= this.originCursor.count ? Math.floor(this.originCursor.count / n) : 1;
      for (const slotIndex of this.visited) {
        if (remaining <= 0) break;
        const base = this.baseSnapshots.get(slotIndex) ?? null;
        const curCount = base?.count ?? 0;
        const room = Math.max(0, max - curCount);
        const add = Math.min(perSlot, room, remaining);
        if (add > 0) {
          writeSlot(this.ctx, slotIndex, { ...this.originCursor, count: curCount + add });
          remaining -= add;
        }
      }
    }

    this.ctx.inventory.cursor = remaining > 0 ? { ...this.originCursor, count: remaining } : null;
    this.ctx.inventory.revision++;
    this.applied = true;
  }

  cancel(): void {
    for (const [slotIndex, base] of this.baseSnapshots) {
      writeSlot(this.ctx, slotIndex, base);
    }
    this.ctx.inventory.cursor = { ...this.originCursor };
    this.ctx.inventory.revision++;
    this.applied = false;
  }
}
