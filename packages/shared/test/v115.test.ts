import { describe, expect, it } from 'vitest';
import {
  BOARDS, BOARD_CFGS, BOARD_IDS, ReplayRecorder, actorOf, applyAction, boardOf, botAction, checkReplayConsistency, createGame, groupSetOwner,
  monopolyOf, replayGame, type GameState, type SeatConfig,
} from '../src';

const SEATS: SeatConfig[] = [
  { id: 'a', name: '我', charId: 'jin' }, { id: 'b', name: '阿柚', charId: 'li' },
  { id: 'c', name: '老周', charId: 'wang' }, { id: 'd', name: '阿星', charId: 'xing' },
];
const ok = (s: GameState, seat: number, a: Parameters<typeof applyAction>[2]) => { const r = applyAction(s, seat, a); if (!r.ok) throw new Error(r.error); return r; };
const mk = (board?: 'neon' | 'classic') => createGame({ seed: 9, seats: SEATS, specials: true, itemsV8: true, v19: true, v113: true, v113x: true, ...(board ? { board } : {}) });

/** 格位表（格位 / 类型 / 色组 / 价格），与 README v1.15 一致 */
const TABLE: [number, string, string, number][] = [
  [0, '起点', 'corner', 0], [1, '霓虹巷', 'g1', 9], [2, '旧电子街', 'g1', 9], [3, '机会', 'card', 0], [4, '夜市街', 'g1', 9], [5, '天际观景台', 'tour', 24], [6, '赛博港', 'g2', 13], [7, '光轨站', 'g2', 13],
  [8, '无人岛', 'corner', 0], [9, '数据湾', 'g3', 18], [10, '机会', 'card', 0], [11, '全息广场', 'g3', 18], [12, '霓虹摩天轮', 'tour', 24], [13, '芯片谷', 'g4', 23], [14, '云端区', 'g4', 23], [15, '量子街', 'g4', 23],
  [16, '环球节庆', 'corner', 0], [17, '电音坊', 'g5', 27], [18, '机甲坞', 'g5', 27], [19, '机会', 'card', 0], [20, '全息剧场', 'tour', 24], [21, '天穹塔', 'g6', 32], [22, '星链大道', 'g6', 32], [23, '悬浮区', 'g6', 32],
  [24, '环球航班', 'corner', 0], [25, '黑曜中心', 'g7', 38], [26, '机会', 'card', 0], [27, '镭射CBD', 'g7', 38], [28, '不夜城夜市', 'tour', 24], [29, '税务局', 'tax', 0], [30, '未来之城', 'g8', 46], [31, '穹顶王座', 'g8', 46],
];

