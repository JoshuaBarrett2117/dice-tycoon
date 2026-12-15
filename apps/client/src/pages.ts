/** v1.14 独立功能页：商城页 / 角色页 / 骰子页（首页功能入口各自直达，页间可互跳，随时返回首页）。 */
import { CHARACTERS, CHAR_IDS, PAID_CHAR_IDS, charStatsAt, levelChanges, type CharId, type StatChange } from '@dt/shared';
import * as A from './account';
import { AU } from './audio/audio';
import { esc, charPng } from './ui/kit';
import * as K from './ui/kit';
import { glyph } from './ui/icons';
import { skinOf } from './cosmetics';

export interface PagesCtx {
  prefs: { charId: CharId; server: string };
  overlay(cls: string, key?: string): HTMLElement;
  home(msg?: string): void;
  account(note?: string, ok?: boolean): Promise<void>;
  /** 选定出战角色后保存档案 */
  saveChar(c: CharId): void;
  charUnlocked(c: CharId): boolean;
}
let X: PagesCtx;
export const initPages = (ctx: PagesCtx) => { X = ctx; };

const noteHtml = (note: string, ok = false) => `<div class="note ${note ? (ok ? 'ok' : 'warn') : ''}" role="status">${esc(note)}</div>`;
const loading = (title: string) => `<div class="page narrow">${K.pageHead(title)}<div class="pbody center"><div class="spin"></div><div class="hint">加载中…</div></div></div>`;
const click = () => { AU.unlock(); AU.play('click'); };

async function load(o: HTMLElement, title: string, note: string): Promise<{ acc: A.AccountView | null; info: A.ShopInfo | null; note: string } | null> {
  if (o.dataset.fresh) { o.innerHTML = loading(title); o.querySelector<HTMLButtonElement>('#back')!.onclick = () => X.home(); }
  let acc: A.AccountView | null = null, info: A.ShopInfo | null = null;
  if (A.savedToken()) { try { acc = await A.me(X.prefs.server); } catch (e) { note = note || (e as Error).message; } }
  try { info = await A.shop(X.prefs.server); } catch { /* 商城暂不可用 */ }
  if (!o.isConnected) return null;
  return { acc, info, note };
}

const navBar = (cur: 'shop' | 'chars' | 'dice') => `<div class="pnav" role="navigation" aria-label="功能页">${([['shop', '商城', 'shop'], ['chars', '角色', 'jin'], ['dice', '骰子', 'dice']] as const).map(([k, t, ic]) =>
  `<button class="pill ${k === cur ? 'cur' : ''}" data-go="${k}">${glyph(ic, 16)}${t}</button>`).join('')}<button class="pill" data-go="home">${glyph('book', 16)}首页</button></div>`;
function bindNav(o: HTMLElement) {
  o.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((b) => (b.onclick = () => {
    click();
    const g = b.dataset.go!;
    if (g === 'shop') void showShop(); else if (g === 'chars') void showChars(); else if (g === 'dice') void showDice(); else X.home();
  }));
  o.querySelector<HTMLButtonElement>('#back')!.onclick = () => X.home();
}
const guestBanner = (acc: A.AccountView | null) => (acc ? '' : `<div class="gbanner"><span>${glyph('lock', 15)}游客模式：可浏览，不可购买；付费角色需登录并购买后才能联机使用</span><button class="btn gold xs" id="gologin">登录 / 注册</button></div>`);
const bindGuest = (o: HTMLElement) => { const b = o.querySelector<HTMLButtonElement>('#gologin'); if (b) b.onclick = () => { click(); void X.account(); }; };
const act = (o: HTMLElement, again: (note: string, ok: boolean) => void, fn: () => Promise<string>) => async () => { try { again(await fn(), true); } catch (e) { again((e as Error).message, false); } };
const setNote = (o: HTMLElement, text: string) => { const n = o.querySelector('.note'); if (n) { n.className = 'note warn'; n.textContent = text; } };

// ───────────────────────── 商城页 ─────────────────────────
let shopSec = '';
const SECTIONS: { id: string; name: string }[] = [{ id: 'new', name: '新品' }, { id: 'hot', name: '热销' }, { id: 'char', name: '角色' }, { id: 'skin', name: '外观' }, { id: 'dice', name: '骰子' }];

