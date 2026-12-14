import { Room, type Client } from '@colyseus/core';
import {
  BOARD_DEFAULT, BOARD_IDS, CHARACTERS, CHAR_IDS, pickBotChars, SPECTATE, TURN_TIMEOUT_MS,
  ActionGuard, BOT_DEFAULT_DIFFICULTY, MatchQueue, buildMatchSummary, checkReplayConsistency, classifyReject, ReplayRecorder, validDice, actorOf, animBudget, applyAction, botAction, createGame, openingEvents,
  type Action, type BoardId, type CharId, type GameEvent, type GameState, type JoinOptions, type LobbySeat, type RoomBrief,
} from '@dt/shared';
import { checkTicket } from '../ticket';
import { checkCharAllowed } from '../owns';
import { registry } from '../registry';
import { track } from '../telemetry';
import { buildResults, postSettle } from '../settle';

const BOT_NAMES = ['阿柚', '老周', '阿星', '小麦', '大熊'];
const RECONNECT_SECONDS = 30;
/** 仅冒烟测试用：SMOKE_SPEED=20 把机器人的等待缩短 20 倍，让整局能在几十秒内打完（默认 1） */
const SPEED = Number(process.env.SMOKE_SPEED) > 0 ? Number(process.env.SMOKE_SPEED) : 1;

/**
 * 一局对战房间。
 * - 等待阶段：最多 4 人入座，房主发 start 后空位由机器人补齐。
 * - 快速匹配房（quick）：凑满 4 人立即开局；队首等候超时则机器人补位开局；玩家离开即取消匹配。
 * - 观战者（spectate）：对局开始后可加入，不占座位、不参与 actorOf，只收 sync / replay，任何操作都被拒绝。
 * - 对局阶段：只接受当前座位玩家的 action；超时或掉线由机器人托管。
 * - 所有结算都在服务端用 @dt/shared 规则引擎完成，客户端只做表现。
 */
export class MatchRoom extends Room {
  /** 4 个座位 + 观战席（观战者数量另在 onJoin 里限制） */
  maxClients = 4 + SPECTATE.maxSpectators;

  private seats: LobbySeat[] = [];
  private host: string | null = null;
  /** v1.1 棋盘：房主在开局前选定，缺省经典 */
  private board: BoardId = BOARD_DEFAULT;
  private game: GameState | null = null;
  private recorder: ReplayRecorder | null = null;
  /** sessionId → 透传的 accountId（只携带，不校验） */
  private accounts = new Map<string, string>();
  /** sessionId → 票据校验通过的 accountId（只有这些玩家参与结算/段位；匿名与仅声明的 accountId 不算） */
  private verified = new Map<string, string>();
  private guard = new ActionGuard(SPEED);
  private deadline: number | null = null;
  private timer: { clear(): void } | null = null;
  /** 观战者的 sessionId（不在 seats 里） */
  private spectators = new Set<string>();
  /** 快速匹配房：排队逻辑在 shared 的 MatchQueue 里 */
  private queue: MatchQueue | null = null;
  private queueTimer: { clear(): void } | null = null;

  onCreate(options: Partial<JoinOptions> = {}) {
    if (options.board && BOARD_IDS.includes(options.board)) this.board = options.board;
    if (options.quick) {
      const t = Number(process.env.MATCH_TIMEOUT_MS);
      this.queue = new MatchQueue(t > 0 ? { timeoutMs: t } : {});
      this.queueTimer = this.clock.setInterval(() => this.tickQueue(), 1000);
    }
    registry.add(this.roomId, () => this.brief());
    this.onMessage('start', (client) => {
      if (this.queue) { client.send('error', { message: '快速匹配房会自动开局' }); return; }
      this.handleStart(client);
    });
    this.onMessage('setBoard', (client, m: { board?: BoardId }) => {
      if (this.game) { client.send('error', { message: '对局已开始，无法更换棋盘' }); return; }
      if (client.sessionId !== this.host) { client.send('error', { message: '只有房主可以选择棋盘' }); return; }
      if (!m || !BOARD_IDS.includes(m.board as BoardId)) { client.send('error', { message: '无效的棋盘' }); return; }
      this.board = m.board as BoardId;
      this.broadcastLobby();
    });
    this.onMessage('action', (client, action: Action) => this.handleAction(client, action));
    this.onMessage('exportReplay', (client) => {
      if (!this.recorder || !this.game) { client.send('error', { message: '对局尚未开始，无法导出回放' }); return; }
      client.send('replay', this.recorder.toRecord(this.game));
    });
  }

