import { describe, expect, it } from 'vitest';
import { ReplayPlayer, ReplayRecorder, actorOf, botAction, applyAction, createGame, seatDiceSkin, validDice, type SeatConfig } from '../src';

const SEATS: SeatConfig[] = [
  { id: 'a', name: '我', charId: 'jin', dice: 'dice_gold' }, { id: 'b', name: '机', charId: 'li', isBot: true, dice: 'dice_gold' },
  { id: 'c', name: '乙', charId: 'wang', dice: 'dice_jade' }, { id: 'd', name: '丙', charId: 'xing' },
];

describe('v1.14 骰子皮肤按座位', () => {
  it('合法性：dice_ 小写；plain/非法/空 视为普通', () => {
    expect(validDice('dice_gold')).toBe(true);
    for (const x of ['dice_plain', 'gold', 'dice_X', 'dice_', '', undefined, 3]) expect(validDice(x)).toBe(false);
  });
  it('机器人恒用普通骰子（即使配置了皮肤）；真人用各自皮肤；缺省普通；互不串用', () => {
    const s = createGame({ seed: 1, seats: SEATS });
    expect(s.seats.map(seatDiceSkin)).toEqual(['gold', null, 'jade', null]);
    expect(s.seats[1].dice).toBeUndefined();
  });
  it('回放：配置带皮肤则重放状态带皮肤；旧回放（无字段）缺省普通', () => {
    const cfg = { seed: 5, seats: SEATS };
    const g = createGame(cfg); const rec = new ReplayRecorder(cfg);
    expect(rec.toRecord(g).seats[0].dice).toBe('dice_gold');
    const old = { seed: 5, seats: SEATS.map(({ dice: _d, ...r }) => r) };
    const og = createGame(old);
    expect(og.seats.every((p) => seatDiceSkin(p) === null)).toBe(true);
    void ReplayPlayer; void applyAction;
  });
});

import { marksOf, type GameState } from '../src';
const ok2 = (s: GameState, seat: number, a: Parameters<typeof applyAction>[2]) => { const r = applyAction(s, seat, a); if (!r.ok) throw new Error(r.error); return r; };
const four = (): GameState => createGame({ seed: 3, itemsV8: true, seats: [
  { id: 'a', name: 'A', charId: 'jin' }, { id: 'b', name: 'B', charId: 'li' }, { id: 'c', name: 'C', charId: 'wang' }, { id: 'd', name: 'D', charId: 'xing' }] });

describe('v1.14 持续标识视图 marksOf', () => {
  it('初始无任何标识', () => {
    const m = marksOf(four());
    expect(m.roadblocks).toEqual([]);
    expect(m.seats.every((x) => !x.frozen && !x.shield && !x.doubleToll && !x.taxFree)).toBe(true);
  });
  it('路障：放置后出现、被触发后清除', () => {
    const s = four(); s.seats[0].items = ['roadblock'];
    const r = ok2(s, 0, { type: 'useItem', item: 'roadblock', target: 3 });
    expect(marksOf(r.state).roadblocks).toEqual([3]);
    const t = structuredClone(r.state); t.turn = 1; t.seats[1].pos = 0; t.seats[1].forcedSum = 8;
    expect(marksOf(ok2(t, 1, { type: 'roll', zone: 2 }).state).roadblocks).toEqual([]);
  });
  it('冻结：被冻结者出现冰冻标识，其下回合跳过后清除', () => {
    const s = four(); s.seats[0].items = ['freeze'];
    const r = ok2(s, 0, { type: 'useItem', item: 'freeze', target: 1 });
    expect(marksOf(r.state).seats.map((x) => x.frozen)).toEqual([false, true, false, false]);
    let cur = r.state; let guard = 0;
    while (marksOf(cur).seats[1].frozen && guard++ < 60) { cur = ok2(cur, actorOf(cur), botAction(cur, actorOf(cur))).state; }
    expect(marksOf(cur).seats[1].frozen).toBe(false);
  });
  it('护盾 / 双倍收租 / 免税：使用后出现，状态清除后消失；破产者不显示', () => {
    const s = four(); s.seats[0].items = ['shield', 'doubleToll', 'taxFree'];
    let r = ok2(s, 0, { type: 'useItem', item: 'shield' });
    r = ok2(r.state, 0, { type: 'useItem', item: 'doubleToll' });
    r = ok2(r.state, 0, { type: 'useItem', item: 'taxFree' });
    expect(marksOf(r.state).seats[0]).toEqual({ frozen: false, shield: true, doubleToll: true, taxFree: true });
    const c = structuredClone(r.state); c.seats[0].shield = false; c.seats[0].taxFree = false; c.seats[0].doubleToll = false;
    expect(marksOf(c).seats[0]).toEqual({ frozen: false, shield: false, doubleToll: false, taxFree: false });
    const b = structuredClone(r.state); b.seats[0].bankrupt = true;
    expect(marksOf(b).seats[0].shield).toBe(false);
  });
});

import { charStats, charStatsAt, levelChanges } from '../src';
describe('v1.14 养成成长值与升级对照', () => {
  it('Lv.1 与基础能力值一致', () => {
    for (const id of ['jin', 'xing', 'tang'] as const) expect(charStatsAt(id, 1).map(({ key, label, value }) => ({ key, label, value }))).toEqual(charStats(id));
  });
  it('升级只让基础 > 0 的项成长，且对照列出变化项', () => {
    const ch = levelChanges('jin', 1, 2);
    expect(ch.map((c) => c.key)).toEqual(['control', 'buildDiscount']);
    expect(ch[0]).toMatchObject({ before: '45%', after: '45.5%', delta: '+0.5%' });
    expect(ch[1]).toMatchObject({ before: '-8%', after: '-8.2%', delta: '+0.2%' });
    expect(levelChanges('jin', 5, 5)).toEqual([]);
    expect(levelChanges('tang', 1, 3).map((c) => c.key)).toEqual(['control', 'salaryBonus']);
  });
  it('满级 Lv.20 累计成长', () => {
    expect(charStatsAt('xing', 20)[0].value).toBe('74.5%');
  });
});
