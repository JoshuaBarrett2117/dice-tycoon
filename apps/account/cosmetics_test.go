package main

import (
	"strings"
	"testing"
)

func TestCosmeticsShopBuyEquip(t *testing.T) {
	s, _ := newSrv(t)
	_, r := call(t, s, "POST", "/api/account/register", "", cred{"cora", "secret1"})
	tok := r["token"].(string)
	c, r := call(t, s, "GET", "/api/account/shop", "", nil)
	cats, _ := r["categories"].([]any)
	if c != 200 || len(cats) != 3 || len(r["items"].([]any)) != 0 {
		t.Fatalf("shop %d %v", c, r)
	}
	n := 0
	for _, x := range cats {
		n += len(x.(map[string]any)["items"].([]any))
	}
	if n != len(cosmeticCatalog) || n < 13 { // v1.15：含赛博阿星第二套外观 + 付费角色典当阿当（按目录总数校验，便于后续上新）
		t.Fatalf("want %d items got %d", len(cosmeticCatalog), n)
	}
	// 买骰子皮肤 120：200→80
	c, r = call(t, s, "POST", "/api/account/shop/buy", tok, map[string]any{"item": "dice_neon"})
	acc := r["account"].(map[string]any)
	if c != 200 || acc["coins"].(float64) != 80 {
		t.Fatalf("buy %d %v", c, r)
	}
	// 重复购买 400；金币不足 402（外观 jin 200 > 80）；对局道具卡 400
	if c, _ = call(t, s, "POST", "/api/account/shop/buy", tok, map[string]any{"item": "dice_neon"}); c != 400 {
		t.Fatalf("dup %d", c)
	}
	if c, _ = call(t, s, "POST", "/api/account/shop/buy", tok, map[string]any{"item": "skin_jin"}); c != 402 {
		t.Fatalf("poor %d", c)
	}
	if c, _ = call(t, s, "POST", "/api/account/shop/buy", tok, map[string]any{"item": "shield"}); c != 400 {
		t.Fatalf("card %d", c)
	}
	// 未拥有不能装备；装备后 me 返回；卸下后清除
	if c, _ = call(t, s, "POST", "/api/account/equip", tok, map[string]any{"item": "dice_gold"}); c != 400 {
		t.Fatalf("equip unowned %d", c)
	}
	c, r = call(t, s, "POST", "/api/account/equip", tok, map[string]any{"item": "dice_neon"})
	eq := r["account"].(map[string]any)["cosmetics"].(map[string]any)["equipped"].(map[string]any)
	if c != 200 || eq["dice"] != "dice_neon" {
		t.Fatalf("equip %d %v", c, r)
	}
	_, r = call(t, s, "GET", "/api/account/me", tok, nil)
	if r["account"].(map[string]any)["cosmetics"].(map[string]any)["equipped"].(map[string]any)["dice"] != "dice_neon" {
		t.Fatalf("me %v", r)
	}
	call(t, s, "POST", "/api/account/unequip", tok, map[string]any{"item": "dice_neon"})
	_, r = call(t, s, "GET", "/api/account/me", tok, nil)
	if _, ok := r["account"].(map[string]any)["cosmetics"].(map[string]any)["equipped"].(map[string]any)["dice"]; ok {
		t.Fatalf("not unequipped %v", r)
	}
	// assets 折算
	a, _ := s.st.View(r["account"].(map[string]any)["id"].(string))
	if got := assetsOf(&a); got != 80+120 {
		t.Fatalf("assets %d", got)
	}
}