  async onJoin(client: Client, options: Partial<JoinOptions> = {}) {
    if (options.spectate) { this.joinSpectator(client); return; }
    if (this.game) throw new Error('对局已开始');
    // 票据校验（业务服签发）：带了票据就必须有效；TICKET_REQUIRED=1 时不带票据也拒绝；单机对机器人不经过这里
    const verified = checkTicket(options.ticket);
    if (!verified.ok) throw new Error(verified.message);
    const charId: CharId = CHAR_IDS.includes(options.charId as CharId) ? (options.charId as CharId) : 'jin';
    // 付费角色：仅票据验证过且已购的账号可入座（异步查业务服；查完后再检查房间状态）
    const allowed = await checkCharAllowed(charId, verified.accountId);
    if (!allowed.ok) throw new Error(allowed.message);
    if (this.game) throw new Error('对局已开始');
    if (this.seats.filter((x) => !x.isBot).length >= 4) throw new Error('房间已满');
    const name = String(options.name || '玩家').slice(0, 12);
    const claimed = verified.accountId ?? (typeof options.accountId === 'string' ? options.accountId : '');
    if (claimed) this.accounts.set(client.sessionId, claimed.slice(0, 64)); // 有票据时以票据里的 accountId 为准
    if (verified.accountId) this.verified.set(client.sessionId, verified.accountId);
    this.seats.push({ sessionId: client.sessionId, name, charId, isBot: false, ready: true, connected: true, ...(validDice(options.dice) ? { dice: options.dice } : {}) });
    if (!this.host) this.host = client.sessionId;
    if (this.queue) this.queue.join(client.sessionId, Date.now());
    this.broadcastLobby();
    if (this.queue) this.clock.setTimeout(() => this.tickQueue(), 100);
  }

  private joinSpectator(client: Client) {
    if (!this.game) throw new Error('对局尚未开始，暂不能观战');
    if (this.spectators.size >= SPECTATE.maxSpectators) throw new Error('观战席已满');
    this.spectators.add(client.sessionId);
    client.send('sync', { state: this.game, events: [], deadline: this.deadline });
    this.broadcastSpectators();
  }

  async onDrop(client: Client) {
    if (this.spectators.has(client.sessionId)) return; // 观战者掉线直接走 onLeave
    const seat = this.seatOf(client.sessionId);
    if (seat < 0) return;
    if (!this.game) return; // 等待阶段直接走 onLeave
    this.seats[seat].connected = false;
    this.scheduleNext();
    try {
      await this.allowReconnection(client, RECONNECT_SECONDS);
    } catch {
      /* 超时未重连：保持机器人托管 */
    }
  }

  onReconnect(client: Client) {
    const seat = this.seatOf(client.sessionId);
    if (seat < 0) return;
    this.seats[seat].connected = true;
    client.send('seat', { seat });
    if (this.game) client.send('sync', { state: this.game, events: [], deadline: this.deadline });
    this.scheduleNext();
  }

  onLeave(client: Client) {
    if (this.spectators.delete(client.sessionId)) { this.broadcastSpectators(); return; }
    const seat = this.seatOf(client.sessionId);
    if (seat < 0) return;
    if (!this.game) {
      this.queue?.cancel(client.sessionId);
      this.seats.splice(seat, 1);
      if (this.host === client.sessionId) this.host = this.seats.find((s) => !s.isBot)?.sessionId ?? null;
      this.broadcastLobby();
      return;
    }
    this.seats[seat].connected = false;
    this.seats[seat].sessionId = null;
    this.scheduleNext();
  }

  onDispose() {
    this.timer?.clear();
    this.queueTimer?.clear();
    registry.remove(this.roomId);
  }

  // ───────────────────────── 等待 → 开局 ─────────────────────────
  private handleStart(client: Client) {
    if (this.game) return;
    if (client.sessionId !== this.host) { client.send('error', { message: '只有房主可以开始' }); return; }
    this.startGame();
  }

  /** 快速匹配：满员或超时补位后开局 */
  private tickQueue() {
    if (!this.queue || this.game) return;
    const d = this.queue.poll(Date.now());
    if (d.kind === 'start') this.startGame();
    else this.broadcastLobby();
  }

