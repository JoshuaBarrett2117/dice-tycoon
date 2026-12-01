import { describe, expect, it } from 'vitest';
import {
  BOARDS, BOARD_CFGS, BOARD_IDS, GROUP_COLOR, ReplayRecorder, actorOf, applyAction, botAction, checkReplayConsistency, createGame, tollOf,
  type CardId, type GameEvent, type GameState, type SeatConfig,
} from '../src';

const SEATS: SeatConfig[] = [
  { id: 'a', name: '我', charId: 'jin' }, { id: 'b', name: '阿柚', charId: 'li' },
  { id: 'c', name: '老周', charId: 'wang' }, { id: 'd', name: '阿星', charId: 'xing' },
];
const mk = (board: 'classic' | 'alpine' = 'classic', v113x = true) => createGame({ seed: 7, seats: SEATS, specials: false, itemsV8: true, v19: true, v113: true, v113x, board });
const ok = (s: GameState, seat: number, a: Parameters<typeof applyAction>[2]) => { const r = applyAction(s, seat, a); if (!r.ok) throw new Error(r.error); return r; };

/** 在 board 上让 0 号玩家恰好落在 target，返回落地结果（遍历种子，避开双数） */
function landOn(board: 'classic' | 'alpine', target: number, tweak: (s: GameState) => void = () => {}, want?: (ev: GameEvent[]) => boolean) {
  for (let seed = 1; seed < 6000; seed++) {
    const s = mk(board); s.rng = seed; s.seats[0].pos = (target - 5 + 32) % 32;
    tweak(s);
    const r = applyAction(s, 0, { type: 'roll', zone: 1 });
    if (r.ok && (want ? true : r.state.seats[0].pos === target) && !r.events.some((e) => e.t === 'doubles') && (!want || want(r.events))) return { s, r };
  }
  throw new Error('no seed');
}
const cardOf = (ev: GameEvent[]): CardId | null => { const c = ev.find((e) => e.t === 'card'); return c && c.t === 'card' ? c.card : null; };

describe('v1.13 第 3 张地图：极光雪域', () => {
  const B = BOARDS.alpine;
  it('已注册，32 格、四角与经典一致、8 个色组齐全、观光地 4 处', () => {
    expect(BOARD_IDS).toContain('alpine');
    expect(B.tiles).toHaveLength(32);
    expect([0, 8, 16, 24].map((i) => B.tiles[i].corner)).toEqual(['start', 'island', 'festival', 'airport']);
    expect(Object.keys(B.groups)).toHaveLength(8);
    for (const g of Object.values(B.groups)) expect(g.length).toBeGreaterThanOrEqual(2);
    expect(B.tours).toHaveLength(4);
    expect(B.tiles.filter((t) => t.kind === 'lucky').map((t) => t.index)).toEqual([10, 26]);
    expect(B.tiles.filter((t) => t.kind === 'card')).toHaveLength(2);
    expect(B.tiles.filter((t) => t.kind === 'tax')).toHaveLength(1);
    expect(new Set(B.tiles.map((t) => t.name)).size).toBeGreaterThanOrEqual(28);
    expect(GROUP_COLOR.lucky).toBeTruthy();
    expect(BOARD_CFGS.alpine.name).toBe('极光雪域');
  });
  it('机器人整局可打完，回放与终局一致（含幸运格 / 新机会卡）', () => {
    for (const seed of [11, 22, 33]) {
      let s = createGame({ seed, seats: SEATS.map((x) => ({ ...x, isBot: true })), specials: false, itemsV8: true, v19: true, v113: true, v113x: true, board: 'alpine' });
      const rec = new ReplayRecorder({ seed, seats: SEATS.map((x) => ({ ...x, isBot: true })), specials: false, itemsV8: true, v19: true, v113: true, v113x: true, board: 'alpine' });
      let steps = 0;
      while (s.phase !== 'ended' && steps++ < 6000) {
        const who = actorOf(s), a = botAction(s, who);
        rec.push(who, a);
        s = ok(s, who, a).state;
      }
      expect(s.phase).toBe('ended');
      expect(checkReplayConsistency(rec.toRecord(s), s).ok).toBe(true);
    }
  });
});

describe('v1.13 幸运格', () => {
  it('停留得现金（10 / 25）或道具；事件与日志文本齐全', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed < 400 && seen.size < 3; seed++) {
      const s = mk('alpine'); s.rng = seed; s.seats[0].pos = 5; s.seats[0].items = [];
      const before = s.seats[0].cash;
      const r = applyAction(s, 0, { type: 'roll', zone: 1 });
      if (!r.ok || r.state.seats[0].pos !== 10 || r.events.some((e) => e.t === 'doubles')) continue;
      const c = cardOf(r.events)!;
      expect(['luckyCash', 'luckyItem']).toContain(c);
      if (c === 'luckyItem') { expect(r.state.seats[0].items.length).toBe(1); expect(r.events.some((e) => e.t === 'itemGained')).toBe(true); seen.add('item'); }
      else {
        expect([10, 25]).toContain(r.state.seats[0].cash - before);
        seen.add(`cash${r.state.seats[0].cash - before}`);
      }
    }
    expect(seen.has('item')).toBe(true);
    expect([...seen].some((x) => x.startsWith('cash'))).toBe(true);
  });
  it('手牌已满时抽到道具改发现金 10 万', () => {
    for (let seed = 1; seed < 400; seed++) {
      const s = mk('alpine'); s.rng = seed; s.seats[0].pos = 5; s.seats[0].items = ['shield', 'dice', 'swap'];
      const before = s.seats[0].cash;
      const r = applyAction(s, 0, { type: 'roll', zone: 1 });
      if (!r.ok || r.state.seats[0].pos !== 10 || r.events.some((e) => e.t === 'doubles')) continue;
      expect(r.state.seats[0].items).toHaveLength(3);
      expect(r.state.seats[0].cash).toBeGreaterThanOrEqual(before + 10);
      return;
    }
    throw new Error('no seed');
  });
});