export async function showShop(note = '', ok = false) {
  const o = X.overlay('lobby', 'shop');
  const d = await load(o, '商城', note);
  if (!d) return;
  const { acc, info } = d;
  note = d.note;
  const cats = info?.categories || [];
  const all = cats.flatMap((c) => c.items);
  const own = new Set(acc?.cosmetics?.owned || []);
  const equipped = acc?.cosmetics?.equipped || {};
  const eqv = Object.values(equipped);
  const hasNew = all.some((i) => i.new), hasHot = all.some((i) => i.hot);
  if (!SECTIONS.find((s) => s.id === shopSec)) shopSec = hasNew ? 'new' : 'char';
  const items = shopSec === 'new' ? all.filter((i) => i.new).sort((a, b) => (b.listedAt || 0) - (a.listedAt || 0))
    : shopSec === 'hot' ? all.filter((i) => i.hot).sort((a, b) => (b.sales || 0) - (a.sales || 0))
      : cats.find((c) => c.id === shopSec)?.items || [];
  const card = (i: A.Cosmetic) => {
    const has = own.has(i.id), on = eqv.includes(i.id);
    const sub = i.kind === 'char' ? '付费角色 · 联机可用' : i.kind === 'skin' ? `${CHARACTERS[i.char as CharId]?.name ?? ''} 专属外观` : '掷骰动画皮肤';
    const poor = !!acc && acc.coins < i.price;
    let btn: string;
    if (!acc) btn = `<button class="btn ghost sm" data-login="1">${glyph('lock', 13)}登录购买</button>`;
    else if (i.kind === 'char') btn = has ? `<button class="btn ghost sm" disabled>${glyph('check', 14)}已拥有</button>` : `<button class="btn gold sm" data-buy="${i.id}" ${poor ? 'data-poor="1"' : ''}>购买</button>`;
    else if (!has) btn = `<button class="btn gold sm" data-buy="${i.id}" ${poor ? 'data-poor="1"' : ''}>购买</button>`;
    else if (on) btn = `<button class="btn green sm" data-eq="${i.id}" data-on="0">${glyph('check', 14)}已装备</button>`;
    else btn = `<button class="btn blue sm" data-eq="${i.id}" data-on="1">装备</button>`;
    return `<div class="pcard ${i.kind}${i.char ? ` c-${i.char}` : ''} ${on ? 'equipped' : has ? 'owned' : ''}">
      <div class="pimg">${K.img(K.productImg(i.id), '', i.name)}${i.new ? '<span class="ptag nw">新品</span>' : i.hot ? '<span class="ptag ht">热销</span>' : on ? '<span class="ptag eq">装备中</span>' : has ? '<span class="ptag own">已拥有</span>' : ''}</div>
      <div class="pname">${esc(i.name)}</div><div class="psub">${esc(sub)}${i.sales ? ` · 已售 ${i.sales}` : ''}</div>
      <div class="pfoot">${has ? '<span class="free">已购</span>' : K.coin(i.price, poor ? 'poor' : '')}${btn}</div>
    </div>`;
  };
  const emptyMsg = shopSec === 'new' ? ['近 14 天暂无新品', '新品上架后会出现在这里'] : shopSec === 'hot' ? ['暂无热销数据', '有玩家购买后，销量前三的商品会上榜'] : ['这个分类暂无在售商品', '新品上架后会出现在这里'];
  const grid = !info ? `<div class="empty">${K.img(charPng('panda'), '', '')}<b>商城暂时无法连接</b><span>请稍后重试，或检查服务器地址</span></div>`
    : items.length ? `<div class="pgrid">${items.map(card).join('')}${shopSec === 'dice' ? `<div class="pcard dice"><div class="pimg">${K.img(K.productImg('dice_plain'), '', '普通骰子')}</div><div class="pname">普通骰子</div><div class="psub">默认骰子 · 常驻</div><div class="pfoot"><span class="free">免费</span><button class="btn ghost sm" data-go="dice">去骰子页</button></div></div>` : ''}</div>`
      : `<div class="empty">${K.img(charPng('li'), '', '')}<b>${emptyMsg[0]}</b><span>${emptyMsg[1]}</span></div>`;
  o.innerHTML = `<div class="page acct shop">
    ${K.pageHead('商城', `<div class="bal">${acc ? K.coin(acc.coins, 'lg') : '<span class="spill">游客</span>'}</div>`)}
    ${guestBanner(acc)}
    <div class="tabsrow">
      ${K.segHtml('ssec', '', SECTIONS.map((s) => ({ value: s.id, label: s.name, ...(s.id === 'new' && hasNew ? { sub: '●' } : {}) })), shopSec, 'tabs')}
      ${navBar('shop')}
    </div>
    <div class="pbody scroll">${grid}</div>
    ${noteHtml(note, ok)}
  </div>`;
  bindNav(o); bindGuest(o);
  K.bindSeg(o, 'ssec', (v) => { shopSec = v; void showShop(); });
  const again = (n: string, k: boolean) => void showShop(n, k);
  o.querySelectorAll<HTMLButtonElement>('[data-login]').forEach((b) => (b.onclick = () => { click(); setNote(o, '游客不可购买：请先登录或注册账号（新账号赠送 200 金币）'); }));
  o.querySelectorAll<HTMLButtonElement>('[data-buy]').forEach((b) => (b.onclick = () => {
    const it = all.find((x) => x.id === b.dataset.buy);
    if (b.dataset.poor) { setNote(o, `金币不足：「${it?.name}」需要 ${it?.price} 金币`); return; }
    void act(o, again, async () => { await A.buy(X.prefs.server, b.dataset.buy!); return `已购买「${it?.name}」`; })();
  }));
  o.querySelectorAll<HTMLButtonElement>('[data-eq]').forEach((b) => (b.onclick = act(o, again, async () => {
    const on = b.dataset.on === '1'; const it = all.find((x) => x.id === b.dataset.eq);
    await A.equip(X.prefs.server, b.dataset.eq!, on); return `${on ? '已装备' : '已卸下'}「${it?.name}」`;
  })));
}

