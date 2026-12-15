/** 角色：基础控骰 + 被动技能修正（提案数值） */
export type CharId = 'jin' | 'li' | 'wang' | 'xing' | 'panda' | 'rock' | 'tang' | 'dang';

export interface CharacterDef {
  id: CharId;
  name: string;
  color: string;
  /** 基础控骰命中率 */
  control: number;
  /** 建设费折扣（0.08 = 8% off） */
  buildDiscount: number;
  /** 收购价折扣 */
  takeoverDiscount: number;
  /** 收取过路费加成 */
  tollBonus: number;
  /** 自己被收取过路费时的减免（0.1 = 少付 10%） */
  tollCut: number;
  /** 月薪加成（0.5 = +50%）；v1.7 新增，免费角色均为 0 */
  salaryBonus: number;
  /** v1.15 抵押得款加成（0.1 = 抵押多得 10%，但不超过该格赎回价）；缺省 = 0 */
  mortgageBonus?: number;
  skill: string;
  /** 主动技能（冷却见 RULES.skillCooldown） */
  active: { name: string; desc: string };
}

export const CHARACTERS: Record<CharId, CharacterDef> = {
  jin: { id: 'jin', name: '金多多', color: '#e8352a', control: 0.45, buildDiscount: 0.08, takeoverDiscount: 0, tollBonus: 0, tollCut: 0, salaryBonus: 0, skill: '财大气粗：建设费 -8%', active: { name: '点石成金', desc: '立即获得总资产 5% 的现金（上限 30 万）' } },
  li: { id: 'li', name: '小狸', color: '#2a7fe8', control: 0.4, buildDiscount: 0, takeoverDiscount: 0.1, tollBonus: 0, tollCut: 0, salaryBonus: 0, skill: '精明砍价：收购价 -10%', active: { name: '闪电收购', desc: '下一次收购价五折' } },
  wang: { id: 'wang', name: '铁算盘老王', color: '#16a34a', control: 0.35, buildDiscount: 0, takeoverDiscount: 0, tollBonus: 0.1, tollCut: 0, salaryBonus: 0, skill: '精打细算：收取过路费 +10%', active: { name: '金算盘', desc: '至你下回合开始前，过路费 ×1.5（可与双倍收租相乘）' } },
  xing: { id: 'xing', name: '赛博阿星', color: '#9333ea', control: 0.65, buildDiscount: 0, takeoverDiscount: 0, tollBonus: 0, tollCut: 0, salaryBonus: 0, skill: '数据预判：控骰命中率高', active: { name: '完美预判', desc: '本次掷骰必定命中所选蓄力区间' } },
  panda: { id: 'panda', name: '熊猫工头', color: '#f59e0b', control: 0.4, buildDiscount: 0.15, takeoverDiscount: 0, tollBonus: 0, tollCut: 0, salaryBonus: 0, skill: '包工头：建设费 -15%', active: { name: '突击施工', desc: '自己一处城市免费升 1 级；无可升城市时获得 10 万现金' } },
  rock: { id: 'rock', name: '岩盾阿岩', color: '#64748b', control: 0.4, buildDiscount: 0, takeoverDiscount: 0, tollBonus: 0, tollCut: 0.1, salaryBonus: 0, skill: '铜墙铁壁：被收过路费 -10%', active: { name: '固若金汤', desc: '获得护盾（下次过路费全免），并向现金最多的对手收取 5 万保护费' } },
  // v1.7 付费角色（提案值）：控骰 0.4，月薪 +50%（30→45 万），主动「锦鲤附体」复用 doubleSalary 标志
  tang: { id: 'tang', name: '锦鲤阿棠', color: '#ec4899', control: 0.4, buildDiscount: 0, takeoverDiscount: 0, tollBonus: 0, tollCut: 0, salaryBonus: 0.5, skill: '锦鲤体质：月薪 +50%', active: { name: '锦鲤附体', desc: '下次经过起点月薪翻倍（可与被动相乘，只生效一次）' } },
  // v1.15 付费角色（提案值）：控骰 0.4；被动抵押得款 +10%（封顶赎回价，零息周转不可套利）；主动「赎当」见 RULES.dangSkill*
  dang: { id: 'dang', name: '典当阿当', color: '#0891b2', control: 0.4, buildDiscount: 0, takeoverDiscount: 0, tollBonus: 0, tollCut: 0, salaryBonus: 0, mortgageBonus: 0.1, skill: '老字号当铺：抵押得款 +10%（不超过赎回价）', active: { name: '赎当', desc: '半价赎回自己赎回价最高的一处抵押地产（减免上限 30 万）；无可赎回时获得 10 万周转金' } },
};

export const CHAR_IDS = Object.keys(CHARACTERS) as CharId[];

/** 付费角色（需在商城购买后方可选用；单机/未登录不可选） */
export const PAID_CHAR_IDS: CharId[] = ['tang', 'dang'];
/** 免费角色（单机、未登录玩家可用） */
export const FREE_CHAR_IDS = CHAR_IDS.filter((c) => !PAID_CHAR_IDS.includes(c));

