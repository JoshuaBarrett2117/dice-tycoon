import { setEquipped } from './cosmetics';
/** 业务服（apps/account）客户端：登录 / 注册 / 票据。对战服把 /api/account/* 反代到业务服，所以与 prefs.server 同源。 */
export interface AccountView {
  id: string; username: string; coins: number;
  chars: Record<string, { exp: number; level: number }>;
  items: Record<string, number>;
  cosmetics?: { owned: string[]; equipped: Record<string, string> };
  rating?: number; games?: number; wins?: number; seasonWins?: number;
  /** 最近签到日（UTC，YYYY-MM-DD） */
  lastCheckin?: string;
}
export interface RankEntry { rank: number; username: string; rating: number; tier: string; wins: number; games: number; assets: number }
export interface SeasonInfo { id: number; start: number; end: number }
export type BoardBy = 'rating' | 'wins' | 'assets';
export const TIERS = [[0, '青铜'], [100, '白银'], [300, '黄金'], [600, '铂金'], [1000, '钻石'], [1500, '王者']] as const;
export const tierOf = (r: number) => TIERS.reduce((n, [m, t]) => (r >= m ? t : n), '青铜' as string);
export interface Cosmetic { id: string; kind: 'char' | 'skin' | 'dice'; name: string; price: number; char?: string; /** v1.14 真实商城数据：上架时间 / 已购账号数 / 新品 / 热销 */ listedAt?: number; sales?: number; new?: boolean; hot?: boolean }
export interface ShopInfo { items: { id: string; name: string; price: number }[]; categories?: { id: string; name: string; items: Cosmetic[] }[]; train: { cost: number; exp: number; expPerLevel: number; maxLevel: number } }

/** 当前登录账号已购的付费角色（来自 /me、购买等返回；未登录为空）。选角页据此解锁；对战服入座时仍会再校验。 */
export let ownedChars: Set<string> = new Set();
/** 最近一次取到的账号 / 商城信息（供首页状态摘要使用；未登录为 null） */
export let cachedAccount: AccountView | null = null;
export let cachedShop: ShopInfo | null = null;
export const diceName = (id: string | undefined): string => (!id || id === 'dice_plain' ? '普通骰子' : cachedShop?.categories?.flatMap((c) => c.items).find((i) => i.id === id)?.name || '已装备皮肤');
const syncOwned = (a: AccountView | null) => { cachedAccount = a; ownedChars = new Set((a?.cosmetics?.owned || []).filter((x) => x.startsWith('char_')).map((x) => x.slice(5))); return a; };

const KEY = 'dt.acct.v1';
export const apiBase = (server: string) => server.replace(/^ws/, 'http').replace(/\/$/, '') + '/api/account';

export function savedToken(): string { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } }
function saveToken(t: string) { try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch { /* ignore */ } }

async function call<T>(server: string, path: string, method = 'GET', body?: unknown, auth = true): Promise<T> {
  const tok = savedToken();
  const r = await fetch(apiBase(server) + path, {
    method,
    headers: { 'content-type': 'application/json', ...(auth && tok ? { authorization: `Bearer ${tok}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && auth) { saveToken(''); syncOwned(null); }
    throw new Error((j as { error?: string }).error || `请求失败（${r.status}）`);
  }
  return j as T;
}

export async function authenticate(server: string, mode: 'login' | 'register', username: string, password: string): Promise<AccountView> {
  const r = await call<{ token: string; account: AccountView }>(server, `/${mode}`, 'POST', { username, password }, false);
  saveToken(r.token);
  return syncOwned(r.account)!;
}
export const me = (s: string) => call<{ account: AccountView }>(s, '/me').then((r) => { setEquipped(r.account.cosmetics?.equipped); return syncOwned(r.account)!; });
export const shop = (s: string) => call<ShopInfo>(s, '/shop', 'GET', undefined, false).then((r) => (cachedShop = r));
export const buy = (s: string, item: string) => call<{ account: AccountView }>(s, '/shop/buy', 'POST', { item, qty: 1 }).then((r) => syncOwned(r.account)!);
export const equip = (s: string, item: string, on = true) => call<{ account: AccountView }>(s, on ? '/equip' : '/unequip', 'POST', { item }).then((r) => { setEquipped(r.account.cosmetics?.equipped); return r.account; });
export const train = (s: string, char: string) => call<{ account: AccountView }>(s, "/train", "POST", { char }).then((r) => syncOwned(r.account)!);
export const checkin = (s: string) => call<{ account: AccountView; bonus: number }>(s, "/checkin", "POST").then((r) => { syncOwned(r.account); return r; });
export async function logout(s: string) { try { await call(s, '/logout', 'POST'); } catch { /* ignore */ } saveToken(''); setEquipped(null); syncOwned(null); }

/** 联机入座前取票据；未登录返回 null（匿名入座，沿用本地档案 id） */
export async function fetchTicket(server: string): Promise<{ ticket: string; accountId: string } | null> {
  if (!savedToken()) return null;
  return call<{ ticket: string; accountId: string }>(server, '/ticket', 'POST');
}

export const leaderboard = (s: string, by: BoardBy) => call<{ season: SeasonInfo; list: RankEntry[] }>(s, `/leaderboard?by=${by}`, 'GET', undefined, false);