  /** 空位由机器人补齐并开局（房主点开始 / 匹配满员或超时都走这里） */
  private startGame() {
    if (this.game) return;
    this.queueTimer?.clear();
    // v1.15 机器人补位：从机器人池（6 免费 + 典当阿当）随机挑未被占用的角色；机器人不走已购校验，不改变玩家付费权限
    const picks = pickBotChars(this.seats.map((s) => s.charId), 4 - this.seats.length);
    let b = 0;
    while (this.seats.length < 4) {
      const charId = picks[b];
      this.seats.push({ sessionId: null, name: BOT_NAMES[b++] ?? `机器人${b}`, charId, isBot: true, ready: true, connected: true });
    }
    // 不能 lock()：locked 的房间连 joinById 也会拒绝，观战者就进不来。
    // 改为 private：不再被 joinOrCreate / 公开列表匹配，但观战者仍可凭房间号加入。
    void this.setPrivate(true);
    const seed = (Math.random() * 2 ** 32) >>> 0;
    const cfg = {
      seed,
      specials: true,
      itemsV8: true, v19: true, v113: true, v113x: true,
      ...(this.board !== BOARD_DEFAULT ? { board: this.board } : {}),
      seats: this.seats.map((s, i) => ({
        id: s.sessionId ?? `bot-${i}`, name: s.name, charId: s.charId, isBot: s.isBot,
        ...(s.isBot ? { difficulty: BOT_DEFAULT_DIFFICULTY } : {}),
        ...(s.dice ? { dice: s.dice } : {}),
        ...(s.sessionId && this.accounts.has(s.sessionId) ? { accountId: this.accounts.get(s.sessionId) } : {}),
      })),
    };
    this.game = createGame(cfg);
    this.recorder = new ReplayRecorder(cfg);
    this.clients.forEach((c) => c.send('seat', { seat: this.seatOf(c.sessionId) }));
    this.broadcastLobby();
    track('match_start', this.roomId, { seed, humans: this.seats.filter((x) => !x.isBot).length, bots: this.seats.filter((x) => x.isBot).length, quick: !!this.queue });
    this.publish(openingEvents(this.game));
  }

  // ───────────────────────── 对局 ─────────────────────────
  private handleAction(client: Client, action: Action) {
    if (!this.game) return;
    if (this.spectators.has(client.sessionId)) { this.reject('spectator', -1, action); client.send('error', { message: '观战者不能操作' }); return; }
    const seat = this.seatOf(client.sessionId);
    if (seat < 0) { this.reject('not_seated', -1, action); client.send('error', { message: '你不在本局座位上' }); return; }
    const why = this.guard.check(client.sessionId, action, Date.now());
    if (why) { this.reject(why, seat, action); client.send('error', { message: '操作过快或重复，请稍后再试' }); return; } // 重复/超速：记日志并回 error，客户端不再干等超时
    this.apply(seat, action, client);
  }

  private apply(seat: number, action: Action, client?: Client) {
    if (!this.game) return;
    const r = applyAction(this.game, seat, action);
    if (!r.ok) {
      if (client) this.reject(classifyReject(this.game, seat), seat, action, r.error);
      client?.send('error', { message: r.error });
      return;
    }
    this.recorder?.push(seat, action);
    this.game = r.state;
    if (this.game.phase === 'ended') this.onEnded();
    this.publish(r.events);
  }

  /** 风控拒绝：只记日志，不中断对局 */
  private reject(reason: string, seat: number, action: Action, detail?: string) {
    track('risk_reject', this.roomId, { reason, seat, actionType: (action as { type?: unknown })?.type, ...(detail ? { detail } : {}) });
  }

  /** 终局：埋点摘要 + 回放一致性抽查（异常只记日志） */
  private onEnded() {
    if (!this.game || !this.recorder) return;
    try {
      const rec = this.recorder.toRecord(this.game);
      track('match_end', this.roomId, buildMatchSummary(rec, this.game));
      const c = checkReplayConsistency(rec, this.game);
      track('replay_check', this.roomId, { ok: c.ok, ...(c.reason ? { reason: c.reason } : {}) });
      if (!c.ok) console.error(`[risk] 回放不一致 room=${this.roomId}: ${c.reason}`);
    } catch (e) {
      track('anomaly', this.roomId, { message: (e as Error).message });
    }
    this.settleMatch();
  }