describe('v1.13 新机会卡', () => {
  const ids: CardId[] = ['lottery', 'charity', 'robinHood', 'tourGuide', 'stock'];
  it('v113x 局的牌池包含 5 张新卡；旧局（无 v113x）永远抽不到', () => {
    const got = new Set<CardId>();
    for (let seed = 1; seed < 4000 && ids.some((i) => !got.has(i)); seed++) {
      const s = mk('classic'); s.rng = seed; s.seats[0].pos = 13; // 经典图 18 号机会格
      const r = applyAction(s, 0, { type: 'roll', zone: 1 });
      if (r.ok) { const c = cardOf(r.events); if (c) got.add(c); }
    }
    for (const i of ids) expect(got.has(i)).toBe(true);
    for (let seed = 1; seed < 1500; seed++) {
      const s = mk('classic', false); s.rng = seed; s.seats[0].pos = 13;
      const r = applyAction(s, 0, { type: 'roll', zone: 1 });
      if (r.ok) expect(ids).not.toContain(cardOf(r.events));
    }
  });
  const trigger = (id: CardId, tweak: (s: GameState) => void = () => {}) => landOn('classic', 18, tweak, (ev) => cardOf(ev) === id);
  it('彩票中奖：现金 +10/20/40 之一', () => {
    const { s, r } = trigger('lottery');
    const b = r.events.find((e) => e.t === 'bonus');
    expect(b && b.t === 'bonus' && [10, 20, 40].includes(b.amount)).toBe(true);
    expect(r.state.seats[0].cash).toBeGreaterThan(s.seats[0].cash);
  });
  it('慈善捐款：付银行 10 万并获得免单券', () => {
    const { s, r } = trigger('charity');
    expect(r.state.seats[0].cash).toBe(s.seats[0].cash - 10);
    expect(r.state.seats[0].shield).toBe(true);
  });
  it('劫富济贫：现金最多的对手付 8 万给你；对手不足则只取其现金', () => {
    const { s, r } = trigger('robinHood', (s) => { s.seats[2].cash = 900; });
    expect(r.state.seats[2].cash).toBe(892);
    expect(r.state.seats[0].cash).toBe(s.seats[0].cash + 8);
    const t = trigger('robinHood', (s) => { s.seats[1].cash = 3; s.seats[2].cash = 2; s.seats[3].cash = 1; });
    expect(t.r.state.seats[1].cash).toBe(0);
    expect(t.r.state.seats[1].bankrupt).toBe(false);
  });
  it('导游邀请：前进到最近的观光地（经典图 18→20 圣托里尼）并结算落地', () => {
    const { r } = trigger('tourGuide');
    expect(r.state.seats[0].pos).toBe(20);
    expect(r.state.pending?.kind).toBe('buy'); // 无主观光地：落地结算出购买选项
  });
  it('股市波动：现金涨跌 10%，绝对值不超过 20 万', () => {
    const { s, r } = trigger('stock');
    const d = Math.abs(r.state.seats[0].cash - s.seats[0].cash);
    expect(d).toBeLessThanOrEqual(20);
  });
});

describe('v1.13 过路费收入统计（结算额外金币奖励用）', () => {
  it('收取过路费计入收款人 tollIn，银行罚款 / 税不计', () => {
    const s = createGame({ seed: 3, seats: SEATS, itemsV8: true, v19: true, v113: true });
    s.tiles[9] = { owner: 1, lv: 1, mortgaged: false };
    let found = false;
    for (let seed = 1; seed < 3000 && !found; seed++) {
      const g = structuredClone(s); g.rng = seed; g.seats[0].pos = 4; g.seats[0].cash = 5000;
      const r = applyAction(g, 0, { type: 'roll', zone: 1 });
      if (r.ok && r.state.seats[0].pos === 9 && !r.events.some((e) => e.t === 'doubles')) {
        const paid = r.events.find((e) => e.t === 'pay' && e.reason === 'toll');
        if (paid && paid.t === 'pay') { expect(r.state.seats[1].tollIn).toBe(paid.amount); expect(r.state.seats[0].tollIn ?? 0).toBe(0); found = true; }
      }
    }
    expect(found).toBe(true);
    expect(tollOf(s, 9)).toBeGreaterThan(0);
  });
});