// ───────────────────────── 角色页 ─────────────────────────
let charSel: CharId | null = null;
let lastTrain: { char: CharId; from: number; to: number; gain: number; changes: StatChange[] } | null = null;

export async function showChars(note = '', ok = false) {
  const o = X.overlay('lobby', 'chars');
  const d = await load(o, '角色', note);
  if (!d) return;
  const { acc, info } = d;
  note = d.note;
  const tr = info?.train ?? { cost: 50, exp: 40, expPerLevel: 100, maxLevel: 20 };
  const own = new Set(acc?.cosmetics?.owned || []);
  const equipped = acc?.cosmetics?.equipped || {};
  const sel: CharId = charSel && CHAR_IDS.includes(charSel) ? charSel : X.prefs.charId;
  charSel = sel;
  const lvOf = (c: CharId) => acc?.chars[c]?.level ?? 1;
  const unlocked = (c: CharId) => X.charUnlocked(c);
  const portrait = (c: CharId) => { const skin = skinOf(c); return skin ? K.productImg(skin) : charPng(c); };
  const list = CHAR_IDS.map((c) => {
    const D = CHARACTERS[c], lock = !unlocked(c);
    return `<button class="cl ${c === sel ? 'sel' : ''} ${lock ? 'locked' : ''}" data-c="${c}" style="--c:${D.color}" aria-pressed="${c === sel}">
      <span class="cimg">${K.img(portrait(c), '', D.name)}</span><b>${esc(D.name)}</b>
      <small>${lock ? `${glyph('lock', 11)}商城解锁` : acc ? `Lv.${lvOf(c)}` : '可选用'}</small>
      ${c === X.prefs.charId ? '<i class="duty">出战</i>' : ''}</button>`;
  }).join('');

  const D = CHARACTERS[sel], lv = lvOf(sel), lock = !unlocked(sel), max = lv >= tr.maxLevel;
  const p = acc?.chars[sel] || { exp: 0, level: 1 };
  const curExp = max ? tr.expPerLevel : p.exp % tr.expPerLevel;
  const pct = Math.round((curExp / tr.expPerLevel) * 100);
  const now = charStatsAt(sel, lv), nxt = charStatsAt(sel, Math.min(lv + 1, tr.maxLevel));
  const rows = now.map((r, i) => {
    const grow = nxt[i].raw - r.raw;
    return `<tr><td>${esc(r.label)}</td><td><b>${esc(r.value)}</b></td><td class="up">${grow > 0 && !max ? `升级后 ${esc(nxt[i].value)}` : r.raw > 0 && max ? '满级' : '—'}</td></tr>`;
  }).join('');
  const skins = info?.categories?.find((c) => c.id === 'skin')?.items.filter((i) => i.kind === 'skin' && i.char === sel) ?? [];
  const skinButtons = skins.map((skin) => {
    const id = esc(skin.id), name = esc(skin.name);
    const on = equipped['skin:' + sel] === skin.id;
    if (!acc) return `<button class="btn ghost" data-login="1">${glyph('lock', 14)}${name} · 登录</button>`;
    if (!own.has(skin.id)) return `<button class="btn ghost" data-go="shop">${name} · ${skin.price} 金币</button>`;
    return `<button class="btn ${on ? 'green' : 'blue'}" data-skin="${id}" data-on="${on ? 0 : 1}" aria-pressed="${on}">${on ? '已装备' : '装备'} · ${name}</button>`;
  }).join('');
  const dutyBtn = lock ? `<button class="btn ghost" data-go="shop">${glyph('lock', 14)}去商城解锁</button>`
    : sel === X.prefs.charId ? `<button class="btn green" disabled>${glyph('check', 14)}出战中</button>` : '<button class="btn gold" data-duty="1">设为出战角色</button>';
  const trainBtn = !acc ? `<button class="btn ghost" data-login="1">${glyph('lock', 14)}登录后可训练</button>`
    : lock ? '' : max ? '<button class="btn ghost" disabled>已满级</button>' : `<button class="btn blue" data-tr="${sel}" ${acc.coins < tr.cost ? 'data-poor="1"' : ''}>训练 ${K.coin(tr.cost, 'mini')}</button>`;
  const up = lastTrain && lastTrain.char === sel ? (lastTrain.to > lastTrain.from
    ? `<div class="upbox"><b>升级！Lv.${lastTrain.from} → Lv.${lastTrain.to}</b><div class="chg">${lastTrain.changes.map((c) => `<span>${esc(c.label)}：${esc(c.before)} → <b>${esc(c.after)}</b> <em>${esc(c.delta)}</em></span>`).join('') || '<span>本次升级没有属性变化</span>'}</div></div>`
    : `<div class="upbox soft">训练完成：+${lastTrain.gain} 经验，再训练 ${Math.ceil((tr.expPerLevel - curExp) / tr.exp)} 次升到 Lv.${lv + 1}</div>`) : '';

  o.innerHTML = `<div class="page acct chars-pg">
    ${K.pageHead('角色', `<div class="bal">${acc ? K.coin(acc.coins, 'lg') : '<span class="spill">游客</span>'}</div>`)}
    ${guestBanner(acc)}
    <div class="tabsrow">${navBar('chars')}<div class="hint xs">升级成长：控骰 / 月薪每级 +0.5%，折扣与加成类每级 +0.2%（展示口径）　训练：${K.coin(tr.cost, 'mini')} → ${tr.exp} 经验 · 每 ${tr.expPerLevel} 经验升 1 级（上限 Lv.${tr.maxLevel}）</div></div>
    <div class="pbody scroll"><div class="cpg">
      <div class="clist" role="list">${list}</div>
      <section class="cdet card ${lock ? 'locked' : ''}" style="--c:${D.color}">
        <div class="chead"><div class="cart">${K.img(portrait(sel), '', D.name)}</div>
          <div class="cinfo"><h3>${esc(D.name)}${lock ? `<span class="lockb">${glyph('lock', 12)}商城解锁</span>` : PAID_CHAR_IDS.includes(sel) ? '<span class="newb">已拥有</span>' : ''}</h3>
            <div class="hint">${esc(D.skill)}</div>
            <div class="hint xs">主动技能「${esc(D.active.name)}」：${esc(D.active.desc)}</div>
            ${acc && !lock ? `<div class="lvrow"><span class="lvb">Lv.${lv}</span><div class="xp"><i style="width:${pct}%"></i></div><small>${max ? '已满级' : `经验 ${curExp}/${tr.expPerLevel}`}</small></div>` : ''}
          </div></div>
        <table class="stt"><thead><tr><th>能力值</th><th>当前${acc && !lock ? ` Lv.${lv}` : ''}</th><th>下一级</th></tr></thead><tbody>${rows}</tbody></table>
        ${up}
        <div class="cacts">${dutyBtn}${trainBtn}</div>
        ${skinButtons ? `<div class="cacts" role="group" aria-label="角色外观">${skinButtons}</div>` : ''}
      </section>
    </div></div>
    ${noteHtml(note, ok)}
  </div>`;
  bindNav(o); bindGuest(o);
  o.querySelectorAll<HTMLButtonElement>('.cl').forEach((b) => (b.onclick = () => { click(); charSel = b.dataset.c as CharId; void showChars(); }));
  o.querySelectorAll<HTMLButtonElement>('[data-login]').forEach((b) => (b.onclick = () => { click(); void X.account(); }));
  o.querySelector<HTMLButtonElement>('[data-duty]')?.addEventListener('click', () => { click(); X.saveChar(sel); void showChars(`「${D.name}」已设为出战角色`, true); });
  const again = (n: string, k: boolean) => void showChars(n, k);
  o.querySelectorAll<HTMLButtonElement>('[data-skin]').forEach((b) => {
    b.onclick = act(o, again, async () => {
      const id = b.dataset.skin!, on = b.dataset.on === '1';
      await A.equip(X.prefs.server, id, on);
      return `${on ? '已装备' : '已卸下'}「${skins.find((i) => i.id === id)?.name ?? D.name}」`;
    });
  });
  o.querySelector<HTMLButtonElement>('[data-tr]')?.addEventListener('click', function (this: HTMLButtonElement) {
    if (this.dataset.poor) { setNote(o, `金币不足：训练需要 ${tr.cost} 金币`); return; }
    void act(o, again, async () => {
      const before = A.cachedAccount?.chars[sel]?.level ?? lv;
      const a = await A.train(X.prefs.server, sel);
      const after = a.chars[sel]?.level ?? before;
      lastTrain = { char: sel, from: before, to: after, gain: tr.exp, changes: levelChanges(sel, before, after) };
      return after > before ? `${D.name} 升到 Lv.${after}！` : `${D.name} 训练完成，+${tr.exp} 经验`;
    })();
  });
}

