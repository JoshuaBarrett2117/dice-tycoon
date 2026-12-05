/** 棋子：投影 + 玩家色环 + 角色立绘；支持逐格跳跃（挤压拉伸）、待机呼吸、当前行动指示 */
import { Container, Graphics, Sprite, Text, type Texture } from 'pixi.js';
import { ease, hexNum, sleep, tween } from '../core/tween';

const BODY_H = 80;

export class Token extends Container {
  private ring = new Graphics();
  private hopC = new Container();
  private body: Sprite;
  private arrow: Text;
  private steps: Container;
  private stepsText: Text;
  private face = 1;
  private active = false;
  private idleT0 = performance.now();

  constructor(tex: Texture, private color: string, private seat: number) {
    super();
    const sh = new Graphics().ellipse(0, 0, 22, 8).fill({ color: 0x141e32, alpha: 0.35 });
    this.ring.ellipse(0, 0, 20, 7).stroke({ width: 3, color: hexNum(color) }).ellipse(0, 0, 23, 9).stroke({ width: 2, color: 0xffffff });
    this.body = new Sprite(tex);
    this.body.anchor.set(0.5, 1);
    this.body.scale.set(BODY_H / tex.height);
    this.arrow = new Text({ text: '▼', style: { fontSize: 22, fill: 0xffd21f, stroke: { color: 0x6b3a10, width: 4 }, fontWeight: '900' }, resolution: 2 });
    this.arrow.anchor.set(0.5); this.arrow.y = -BODY_H - 18; this.arrow.visible = false;
    this.steps = new Container();
    const disc = new Graphics().circle(0, 0, 17).fill(0xffffff).stroke({ width: 3, color: hexNum(color) });
    this.stepsText = new Text({ text: '', style: { fontSize: 19, fontWeight: '900', fill: hexNum(color) }, resolution: 2 });
    this.stepsText.anchor.set(0.5);
    this.steps.addChild(disc, this.stepsText); this.steps.y = -BODY_H - 22; this.steps.visible = false;
    this.badgeC.y = -BODY_H - 6; this.badgeC.x = 0;
    this.hopC.addChild(this.body, this.iceG, this.badgeC, this.arrow, this.steps);
    this.addChild(sh, this.ring, this.hopC);
    requestAnimationFrame(this.tick);
  }

  private tick = () => {
    if (this.destroyed) return;
    const t = (performance.now() - this.idleT0) / 1000 + this.seat * 0.55;
    if (!this.steps.visible) {
      const k = Math.sin((t * Math.PI * 2) / 2.2) * 0.03;
      this.body.scale.set((BODY_H / this.body.texture.height) * (1 + k) * this.face, (BODY_H / this.body.texture.height) * (1 - k));
    }
    if (this.active) {
      this.arrow.y = -BODY_H - 18 - Math.abs(Math.sin(t * 7)) * 7;
      this.ring.alpha = 0.6 + 0.4 * Math.abs(Math.sin(t * 4.5));
    }
    requestAnimationFrame(this.tick);
  };

  private badgeC = new Container();
  private iceG = new Graphics();
  private badgeKey = '';
  /** v1.14 持续状态标识：冻结（冰罩 + 蓝色着色）、护盾 / 双倍收租 / 免税（头顶徽章），效果结束即清除 */
  setBadges(b: { frozen?: boolean; shield?: boolean; doubleToll?: boolean; taxFree?: boolean }) {
    const key = [b.frozen, b.shield, b.doubleToll, b.taxFree].map((x) => (x ? 1 : 0)).join('');
    if (key === this.badgeKey) return;
    this.badgeKey = key;
    this.badgeC.removeChildren().forEach((c) => c.destroy());
    const list: [string, number][] = [];
    if (b.shield) list.push(['🛡', 0x3b82f6]);
    if (b.doubleToll) list.push(['×2', 0xf59e0b]);
    if (b.taxFree) list.push(['免', 0x8b5cf6]);
    list.forEach(([t, c], i) => {
      const x = (i - (list.length - 1) / 2) * 25;
      const d = new Graphics().circle(x, 0, 11.5).fill(0xffffff).stroke({ width: 2.5, color: c });
      const tx = new Text({ text: t, style: { fontSize: t.length > 1 || t === '免' ? 12 : 13, fontWeight: '900', fill: c }, resolution: 2 });
      tx.anchor.set(0.5); tx.position.set(x, 0);
      this.badgeC.addChild(d, tx);
    });
    this.iceG.clear();
    if (b.frozen) {
      this.iceG.ellipse(0, -BODY_H * 0.45, 30, BODY_H * 0.55).fill({ color: 0x9fdcff, alpha: 0.38 }).stroke({ width: 3, color: 0xe6f6ff });
      this.iceG.poly([-12, -BODY_H * 0.95, -4, -BODY_H * 1.12, 4, -BODY_H * 0.95]).fill({ color: 0xcdeeff, alpha: 0.9 });
      this.iceG.poly([6, -BODY_H * 0.9, 13, -BODY_H * 1.04, 19, -BODY_H * 0.88]).fill({ color: 0xcdeeff, alpha: 0.9 });
    }
    this.iceG.visible = !!b.frozen;
    this.frozen = !!b.frozen;
    this.body.tint = b.frozen ? 0xa9d8ff : 0xffffff;
  }
  private frozen = false;
  /** 当前正显示的标识（供单测 / 验收读取） */
  get badges() { return this.badgeKey; }