describe('v1.15 第 4 张地图：霓虹都市', () => {
  const B = BOARDS.neon;
  it('已注册且可选；名称与描述', () => {
    expect(BOARD_IDS).toContain('neon');
    expect(BOARD_IDS.indexOf('neon')).toBe(BOARD_IDS.length - 1); // 追加在末尾，不改既有顺序
    expect(BOARD_CFGS.neon.name).toBe('霓虹都市');
    expect(BOARD_CFGS.neon.desc).toBeTruthy();
  });
  it('32 格合法：格位 / 类型 / 色组 / 价格与格位表一致', () => {
    expect(B.tiles).toHaveLength(32);
    for (const [i, name, k, price] of TABLE) {
      const t = B.tiles[i];
      expect(t.name).toBe(name);
      if (k.startsWith('g')) { expect(t.kind).toBe('city'); expect(t.group).toBe(k); } else expect(t.kind).toBe(k);
      expect(t.price).toBe(price);
    }
  });
  it('四角位置与规则口径沿用现图', () => {
    expect([0, 8, 16, 24].map((i) => B.tiles[i].corner)).toEqual(['start', 'island', 'festival', 'airport']);
    for (const t of B.tiles) expect(t.side).toBe(t.index % 8 === 0 ? 0 : Math.floor(t.index / 8) + 1);
  });
  it('8 色组齐全、观光地 4 处、机会 4 处、税务局 1 处、无幸运格；城市名不重复', () => {
    expect(Object.keys(B.groups).sort()).toEqual(['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8']);
    expect(Object.values(B.groups).map((g) => g.length)).toEqual([3, 2, 2, 3, 2, 3, 2, 2]);
    expect(B.tours).toEqual([5, 12, 20, 28]);
    expect(B.tiles.filter((t) => t.kind === 'card').map((t) => t.index)).toEqual([3, 10, 19, 26]);
    expect(B.tiles.filter((t) => t.kind === 'tax').map((t) => t.index)).toEqual([29]);
    expect(B.tiles.some((t) => t.kind === 'lucky')).toBe(false);
    const names = B.tiles.filter((t) => t.kind === 'city' || t.kind === 'tour').map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });
  it('地价曲线：色组单调递增，低端低于经典、高端高于经典；观光地 24', () => {
    const p = BOARD_CFGS.neon.groupPrice, c = BOARD_CFGS.classic.groupPrice;
    const arr = Object.values(p);
    for (let k = 1; k < arr.length; k++) expect(arr[k]).toBeGreaterThan(arr[k - 1]);
    expect(p.g1).toBeLessThan(c.g1);
    expect(p.g8).toBeGreaterThan(c.g8);
    expect(BOARD_CFGS.neon.tourPrice).toBe(24);
  });
  it('特殊格：10 号传送门 → 20 全息剧场、26 号奖金格 ¥30，均叠加在机会格上', () => {
    expect(B.specials[10]).toMatchObject({ kind: 'teleport', to: 20 });
    expect(B.specials[26]).toMatchObject({ kind: 'bonus', amount: 30 });
    expect(Object.keys(B.specials).map(Number).sort((a, b) => a - b)).toEqual([10, 26]);
    for (const i of Object.keys(B.specials)) expect(B.tiles[+i].kind).toBe('card');
    expect(B.tiles[20].kind).toBe('tour');
  });
  it('整排独占：四条边各自成立', () => {
    expect(B.sides).toEqual([[1, 2, 4, 5, 6, 7], [9, 11, 12, 13, 14, 15], [17, 18, 20, 21, 22, 23], [25, 27, 28, 30, 31]]);
    for (const side of B.sides) {
      const s = mk('neon');
      for (const i of side) s.tiles[i].owner = 1;
      expect(monopolyOf(s, 1)).toBe('line');
    }
  });
  it('色组独占 ×1.5 与三色组 / 观光地独占', () => {
    const s = mk('neon');
    for (const i of B.groups.g8) s.tiles[i].owner = 2;
    expect(groupSetOwner(s, 30)).toBe(2);
    s.tiles[31].mortgaged = true;
    expect(groupSetOwner(s, 30)).toBeNull();
    const t = mk('neon');
    for (const g of ['g1', 'g3', 'g7'] as const) for (const i of B.groups[g]) t.tiles[i].owner = 0;
    expect(monopolyOf(t, 0)).toBe('triple');
    const u = mk('neon');
    for (const i of B.tours) u.tiles[i].owner = 3;
    expect(monopolyOf(u, 3)).toBe('tour');
  });
  it('传送门与奖金格复用特殊格结算', () => {
    const roll = (from: number, sum: number) => { const t = structuredClone(mk('neon')); t.seats[0].pos = from; t.seats[0].forcedSum = sum; t.turn = 0; t.phase = 'roll'; t.pending = null; return t; };
    const a = roll(24, 2), cash = a.seats[0].cash;
    const r = ok(a, 0, { type: 'roll', zone: 1 });
    expect(r.state.seats[0].pos).toBe(26);
    expect(r.state.seats[0].cash).toBe(cash + 30);
    const r2 = ok(roll(7, 3), 0, { type: 'roll', zone: 1 });
    expect(r2.state.seats[0].pos).toBe(20);
  });
  it('对局写入 board=neon；经典对局与旧快照仍缺省经典', () => {
    expect(mk('neon').board).toBe('neon');
    expect(boardOf(mk('neon')).id).toBe('neon');
    expect(mk().board).toBeUndefined();
    expect(boardOf({}).id).toBe('classic');
    expect(mk('neon').version).toBe(mk().version);
  });
  it('机器人三档整局可打完，回放一致（含特殊格）', () => {
    for (const difficulty of ['easy', 'normal', 'hard'] as const) for (const seed of [11, 22]) {
      const seats = SEATS.map((x) => ({ ...x, isBot: true, difficulty }));
      const cfg = { seed, seats, specials: true, itemsV8: true, v19: true, v113: true, v113x: true, board: 'neon' as const };
      let s = createGame(cfg);
      const rec = new ReplayRecorder(cfg);
      let steps = 0;
      while (s.phase !== 'ended' && steps++ < 8000) {
        const who = actorOf(s), a = botAction(s, who);
        rec.push(who, a);
        s = ok(s, who, a).state;
      }
      expect(s.phase).toBe('ended');
      const record = rec.toRecord(s);
      expect(record.board).toBe('neon');
      expect(checkReplayConsistency(record, s).ok).toBe(true);
      expect(replayGame(record).state.board).toBe('neon');
    }
  });
});
