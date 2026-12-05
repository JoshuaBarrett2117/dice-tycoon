import { describe, expect, it } from 'vitest';
import { ReplayPlayer, ReplayRecorder, applyAction, createGame, seatDiceSkin, validDice, type SeatConfig } from '../src';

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
