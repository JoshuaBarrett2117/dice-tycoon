import { describe, expect, it } from 'vitest';
import {
  BOT_CHAR_IDS, CHARACTERS, CHAR_IDS, FREE_CHAR_IDS, PAID_CHAR_IDS, RULES, ReplayRecorder, actorOf, applyAction, botAction, canPlayerUseChar,
  charStats, charStatsAt, createGame, levelChanges, mortgagePayout, mortgageValue, pickBotChars, redeemCost, replayGame, totalAssets,
  type GameState, type SeatConfig,
} from '../src';

/** v1.15 付费角色「典当阿当」（dang）：被动抵押得款 +10%（封顶赎回价）+ 主动「赎当」 */
const SEATS: SeatConfig[] = [
  { id: 'a', name: '当', charId: 'dang' }, { id: 'b', name: 'b', charId: 'li' },
  { id: 'c', name: 'c', charId: 'wang' }, { id: 'd', name: 'd', charId: 'xing' },
];
const mk = (seats = SEATS) => createGame({ seed: 9, seats, itemsV8: true, v19: true, v113: true, v113x: true, specials: true });
function ok(s: GameState, seat: number, a: Parameters<typeof applyAction>[2]) {
  const r = applyAction(s, seat, a); if (!r.ok) throw new Error(r.error); return r;
}
/** 城市格（经典棋盘 1、3 号地价 10，31 号地价 40） */
const own = (s: GameState, seat: number, i: number, lv: number, mortgaged = false) => { s.tiles[i] = { owner: seat, lv, mortgaged }; };

describe('v1.15 典当阿当：基础数据', () => {
  it('付费划分、控骰与被动数值', () => {
    expect(PAID_CHAR_IDS).toEqual(['tang', 'dang']);
    expect(FREE_CHAR_IDS).toHaveLength(6);
    expect(FREE_CHAR_IDS).not.toContain('dang');
    expect(CHAR_IDS).toContain('dang');
    expect(CHARACTERS.dang).toMatchObject({ name: '典当阿当', control: 0.4, mortgageBonus: 0.1, buildDiscount: 0, takeoverDiscount: 0, tollBonus: 0, tollCut: 0, salaryBonus: 0 });
    expect(RULES).toMatchObject({ dangSkillRedeemRate: 0.5, dangSkillCap: 30, dangSkillCash: 10, skillCooldown: 5 });
  });
  it('能力值 / 成长 / 升级对照与 charStats 口径一致', () => {
    const m = Object.fromEntries(charStats('dang').map((r) => [r.key, r.value]));
    expect(m).toMatchObject({ control: '40%', mortgageBonus: '+10%', salaryBonus: '无' });
    for (const id of CHAR_IDS) if (id !== 'dang') expect(charStats(id).find((r) => r.key === 'mortgageBonus')!.value).toBe('无');
    expect(charStatsAt('dang', 1).map(({ key, label, value }) => ({ key, label, value }))).toEqual(charStats('dang'));
    expect(charStatsAt('dang', 6).find((r) => r.key === 'mortgageBonus')!.value).toBe('+11%');
    const ch = levelChanges('dang', 1, 2);
    expect(ch.map((c) => c.key)).toEqual(['control', 'mortgageBonus']);
    expect(ch[1]).toMatchObject({ label: '抵押得款加成', before: '+10%', after: '+10.2%', delta: '+0.2%' });
    expect(levelChanges('jin', 1, 2).map((c) => c.key)).not.toContain('mortgageBonus');
  });
});