func TestCosmeticsPersist(t *testing.T) {
	dir := t.TempDir() + "/a.json"
	st, _ := NewStore(dir)
	a, _ := st.Register("dora", "secret1")
	if _, err := st.BuyCosmetic(a.ID, "skin_li"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Equip(a.ID, "skin_li", true); err != nil {
		t.Fatal(err)
	}
	st.Close()
	st2, _ := NewStore(dir)
	v, _ := st2.View(a.ID)
	if v.Cosmetics.Equipped["skin:li"] != "skin_li" || !v.Cosmetics.has("skin_li") {
		t.Fatalf("%+v", v.Cosmetics)
	}
}

func TestPaidCharTang(t *testing.T) {
	s, _ := newSrv(t)
	_, r := call(t, s, "POST", "/api/account/register", "", cred{"tina", "secret1"})
	tok := r["token"].(string)
	id := r["account"].(map[string]any)["id"].(string)
	// 商城含 char_tang：角色分类、500 金币
	_, r = call(t, s, "GET", "/api/account/shop", "", nil)
	found := false
	for _, x := range r["categories"].([]any) {
		cat := x.(map[string]any)
		for _, it := range cat["items"].([]any) {
			m := it.(map[string]any)
			if m["id"] == "char_tang" {
				found = cat["id"] == "char" && m["price"].(float64) == 500 && m["kind"] == "char"
			}
			if m["id"] == "skin_tang" {
				t.Fatal("tang 暂无外观")
			}
		}
	}
	if !found {
		t.Fatalf("shop lacks char_tang %v", r)
	}
	owns := func() (int, bool) {
		c, r := call(t, s, "GET", "/internal/owns?account="+id+"&char=tang", "tok", nil)
		o, _ := r["owned"].(bool)
		return c, o
	}
	// 买前不可选；免费角色恒可选；无口令 404；未知角色 400
	if c, o := owns(); c != 200 || o {
		t.Fatalf("pre-buy owns %d %v", c, o)
	}
	if c, r := call(t, s, "GET", "/internal/owns?account="+id+"&char=jin", "tok", nil); c != 200 || r["owned"] != true {
		t.Fatalf("free char %d %v", c, r)
	}
	if c, _ := call(t, s, "GET", "/internal/owns?account="+id+"&char=tang", "bad", nil); c != 404 {
		t.Fatalf("no token %d", c)
	}
	if c, _ := call(t, s, "GET", "/internal/owns?account="+id+"&char=zzz", "tok", nil); c != 400 {
		t.Fatalf("unknown char %d", c)
	}
	// 金币不足 402（初始 200）
	if c, _ := call(t, s, "POST", "/api/account/shop/buy", tok, map[string]any{"item": "char_tang"}); c != 402 {
		t.Fatalf("poor %d", c)
	}
	call(t, s, "POST", "/internal/grant", "tok", map[string]any{"accountId": id, "coins": 400})
	c, r := call(t, s, "POST", "/api/account/shop/buy", tok, map[string]any{"item": "char_tang"})
	acc := r["account"].(map[string]any)
	if c != 200 || acc["coins"].(float64) != 100 {
		t.Fatalf("buy %d %v", c, r)
	}
	if c, o := owns(); c != 200 || !o {
		t.Fatalf("post-buy owns %d %v", c, o)
	}
	// 重复购买 400；训练 tang 正常（-50 金币 +40 经验）
	if c, _ := call(t, s, "POST", "/api/account/shop/buy", tok, map[string]any{"item": "char_tang"}); c != 400 {
		t.Fatalf("dup %d", c)
	}
	c, r = call(t, s, "POST", "/api/account/train", tok, map[string]any{"char": "tang"})
	tang := r["account"].(map[string]any)["chars"].(map[string]any)["tang"].(map[string]any)
	if c != 200 || tang["exp"].(float64) != 40 {
		t.Fatalf("train %d %v", c, r)
	}
	// 排行榜 assets：已购角色按购买价计入
	a, _ := s.st.View(id)
	if got := assetsOf(&a); got != 50+500 {
		t.Fatalf("assets %d", got)
	}
}

// 外观名与角色名一致（金多多 / 小狸 / 铁算盘老王 / 赛博阿星 / 熊猫工头 / 岩盾阿岩 + 「·幻彩外观」）
func TestCosmeticSkinNamesMatchChars(t *testing.T) {
	want := map[string]string{
		"skin_jin": "金多多·幻彩外观", "skin_li": "小狸·幻彩外观", "skin_wang": "铁算盘老王·幻彩外观",
		"skin_xing": "赛博阿星·幻彩外观", "skin_panda": "熊猫工头·幻彩外观", "skin_rock": "岩盾阿岩·幻彩外观",
	}
	for id, name := range want {
		c, ok := cosmeticByID(id)
		if !ok || c.Name != name {
			t.Fatalf("%s: want %q got %q (ok=%v)", id, name, c.Name, ok)
		}
	}
	for _, old := range []string{"金大宝", "李小橙", "王小萌", "星星", "熊猫·", "磐石"} {
		for _, c := range cosmeticCatalog {
			if strings.Contains(c.Name, old) {
				t.Fatalf("旧名残留 %q in %q", old, c.Name)
			}
		}
	}
}

// v1.13：默认骰子改为普通骰子；白玉金边改收费，老账号迁移赠送并保持装备，新账号需购买；赠送不计 assets。
func TestPlainDiceDefaultAndMigration(t *testing.T) {
	if DiceDefault != "dice_plain" {
		t.Fatalf("default dice %s", DiceDefault)
	}
	c, ok := cosmeticByID(DiceClassic)
	if !ok || c.Kind != KindDice || c.Price != 80 {
		t.Fatalf("classic should be paid skin: %+v", c)
	}
	old := &Account{Cosmetics: Cosmetics{Owned: []string{}, Equipped: map[string]string{}}}
	migrateClassicDice(old)
	if !old.Cosmetics.has(DiceClassic) || old.Cosmetics.Equipped["dice"] != DiceClassic || !old.ClassicGift {
		t.Fatalf("old account not migrated %+v", old)
	}
	if cosmeticAssets(old) != 0 {
		t.Fatalf("gifted classic must not count to assets: %d", cosmeticAssets(old))
	}
	migrateClassicDice(old) // 幂等
	if len(old.Cosmetics.Owned) != 1 {
		t.Fatalf("not idempotent %+v", old.Cosmetics)
	}
	// 已装备其他皮肤的老账号保留其装备
	neon := &Account{Cosmetics: Cosmetics{Owned: []string{"dice_neon"}, Equipped: map[string]string{"dice": "dice_neon"}}}
	migrateClassicDice(neon)
	if neon.Cosmetics.Equipped["dice"] != "dice_neon" || !neon.Cosmetics.has(DiceClassic) {
		t.Fatalf("neon %+v", neon.Cosmetics)
	}
	// 新注册账号：不拥有白玉金边，装备普通骰子即卸下皮肤
	s, _ := newSrv(t)
	id := reg(t, s, "newbie")
	v, _ := s.st.View(id)
	if v.Cosmetics.has(DiceClassic) || v.Cosmetics.Equipped["dice"] != "" || !v.DiceV113 {
		t.Fatalf("new account %+v", v.Cosmetics)
	}
}

func TestShopSectionsRealData(t *testing.T) {
	now := int64(1795078441) + 15*24*3600 // 旧商品已过新品窗，白玉金边仍在窗内
	find := func(cats []ShopCategory, id string) Cosmetic {
		for _, c := range cats {
			for _, i := range c.Items {
				if i.ID == id {
					return i
				}
			}
		}
		t.Fatalf("missing %s", id)
		return Cosmetic{}
	}
	cats := shopCategoriesAt(map[string]int{"dice_gold": 5, "dice_neon": 3, "char_tang": 2, "skin_jin": 1}, now)
	if !find(cats, DiceClassic).New || find(cats, "dice_gold").New {
		t.Fatal("new flag should follow listing time window")
	}
	if !find(cats, "dice_gold").Hot || !find(cats, "dice_neon").Hot || !find(cats, "char_tang").Hot || find(cats, "skin_jin").Hot {
		t.Fatal("hot = top 3 by sales")
	}
	if find(cats, "dice_gold").Sales != 5 {
		t.Fatal("sales passthrough")
	}
	none := shopCategoriesAt(nil, now)
	for _, c := range none {
		for _, i := range c.Items {
			if i.Hot {
				t.Fatalf("no sales => no hot: %s", i.ID)
			}
		}
	}
	later := shopCategoriesAt(nil, now+15*24*3600)
	if find(later, DiceClassic).New {
		t.Fatal("new window expires")
	}
}

// The two Xing skins are independent purchases, but share one active slot.
func TestXingSkinPurchaseAndSwitch(t *testing.T) {
	const classic, hologram = "skin_xing", "skin_xingholo"
	s, _ := newSrv(t)
	_, r := call(t, s, "POST", "/api/account/register", "", cred{"xingfan", "secret1"})
	tok := r["token"].(string)
	id := r["account"].(map[string]any)["id"].(string)
	call(t, s, "POST", "/internal/grant", "tok", map[string]any{"accountId": id, "coins": 400})
	if c, r := call(t, s, "POST", "/api/account/equip", tok, map[string]any{"item": hologram}); c != 400 {
		t.Fatalf("unowned equip: %d %v", c, r)
	}
	buy := func(item string, coins float64) {
		t.Helper()
		c, r := call(t, s, "POST", "/api/account/shop/buy", tok, map[string]any{"item": item})
		if c != 200 || r["account"].(map[string]any)["coins"] != coins {
			t.Fatalf("buy %s: %d %v", item, c, r)
		}
	}
	equip := func(item string) {
		t.Helper()
		c, r := call(t, s, "POST", "/api/account/equip", tok, map[string]any{"item": item})
		if c != 200 {
			t.Fatalf("equip %s: %d %v", item, c, r)
		}
	}
	buy(classic, 350)
	equip(classic)
	buy(hologram, 100)
	equip(hologram)
	// An old client trying to unequip the inactive item cannot clear the slot.
	call(t, s, "POST", "/api/account/unequip", tok, map[string]any{"item": classic})
	a, _ := s.st.View(id)
	if a.Cosmetics.Equipped["skin:xing"] != hologram || !a.Cosmetics.has(classic) || !a.Cosmetics.has(hologram) {
		t.Fatalf("both owned, only hologram equipped: %+v", a.Cosmetics)
	}
	equip(classic)
	a, _ = s.st.View(id)
	if a.Cosmetics.Equipped["skin:xing"] != classic || !a.Cosmetics.has(hologram) {
		t.Fatalf("classic is still compatible: %+v", a.Cosmetics)
	}
	item, ok := cosmeticByID(hologram)
	if !ok || item.Kind != KindSkin || item.Char != "xing" || item.Price != 250 || item.ListedAt <= 0 {
		t.Fatalf("hologram catalog entry: %+v", item)
	}
	for _, tc := range []struct {
		now  int64
		want bool
	}{{item.ListedAt - 1, false}, {item.ListedAt, true}, {item.ListedAt + newWindowSec + 1, false}} {
		for _, cat := range shopCategoriesAt(nil, tc.now) {
			for _, it := range cat.Items {
				if it.ID == hologram && it.New != tc.want {
					t.Fatalf("new flag at %d: got %v want %v", tc.now, it.New, tc.want)
				}
			}
		}
	}
}

// v1.15 付费角色典当阿当：商城 500 金币（角色分类）、新品按真实上架时间、未购不可选 / 购买后可选、可训练
func TestPaidCharDang(t *testing.T) {
	if !PaidChars["dang"] || charNames["dang"] != "典当阿当" {
		t.Fatal("dang should be a paid char")
	}
	it, ok := cosmeticByID("char_dang")
	if !ok || it.Kind != KindChar || it.Price != 500 || it.Char != "dang" || it.ListedAt <= 1796475906 {
		t.Fatalf("catalog char_dang %+v", it)
	}
	isNew := func(now int64) bool {
		for _, c := range shopCategoriesAt(nil, now) {
			for _, i := range c.Items {
				if i.ID == "char_dang" {
					if c.ID != KindChar {
						t.Fatalf("char_dang in %s", c.ID)
					}
					return i.New
				}
			}
		}
		t.Fatal("shop lacks char_dang")
		return false
	}
	if !isNew(it.ListedAt+3600) || isNew(it.ListedAt+15*24*3600) || isNew(it.ListedAt-3600) {
		t.Fatal("新品标注应按真实上架时间 14 天窗口")
	}
	s, _ := newSrv(t)
	_, r := call(t, s, "POST", "/api/account/register", "", cred{"dandan", "secret1"})
	tok := r["token"].(string)
	id := r["account"].(map[string]any)["id"].(string)
	owns := func() bool {
		c, r := call(t, s, "GET", "/internal/owns?account="+id+"&char=dang", "tok", nil)
		if c != 200 {
			t.Fatalf("owns %d", c)
		}
		o, _ := r["owned"].(bool)
		return o
	}
	if owns() {
		t.Fatal("未购不应可选")
	}
	if c, _ := call(t, s, "POST", "/api/account/shop/buy", tok, map[string]any{"item": "char_dang"}); c != 402 {
		t.Fatalf("poor %d", c)
	}
	call(t, s, "POST", "/internal/grant", "tok", map[string]any{"accountId": id, "coins": 400})
	if c, r := call(t, s, "POST", "/api/account/shop/buy", tok, map[string]any{"item": "char_dang"}); c != 200 || r["account"].(map[string]any)["coins"].(float64) != 100 {
		t.Fatalf("buy %d %v", c, r)
	}
	if !owns() {
		t.Fatal("购买后应可选")
	}
	// 买了典当阿当不代表拥有锦鲤阿棠
	if _, r := call(t, s, "GET", "/internal/owns?account="+id+"&char=tang", "tok", nil); r["owned"] == true {
		t.Fatal("tang should stay locked")
	}
	if c, r := call(t, s, "POST", "/api/account/train", tok, map[string]any{"char": "dang"}); c != 200 || r["account"].(map[string]any)["chars"].(map[string]any)["dang"].(map[string]any)["exp"].(float64) != 40 {
		t.Fatalf("train %d %v", c, r)
	}
}