/**
 * v1.15 玩家选用权限（只管真人玩家，与机器人策略无关）：免费角色恒可用；付费角色单机一律不可用，
 * 联机需登录且已购（owned = 账号已购角色 id 集合，游客为空）。客户端按它锁定，对战服另经业务服校验已购。
 */
export function canPlayerUseChar(c: CharId, mode: 'solo' | 'online', owned: ReadonlySet<string> = new Set()): boolean {
  if (!PAID_CHAR_IDS.includes(c)) return true;
  return mode === 'online' && owned.has(c);
}

/**
 * v1.15 机器人角色池（联机补位 + 单机对手共用）：6 名免费角色 + 典当阿当。机器人不购买、不经已购校验，
 * 选用付费角色不改变玩家的付费权限；锦鲤阿棠维持 v1.7 口径不进机器人池。
 */
export const BOT_CHAR_IDS: CharId[] = [...FREE_CHAR_IDS, 'dang'];
/** 从机器人池随机挑 n 个未被占用的角色（不足时以熊猫工头兜底）；开局配置写入回放，rand 不影响重放 */
export function pickBotChars(taken: readonly CharId[], n: number, rand: () => number = Math.random): CharId[] {
  const pool = BOT_CHAR_IDS.filter((c) => !taken.includes(c));
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const out = pool.slice(0, n);
  while (out.length < n) out.push('panda');
  return out;
}

/** v1.13：角色能力值展示数据（与 CharacterDef 一一对应，供角色详情面板使用） */
export interface CharStatRow { key: string; label: string; value: string }
const pct = (n: number) => `${Math.round(n * 100)}%`;
export function charStats(id: CharId): CharStatRow[] {
  const c = CHARACTERS[id];
  return [
    { key: 'control', label: '控骰命中率', value: pct(c.control) },
    { key: 'buildDiscount', label: '建设费折扣', value: c.buildDiscount ? `-${pct(c.buildDiscount)}` : '无' },
    { key: 'takeoverDiscount', label: '收购价折扣', value: c.takeoverDiscount ? `-${pct(c.takeoverDiscount)}` : '无' },
    { key: 'tollBonus', label: '过路费加成', value: c.tollBonus ? `+${pct(c.tollBonus)}` : '无' },
    { key: 'tollCut', label: '被收过路费减免', value: c.tollCut ? `-${pct(c.tollCut)}` : '无' },
    { key: 'salaryBonus', label: '月薪加成', value: c.salaryBonus ? `+${pct(c.salaryBonus)}` : '无' },
    { key: 'mortgageBonus', label: '抵押得款加成', value: c.mortgageBonus ? `+${pct(c.mortgageBonus)}` : '无' },
  ];
}

// ───────────────────────── v1.14 养成成长值（展示口径） ─────────────────────────
/** 每升 1 级，角色主属性（基础值 > 0 的项）的成长量；基础为 0 的项不成长。控骰 / 月薪每级 +0.5%，折扣 / 加成类每级 +0.2%。 */
export const LEVEL_GROWTH: Record<string, number> = { control: 0.005, buildDiscount: 0.002, takeoverDiscount: 0.002, tollBonus: 0.002, tollCut: 0.002, salaryBonus: 0.005, mortgageBonus: 0.002 };
export interface CharStatRowAt extends CharStatRow { raw: number }
const pctF = (n: number) => `${Math.round(n * 1000) / 10}%`;
const RAW: Record<string, (c: CharacterDef) => number> = {
  control: (c) => c.control, buildDiscount: (c) => c.buildDiscount, takeoverDiscount: (c) => c.takeoverDiscount,
  tollBonus: (c) => c.tollBonus, tollCut: (c) => c.tollCut, salaryBonus: (c) => c.salaryBonus,
  mortgageBonus: (c) => c.mortgageBonus ?? 0,
};
/** 某等级下的能力值（含成长）；Lv.1 与 charStats 一致 */
export function charStatsAt(id: CharId, level: number): CharStatRowAt[] {
  const c = CHARACTERS[id];
  const lv = Math.max(1, Math.floor(level || 1));
  return charStats(id).map((r) => {
    const base = RAW[r.key](c);
    const raw = base > 0 ? base + LEVEL_GROWTH[r.key] * (lv - 1) : 0;
    const sign = r.key === 'buildDiscount' || r.key === 'takeoverDiscount' || r.key === 'tollCut' ? '-' : r.key === 'tollBonus' || r.key === 'salaryBonus' || r.key === 'mortgageBonus' ? '+' : '';
    return { key: r.key, label: r.label, raw, value: base > 0 ? `${sign}${pctF(raw)}` : r.value };
  });
}
export interface StatChange { key: string; label: string; before: string; after: string; delta: string }
/** 升级前后对照：只列出变化的项，delta 为百分点增量（如 +0.5%） */
export function levelChanges(id: CharId, from: number, to: number): StatChange[] {
  const a = charStatsAt(id, from), b = charStatsAt(id, to);
  return b.flatMap((r, i) => (r.raw !== a[i].raw ? [{ key: r.key, label: r.label, before: a[i].value, after: r.value, delta: `+${pctF(r.raw - a[i].raw)}` }] : []));
}