  /** v1.3：把名次上报业务服（段位/奖励在那边算）；对局结束只触发一次，失败不影响对局 */
  private accountOfSeat(seat: number): string | undefined {
    const sid = this.seats[seat]?.sessionId;
    return sid ? this.verified.get(sid) : undefined;
  }
  private settled = false;
  private settleMatch() {
    const g = this.game;
    if (!g || this.settled) return;
    this.settled = true;
    const results = buildResults(g, (seat) => this.accountOfSeat(seat));
    if (results.length === 0) return;
    void postSettle(`${this.roomId}-${this.recorder?.toRecord(g).seed ?? Date.now()}`, results).then((rows) => {
      track('settle', this.roomId, { ok: rows !== null, players: results.length });
      if (!rows || rows.length === 0) return;
      // v1.13：把名次奖励 + 额外金币奖励明细发给房间（客户端在结算界面逐项明示；自己的账号才是自己的奖励，按座位匹配）
      const seats = rows.map((r) => ({ seat: g.seats.findIndex((p, i) => this.accountOfSeat(i) === r.accountId), place: r.place, coins: r.coins, bonus: r.bonus ?? [], bonusCoins: r.bonusCoins ?? 0 })).filter((x) => x.seat >= 0);
      this.broadcast('settle', { seats });
    });
  }

  private publish(events: GameEvent[]) {
    const g = this.game!;
    const anim = animBudget(events);
    this.deadline = g.phase === 'ended' ? null : Date.now() + anim + TURN_TIMEOUT_MS[g.phase === 'choose' ? 'choose' : 'roll'];
    this.broadcast('sync', { state: g, events, deadline: this.deadline });
    this.scheduleNext(anim);
  }

  /** 机器人/掉线座位：动画播完后自动行动；真人座位：到时限后托管一次 */
  private scheduleNext(animMs = 0) {
    this.timer?.clear();
    const g = this.game;
    if (!g || g.phase === 'ended') {
      if (g?.phase === 'ended') this.clock.setTimeout(() => this.disconnect(), 60_000);
      return;
    }
    const seat = actorOf(g); // 竞拍时是当前出价人
    const auto = this.seats[seat].isBot || !this.seats[seat].connected;
    const wait = auto ? (animMs + 500 + Math.random() * 500) / SPEED : Math.max(0, (this.deadline ?? Date.now()) - Date.now());
    const seq = g.seq;
    this.timer = this.clock.setTimeout(() => {
      if (!this.game || this.game.seq !== seq) return;
      const who = actorOf(this.game);
      this.apply(who, botAction(this.game, who));
    }, wait);
  }

  // ───────────────────────── 工具 ─────────────────────────
  private seatOf(sessionId: string) {
    return this.seats.findIndex((s) => s.sessionId === sessionId);
  }

  private broadcastLobby() {
    const q = this.queue && !this.game ? this.queue.peek(Date.now()) : null;
    this.broadcast('lobby', {
      seats: this.seats, hostSessionId: this.host, roomId: this.roomId, started: !!this.game, board: this.board,
      ...(q && q.kind === 'waiting' ? { quick: { waiting: q.waiting, size: q.size, remainingMs: Math.max(0, q.deadline - Date.now()) } } : {}),
    });
    // 注意 setMetadata 是整体替换：quick 必须带上，否则 joinOrCreate({quick}) 的 filterBy 就找不到这个房间了
    this.setMetadata({ players: this.seats.filter((s) => !s.isBot).length, started: !!this.game, ...(this.queue ? { quick: true } : {}) } as never);
  }

  private broadcastSpectators() {
    this.broadcast('spectators', { count: this.spectators.size, max: SPECTATE.maxSpectators });
  }

  /** 观战列表里的房间概览；匹配中的快速房不展示 */
  private brief(): RoomBrief | null {
    if (this.queue && !this.game) return null;
    return {
      roomId: this.roomId,
      started: !!this.game,
      spectatable: !!this.game && this.spectators.size < SPECTATE.maxSpectators,
      players: this.seats.filter((s) => !s.isBot).map((s) => s.name),
      bots: this.seats.filter((s) => s.isBot).length,
      round: this.game?.round ?? null,
      board: this.board,
      spectators: this.spectators.size,
      maxSpectators: SPECTATE.maxSpectators,
    };
  }
}

export { CHARACTERS };