describe('v1.15 被动「老字号当铺」：抵押得款 +10%，封顶赎回价', () => {
  it('阿当抵押多得 10%（= 赎回价，零息周转）；其他角色不变', () => {
    const s = mk(); own(s, 0, 1, 2); own(s, 1, 3, 2);
    const base = mortgageValue(s, 1);
    expect(mortgagePayout(s, 0, 1)).toBe(Math.min(redeemCost(s, 1), Math.round(base * 1.1)));
    expect(mortgagePayout(s, 0, 1)).toBeGreaterThan(base);
    expect(mortgagePayout(s, 1, 3)).toBe(mortgageValue(s, 3));
    const c0 = s.seats[0].cash;
    const r = ok(s, 0, { type: 'mortgage', tile: 1 });
    expect(r.state.seats[0].cash).toBe(c0 + mortgagePayout(s, 0, 1));
    expect(r.events.find((e) => e.t === 'mortgage')).toMatchObject({ amount: mortgagePayout(s, 0, 1) });
  });
  it('边界：反复抵押 / 赎回不能套利（得款永不超过赎回价）；所有格子所有等级都成立', () => {
    const s = mk();
    for (let i = 0; i < s.tiles.length; i++) for (let lv = 0; lv <= 4; lv++) {
      const t = structuredClone(s); own(t, 0, i, lv);
      expect(mortgagePayout(t, 0, i)).toBeLessThanOrEqual(redeemCost(t, i));
    }
    let t = mk(); own(t, 0, 1, 3); const c0 = t.seats[0].cash;
    for (let k = 0; k < 5; k++) { t = ok(t, 0, { type: 'mortgage', tile: 1 }).state; t = ok(t, 0, { type: 'redeem', tile: 1 }).state; }
    expect(t.seats[0].cash).toBeLessThanOrEqual(c0);
  });
  it('总资产口径：抵押后总资产 = 原资产 + (得款 − 赎回价)，阿当不亏', () => {
    const s = mk(); own(s, 0, 1, 2);
    const a0 = totalAssets(s, 0), r = ok(s, 0, { type: 'mortgage', tile: 1 });
    expect(totalAssets(r.state, 0)).toBe(a0 + mortgagePayout(s, 0, 1) - redeemCost(s, 1));
  });
});

describe('v1.15 主动「赎当」', () => {
  it('半价赎回赎回价最高的抵押地产，进入 5 回合冷却', () => {
    const s = mk(); own(s, 0, 1, 1, true); own(s, 0, 3, 3, true); s.seats[0].cash = 500;
    const big = redeemCost(s, 3) >= redeemCost(s, 1) ? 3 : 1, small = big === 3 ? 1 : 3;
    const cut = Math.min(RULES.dangSkillCap, Math.round(redeemCost(s, big) * RULES.dangSkillRedeemRate));
    const r = ok(s, 0, { type: 'useSkill' });
    expect(r.state.tiles[big].mortgaged).toBe(false);
    expect(r.state.tiles[small].mortgaged).toBe(true);
    expect(r.state.seats[0].cash).toBe(500 - (redeemCost(s, big) - cut));
    expect(r.state.seats[0].skillCd).toBe(RULES.skillCooldown);
    expect(r.events.find((e) => e.t === 'redeem')).toMatchObject({ seat: 0, tile: big, cost: redeemCost(s, big) - cut });
    expect(applyAction(r.state, 0, { type: 'useSkill' }).ok).toBe(false);
  });
  it('减免上限 30 万：高价地产只减 30', () => {
    const s = mk(); own(s, 0, 31, 4, true); s.seats[0].cash = 900;
    const full = redeemCost(s, 31);
    expect(Math.round(full * 0.5)).toBeGreaterThan(30);
    expect(ok(s, 0, { type: 'useSkill' }).state.seats[0].cash).toBe(900 - (full - 30));
  });
  it('现金付不起最贵的 → 退而赎回付得起的；同价取序号小', () => {
    const s = mk(); own(s, 0, 1, 0, true); own(s, 0, 31, 4, true);
    const cost1 = redeemCost(s, 1) - Math.min(30, Math.round(redeemCost(s, 1) * 0.5));
    s.seats[0].cash = cost1;
    const r = ok(s, 0, { type: 'useSkill' });
    expect(r.state.tiles[1].mortgaged).toBe(false);
    expect(r.state.tiles[31].mortgaged).toBe(true);
    expect(r.state.seats[0].cash).toBe(0);
  });
  it('没有抵押地产 / 都付不起 / 只有他人的抵押地产 → 获得 10 万周转金', () => {
    const s = mk(); own(s, 1, 1, 2, true); s.seats[0].cash = 50;
    const r = ok(s, 0, { type: 'useSkill' });
    expect(r.state.seats[0].cash).toBe(60);
    expect(r.state.tiles[1]).toMatchObject({ owner: 1, mortgaged: true });
    const t = mk(); own(t, 0, 3, 4, true); t.seats[0].cash = 1;
    const r2 = ok(t, 0, { type: 'useSkill' });
    expect(r2.state.seats[0].cash).toBe(11);
    expect(r2.state.tiles[3].mortgaged).toBe(true);
  });
  it('冷却按自己的回合递减，5 回合后可再用；只能在掷骰阶段使用', () => {
    let s = mk(); s = ok(s, 0, { type: 'useSkill' }).state;
    expect(s.seats[0].skillCd).toBe(5);
    // 冷却递减走 startTurn：模拟 5 次轮到自己
    for (let k = 0; k < 5; k++) { s = structuredClone(s); s.seats[0].skillCd--; }
    expect(ok(s, 0, { type: 'useSkill' }).ok).toBe(true);
    const c = mk(); c.phase = 'choose'; c.pending = { kind: 'buy', seat: 0, tile: 1, options: [], again: false };
    expect(applyAction(c, 0, { type: 'useSkill' }).ok).toBe(false);
  });
});

