package main

import (
	"sort"
	"time"
)

// v1.6 装饰商品：角色 / 角色外观 / 骰子皮肤。与对局道具卡（ItemValues，已下架）彻底分开。
// 新角色上架：往 PaidChars 加入角色并往 buildCatalog 追加 Kind=KindChar 的条目（id 为 char_<角色>）。

const (
	KindChar = "char" // 角色（付费角色，商品 id 为 char_<角色>）
	KindSkin = "skin" // 角色外观（Char 指向所属角色）
	KindDice = "dice" // 骰子皮肤
)

// v1.13：免费默认改为朴素的「普通骰子」；白玉金边（dice_classic）改为商城出售（提案价 80 金币）。
const DiceDefault = "dice_plain" // 免费默认，永远可装备
const DiceClassic = "dice_classic"

// migrateClassicDice 老账号迁移：此前白玉金边是免费默认，改收费后自动赠送并保持装备，避免正在使用的玩家被收回。
// 幂等：由 DiceV113 标记保证只迁移一次；赠送的不计入排行榜 assets。
func migrateClassicDice(a *Account) {
	if a.DiceV113 {
		return
	}
	a.DiceV113 = true
	if !a.Cosmetics.has(DiceClassic) {
		a.Cosmetics.Owned = append(a.Cosmetics.Owned, DiceClassic)
		sort.Strings(a.Cosmetics.Owned)
		a.ClassicGift = true
	}
	if a.Cosmetics.Equipped == nil {
		a.Cosmetics.Equipped = map[string]string{}
	}
	if a.Cosmetics.Equipped["dice"] == "" {
		a.Cosmetics.Equipped["dice"] = DiceClassic // 原默认用户继续用白玉金边
	}
}

type Cosmetic struct {
	ID    string `json:"id"`
	Kind  string `json:"kind"`
	Name  string `json:"name"`
	Price int    `json:"price"`
	Char  string `json:"char,omitempty"`
	// v1.14 商城分区数据：ListedAt 为上架时间（unix 秒，取自商品实际上架提交）；Sales / New / Hot 由 shopCategories 按真实数据计算后填入，不落库
	ListedAt int64 `json:"listedAt,omitempty"`
	Sales    int   `json:"sales"`
	New      bool  `json:"new,omitempty"`
	Hot      bool  `json:"hot,omitempty"`
}

const (
	newWindowSec = 14 * 24 * 3600 // 上架 14 天内标「新品」
	hotTopN      = 3              // 购买量前 3 且 >0 标「热销」
)

// 与客户端 / 引擎 characters.ts 的角色名保持一致（首套外观名 = 角色名 + 「·幻彩外观」）
var charNames = map[string]string{"jin": "金多多", "li": "小狸", "wang": "铁算盘老王", "xing": "赛博阿星", "panda": "熊猫工头", "rock": "岩盾阿岩", "tang": "锦鲤阿棠", "dang": "典当阿当"}

var cosmeticCatalog = buildCatalog()

func buildCatalog() []Cosmetic {
	prices := map[string]int{"jin": 200, "li": 150, "wang": 180, "xing": 250, "panda": 220, "rock": 300}
	var c []Cosmetic
	// v1.7 付费角色（提案值 500 金币 ≈ 8–10 场联机第一名奖励）
	c = append(c, Cosmetic{ID: "char_tang", Kind: KindChar, Name: "锦鲤阿棠", Price: 500, Char: "tang", ListedAt: 1795085819})
	// v1.15 付费角色典当阿当（500 金币，同锦鲤阿棠）；ListedAt = 上架提交时间
	c = append(c, Cosmetic{ID: "char_dang", Kind: KindChar, Name: "典当阿当", Price: 500, Char: "dang", ListedAt: 1797232245})
	for _, ch := range CharIDs {
		if PaidChars[ch] {
			continue // 付费角色暂无外观
		}
		c = append(c, Cosmetic{ID: "skin_" + ch, Kind: KindSkin, Name: charNames[ch] + "·幻彩外观", Price: prices[ch], Char: ch, ListedAt: 1795078441})
	}
	c = append(c,
		Cosmetic{ID: "skin_xingholo", Kind: KindSkin, Name: charNames["xing"] + "·全息霓虹机甲", Price: 250, Char: "xing", ListedAt: 1797230787},
		Cosmetic{ID: DiceClassic, Kind: KindDice, Name: "白玉金边骰子", Price: 80, ListedAt: 1796101513},
		Cosmetic{ID: "dice_neon", Kind: KindDice, Name: "幻彩水晶骰子", Price: 120, ListedAt: 1795078441},
		Cosmetic{ID: "dice_island", Kind: KindDice, Name: "海蓝糖果骰子", Price: 150, ListedAt: 1795078441},
		Cosmetic{ID: "dice_gold", Kind: KindDice, Name: "宝石金骰子", Price: 200, ListedAt: 1795078441},
	)
	return c
}

func cosmeticByID(id string) (Cosmetic, bool) {
	for _, c := range cosmeticCatalog {
		if c.ID == id {
			return c, true
		}
	}
	return Cosmetic{}, false
}

// Cosmetics 账号的装饰库存与当前装备。Equipped 的键：dice / skin:<charId> / char（预留）。
type Cosmetics struct {
	Owned    []string          `json:"owned"`
	Equipped map[string]string `json:"equipped"`
}