  setActive(on: boolean) { this.active = on; this.arrow.visible = on; this.ring.alpha = 1; }
  setSad(on: boolean) { this.body.tint = on ? 0xb8b8c8 : this.frozen ? 0xa9d8ff : 0xffffff; }

  moveTo(x: number, y: number, dur = 0) {
    const fx = this.x, fy = this.y;
    this.zIndex = y * 10 + 5;
    if (!dur) { this.position.set(x, y); return Promise.resolve(); }
    return tween(dur, (k) => this.position.set(fx + (x - fx) * k, fy + (y - fy) * k));
  }

  /** 跳到下一格 */
  async hop(x: number, y: number, remain: number, D = 240) {
    if (Math.abs(x - this.x) > 1) this.face = x < this.x ? -1 : 1;
    this.steps.visible = true; this.stepsText.text = String(remain); this.arrow.visible = false;
    const fx = this.x, fy = this.y, base = BODY_H / this.body.texture.height;
    this.zIndex = Math.max(fy, y) * 10 + 5;
    await tween(D, (k) => {
      this.position.set(fx + (x - fx) * k, fy + (y - fy) * k);
      this.hopC.y = -Math.sin(k * Math.PI) * 30;
      const sq = k < 0.2 ? 1 - k * 0.5 : k > 0.85 ? 1 - (k - 0.85) * 1.2 : 1 + Math.sin(k * Math.PI) * 0.08;
      this.body.scale.set(base * (2 - sq) * this.face, base * sq);
    }, ease.linear);
    this.zIndex = y * 10 + 5;
    this.body.scale.set(base * 1.14 * this.face, base * 0.84);
    await tween(90, (k) => this.body.scale.set(base * (1.14 - 0.14 * k) * this.face, base * (0.84 + 0.16 * k)));
    await sleep(30);
  }

  endMove() { this.steps.visible = false; this.hopC.y = 0; this.arrow.visible = this.active; }

  /** 飞行/瞬移：缩小上升 → 落下弹跳 */
  async warp(x: number, y: number, fly: boolean) {
    await tween(fly ? 450 : 300, (k) => { this.hopC.y = -k * 120; this.alpha = fly ? 1 : 1 - k; });
    this.position.set(x, y); this.zIndex = y * 10 + 5;
    await tween(fly ? 450 : 300, (k) => { this.hopC.y = -(1 - k) * 120; this.alpha = fly ? 1 : k; }, ease.outBack);
    this.hopC.y = 0; this.alpha = 1;
  }

  async shake() {
    const x0 = this.hopC.x;
    await tween(420, (k) => { this.hopC.x = x0 + Math.sin(k * Math.PI * 6) * 5 * (1 - k); this.hopC.rotation = Math.sin(k * Math.PI * 6) * 0.1 * (1 - k); });
    this.hopC.x = x0; this.hopC.rotation = 0;
  }

  async cheer() {
    await tween(520, (k) => { this.hopC.y = -Math.abs(Math.sin(k * Math.PI * 2)) * 16 * (1 - k * 0.4); });
    this.hopC.y = 0;
  }
}