// ───────────────────────── 骰子页 ─────────────────────────
export async function showDice(note = '', ok = false) {
  const o = X.overlay('lobby', 'dice');
  const d = await load(o, '骰子', note);
  if (!d) return;
  const { acc, info } = d;
  note = d.note;
  const own = new Set(acc?.cosmetics?.owned || []);
  const eqId = acc?.cosmetics?.equipped?.dice || '';
  const dice = (info?.categories?.find((c) => c.id === 'dice')?.items || []);
  const card = (id: string, name: string, sub: string, price: number, free: boolean) => {
    const has = free || own.has(id);
    const on = free ? !eqId : eqId === id;
    let btn: string;
    if (free) btn = on ? `<button class="btn green sm" disabled>${glyph('check', 14)}使用中</button>` : acc ? '<button class="btn blue sm" data-eq="dice_plain" data-on="1">装备</button>' : '<button class="btn green sm" disabled>使用中</button>';
    else if (!acc) btn = `<button class="btn ghost sm" data-login="1">${glyph('lock', 13)}登录后使用</button>`;
    else if (!has) btn = '<button class="btn gold sm" data-go="shop">去商城购买</button>';
    else if (on) btn = `<button class="btn green sm" data-eq="${id}" data-on="0">${glyph('check', 14)}已装备</button>`;
    else btn = `<button class="btn blue sm" data-eq="${id}" data-on="1">装备</button>`;
    return `<div class="pcard dice ${on ? 'equipped' : has ? 'owned' : 'lockedp'}">
      <div class="pimg">${K.img(K.productImg(id), '', name)}${on ? '<span class="ptag eq">使用中</span>' : has ? '<span class="ptag own">已拥有</span>' : `<span class="ptag lk">${glyph('lock', 11)}未拥有</span>`}</div>
      <div class="pname">${esc(name)}</div><div class="psub">${esc(sub)}</div>
      <div class="pfoot">${free ? '<span class="free">免费 · 常驻</span>' : has ? '<span class="free">已购</span>' : K.coin(price)}${btn}</div></div>`;
  };
  o.innerHTML = `<div class="page acct dice-pg">
    ${K.pageHead('骰子', `<div class="bal">${acc ? K.coin(acc.coins, 'lg') : '<span class="spill">游客</span>'}</div>`)}
    ${guestBanner(acc)}
    <div class="tabsrow">${navBar('dice')}<div class="hint xs">装备后对局内立即生效：只有你自己的骰子使用该皮肤，机器人用普通骰子，联机时每位玩家各用自己的皮肤</div></div>
    <div class="pbody scroll"><div class="pgrid">${card('dice_plain', '普通骰子', '默认骰子 · 常驻', 0, true)}${dice.map((i) => card(i.id, i.name, '掷骰动画皮肤', i.price, false)).join('')}</div>
      ${info ? '' : `<div class="empty">${K.img(charPng('panda'), '', '')}<b>骰子皮肤暂时无法加载</b><span>请稍后重试</span></div>`}</div>
    ${noteHtml(note, ok)}
  </div>`;
  bindNav(o); bindGuest(o);
  o.querySelectorAll<HTMLButtonElement>('[data-login]').forEach((b) => (b.onclick = () => { click(); void X.account(); }));
  const again = (n: string, k: boolean) => void showDice(n, k);
  o.querySelectorAll<HTMLButtonElement>('[data-eq]').forEach((b) => (b.onclick = act(o, again, async () => {
    const on = b.dataset.on === '1'; const id = b.dataset.eq!;
    await A.equip(X.prefs.server, id, on);
    return `${on ? '已装备' : '已卸下'}「${id === 'dice_plain' ? '普通骰子' : dice.find((i) => i.id === id)?.name ?? id}」，下一局对局立即生效`;
  })));
}