func slotOf(c Cosmetic) string {
	switch c.Kind {
	case KindSkin:
		return "skin:" + c.Char
	case KindDice:
		return "dice"
	}
	return "char"
}

func (c *Cosmetics) has(id string) bool {
	for _, o := range c.Owned {
		if o == id {
			return true
		}
	}
	return false
}

// cosmeticAssets 已购装饰按购买价计入排行榜 assets（沿用 #21 的内部价目口径）。
func cosmeticAssets(a *Account) int {
	n := 0
	for _, id := range a.Cosmetics.Owned {
		if id == DiceClassic && a.ClassicGift {
			continue
		}
		if c, ok := cosmeticByID(id); ok {
			n += c.Price
		}
	}
	return n
}

type ShopCategory struct {
	ID    string     `json:"id"`
	Name  string     `json:"name"`
	Items []Cosmetic `json:"items"`
}

// shopCategories 无销量数据的静态目录（兼容旧调用与单测）。
func shopCategories() []ShopCategory { return shopCategoriesAt(nil, time.Now().Unix()) }

// shopCategoriesAt 按真实数据标注分区：sales = 各商品被账号购买的数量（迁移赠送的白玉金边不计）；now 用于「新品」时间窗。
func shopCategoriesAt(sales map[string]int, now int64) []ShopCategory {
	// 热销：销量 > 0 的商品按销量降序（同量按 id）取前 hotTopN
	type kv struct {
		id string
		n  int
	}
	var ranked []kv
	for id, n := range sales {
		if n > 0 {
			ranked = append(ranked, kv{id, n})
		}
	}
	sort.Slice(ranked, func(i, j int) bool {
		if ranked[i].n != ranked[j].n {
			return ranked[i].n > ranked[j].n
		}
		return ranked[i].id < ranked[j].id
	})
	hot := map[string]bool{}
	for i := 0; i < len(ranked) && i < hotTopN; i++ {
		hot[ranked[i].id] = true
	}
	cats := []ShopCategory{{ID: KindChar, Name: "角色", Items: []Cosmetic{}}, {ID: KindSkin, Name: "角色外观", Items: []Cosmetic{}}, {ID: KindDice, Name: "骰子皮肤", Items: []Cosmetic{}}}
	for _, c := range cosmeticCatalog {
		c.Sales = sales[c.ID]
		c.Hot = hot[c.ID]
		c.New = c.ListedAt > 0 && now-c.ListedAt >= 0 && now-c.ListedAt <= newWindowSec
		for i := range cats {
			if cats[i].ID == c.Kind {
				cats[i].Items = append(cats[i].Items, c)
			}
		}
	}
	return cats
}

// CosmeticSales 统计各装饰商品的已购账号数（真实购买量）；迁移赠送的白玉金边不计入。
func (s *Store) CosmeticSales() map[string]int {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := map[string]int{}
	for _, a := range s.byID {
		for _, id := range a.Cosmetics.Owned {
			if id == DiceClassic && a.ClassicGift {
				continue
			}
			out[id]++
		}
	}
	return out
}

// BuyCosmetic 金币购买装饰；对局道具卡与未知商品一律 ErrShopClosed/ErrInvalid（400）。
func (s *Store) BuyCosmetic(id, item string) (Account, error) {
	c, ok := cosmeticByID(item)
	if !ok {
		return Account{}, ErrShopClosed
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	a, ok := s.byID[id]
	if !ok {
		return Account{}, ErrNotFound
	}
	if a.Cosmetics.has(c.ID) {
		return Account{}, ErrInvalid
	}
	if a.Coins < c.Price {
		return Account{}, ErrNoCoins
	}
	a.Coins -= c.Price
	a.Cosmetics.Owned = append(a.Cosmetics.Owned, c.ID)
	sort.Strings(a.Cosmetics.Owned)
	return clone(a), s.saveLocked()
}

// Equip 装备（on=true）或卸下（on=false）。dice_classic 视为默认：装备即卸下骰子皮肤。
func (s *Store) Equip(id, item string, on bool) (Account, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	a, ok := s.byID[id]
	if !ok {
		return Account{}, ErrNotFound
	}
	if item == DiceDefault {
		delete(a.Cosmetics.Equipped, "dice")
		return clone(a), s.saveLocked()
	}
	c, ok := cosmeticByID(item)
	if !ok || !a.Cosmetics.has(c.ID) {
		return Account{}, ErrInvalid
	}
	if a.Cosmetics.Equipped == nil {
		a.Cosmetics.Equipped = map[string]string{}
	}
	if on {
		a.Cosmetics.Equipped[slotOf(c)] = c.ID
	} else if a.Cosmetics.Equipped[slotOf(c)] == c.ID {
		delete(a.Cosmetics.Equipped, slotOf(c))
	}
	return clone(a), s.saveLocked()
}

// OwnsChar 免费角色人人可用；付费角色需已购 char_<角色>。
func (c *Cosmetics) OwnsChar(char string) bool {
	return !PaidChars[char] || c.has("char_"+char)
}

// OwnsChar 供对战服入座校验：账号不存在返回 ErrNotFound，未知角色 ErrInvalid。
func (s *Store) OwnsChar(id, char string) (bool, error) {
	known := false
	for _, c := range CharIDs {
		known = known || c == char
	}
	if !known {
		return false, ErrInvalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	a, ok := s.byID[id]
	if !ok {
		return false, ErrNotFound
	}
	return a.Cosmetics.OwnsChar(char), nil
}