describe('v1.15 权限：玩家付费权限 vs 机器人角色池', () => {
  it('未购不可选、单机不可用、已购联机可用；免费角色恒可用', () => {
    expect(canPlayerUseChar('dang', 'online')).toBe(false);
    expect(canPlayerUseChar('dang', 'online', new Set(['tang']))).toBe(false);
    expect(canPlayerUseChar('dang', 'online', new Set(['dang']))).toBe(true);
    expect(canPlayerUseChar('dang', 'solo', new Set(['dang']))).toBe(false);
    expect(canPlayerUseChar('tang', 'solo', new Set(['tang']))).toBe(false);
    for (const c of FREE_CHAR_IDS) { expect(canPlayerUseChar(c, 'solo')).toBe(true); expect(canPlayerUseChar(c, 'online')).toBe(true); }
  });
  it('机器人池 = 6 免费 + 典当阿当；挑选不重复、不占玩家角色', () => {
    expect(BOT_CHAR_IDS).toEqual([...FREE_CHAR_IDS, 'dang']);
    expect(BOT_CHAR_IDS).not.toContain('tang');
    let seq = 0; const rnd = () => ((seq = (seq * 9301 + 49297) % 233280) / 233280);
    for (let k = 0; k < 50; k++) {
      const got = pickBotChars(['jin'], 3, rnd);
      expect(new Set(got).size).toBe(3);
      expect(got).not.toContain('jin');
      for (const c of got) expect(BOT_CHAR_IDS).toContain(c);
    }
    expect(pickBotChars(['jin'], 3, () => 0.999).length).toBe(3);
    expect(pickBotChars(BOT_CHAR_IDS, 2)).toEqual(['panda', 'panda']);
  });
});

describe('v1.15 机器人整局回放一致（含典当阿当）', () => {
  for (const seed of [21, 77, 1234]) it(`seed ${seed}`, () => {
    const cfg = { seed, specials: true, itemsV8: true, v19: true, v113: true, v113x: true, seats: SEATS.map((x) => ({ ...x, isBot: true })) };
    let s = createGame(cfg);
    const rec = new ReplayRecorder(cfg);
    let skills = 0;
    while (s.phase !== 'ended') {
      const who = actorOf(s), a = botAction(s, who); const r = ok(s, who, a); rec.push(who, a); s = r.state;
      if (a.type === 'useSkill' && who === 0) skills++;
    }
    expect(skills).toBeGreaterThan(0);
    expect(replayGame(JSON.parse(JSON.stringify(rec.toRecord(s)))).state).toEqual(s);
  });
});
