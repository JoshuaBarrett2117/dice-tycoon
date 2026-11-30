import { describe, expect, it } from 'vitest';
import { ITEM_IDS, ITEM_PRICES, applyAction, createGame, investedValue, redeemCost, sellPrice, takeoverCost, type GameState, type SeatConfig } from '../src';

const SEATS: SeatConfig[] = [
  { id: 'a', name: '我', charId: 'jin' }, { id: 'b', name: '阿柚', charId: 'li' },
  { id: 'c', name: '老周', charId: 'wang' }, { id: 'd', name: '阿星', charId: 'xing' },
];
const mk = (v113 = true) => createGame({ seed: 7, seats: SEATS, itemsV8: true, v19: true, v113 });
function ok(s: GameState, seat: number, a: Parameters<typeof applyAction>[2]) {
  const r = applyAction(s, seat, a); if (!r.ok) throw new Error(r.error); return r;
}
function landOn(target: number, tweak: (s: GameState) => void) {
  for (let seed = 1; seed < 2000; seed++) {
    const s = mk(); s.rng = seed; s.seats[0].pos = target - 5; if (s.seats[0].pos < 0) s.seats[0].pos += 32;
    tweak(s);
    const r = applyAction(s, 0, { type: 'roll', zone: 1 });
    if (r.ok && r.state.seats[0].pos === target && !r.events.some((e) => e.t === 'doubles')) return { s, r };
  }
  throw new Error('no seed');
}

describe('v1.13 道具售出 8 折', () => {
  it('各道具售价 = floor(购买价×0.8)，强制收购卡 200→160', () => {
    for (const id of ITEM_IDS) expect(sellPrice(id)).toBe(Math.floor(ITEM_PRICES[id] * 0.8));
    expect(sellPrice('forceBuy')).toBe(160);
  });
  it('售出：移除手牌、加现金、写事件；没有该道具 / 旧局拒绝', () => {
    const s = mk(); s.seats[0].items = ['shield']; s.seats[0].cash = 100;
    const r = ok(s, 0, { type: 'sellItem', item: 'shield' });
    expect(r.state.seats[0].items).toEqual([]);
    expect(r.state.seats[0].cash).toBe(100 + sellPrice('shield'));
    expect(r.events.some((e) => e.t === 'shopSell')).toBe(true);
    expect(applyAction(r.state, 0, { type: 'sellItem', item: 'shield' }).ok).toBe(false);
    const old = mk(false); old.seats[0].items = ['shield'];
    expect(applyAction(old, 0, { type: 'sellItem', item: 'shield' }).ok).toBe(false);
  });
});

describe('v1.13 收购抵押地产自动解除抵押', () => {
  it('买家付 ×0.7 收购价 + 赎回金；卖家得收购价（赎回金归银行）；抵押解除', () => {
    const { s, r } = landOn(9, (s) => { s.tiles[9] = { owner: 1, lv: 2, mortgaged: true }; s.seats[0].cash = 5000; });
    const cost = r.state.pending!.options[0].cost;
    expect(cost).toBe(takeoverCost(s, 0, 9));
    const base = Math.round(investedValue(s, 9) * 2 * (1 - 0) * 0.7);
    expect(cost).toBe(base + redeemCost(s, 9));
    const c0 = r.state.seats[0].cash, c1 = r.state.seats[1].cash;
    const r2 = ok(r.state, 0, { type: 'choose', option: 0 });
    expect(r2.state.tiles[9]).toMatchObject({ owner: 0, mortgaged: false });
    expect(r2.state.seats[0].cash).toBe(c0 - cost);
    expect(r2.state.seats[1].cash).toBe(c1 + base);
  });
  it('强制收购卡同样自动解除抵押', () => {
    const s = mk(); s.seats[0].items = ['forceBuy']; s.tiles[10] = { owner: 1, lv: 2, mortgaged: true };
    const r = ok(s, 0, { type: 'useItem', item: 'forceBuy', target: 10 });
    expect(r.state.tiles[10]).toMatchObject({ owner: 0, mortgaged: false });
  });
});

import { CHARACTERS, CHAR_IDS, charStats } from '../src';
describe('v1.13 角色能力值展示', () => {
  it('展示数据与 CharacterDef 一致', () => {
    for (const id of CHAR_IDS) {
      const c = CHARACTERS[id]; const m = Object.fromEntries(charStats(id).map((r) => [r.key, r.value]));
      expect(m.control).toBe(`${Math.round(c.control * 100)}%`);
      expect(m.buildDiscount === '无').toBe(c.buildDiscount === 0);
      expect(m.takeoverDiscount === '无').toBe(c.takeoverDiscount === 0);
      expect(m.tollBonus === '无').toBe(c.tollBonus === 0);
      expect(m.tollCut === '无').toBe(c.tollCut === 0);
      expect(m.salaryBonus === '无').toBe(c.salaryBonus === 0);
    }
    expect(charStats('panda').find((r) => r.key === 'buildDiscount')!.value).toBe('-15%');
  });
});
