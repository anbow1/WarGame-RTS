class_name UnitBar extends Control
## All own units in one row, the same kinds together: click chooses, Shift adds, a double click takes all
## alike, right click goes there, the wheel moves the row.

const W := 52.0
const GAP := 8.0

var game: Node3D
var hand: Commander
var _from := 0.0
var _items: Array = []

func _ready() -> void: custom_minimum_size.y = 66; clip_contents = true; texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS

func _lay() -> float:
	_items.clear(); var x := 4.0
	for u: Dictionary in game.battle.panel.get("own", []):
		if u.first and not _items.is_empty(): x += GAP
		_items.append([u, Rect2(x - _from, 4, W, size.y - 8)]); x += W + 3
	return x

func _draw() -> void:
	draw_style_box(Look.theme().get_stylebox("panel", "PanelContainer"), Rect2(Vector2.ZERO, size)); var wide := _lay(); var most := maxf(0, wide - size.x)
	if _from > most: _from = most; wide = _lay()
	var b: Battle = game.battle
	for i: Array in _items:
		var u: Dictionary = i[0]; var r: Rect2 = i[1]; var id := int(u.id)
		if r.end.x < 0 or r.position.x > size.x or not b.cards.has(id): continue
		var c: Dictionary = b.cards[id]; var sel := hand.selected.has(id); var dim := Color(1, 1, 1, 1.0 if u.on else 0.5)
		draw_rect(r, Color("6b4a1e") if sel else Color("263022")); draw_rect(r, Look.GOLD if sel else Look.LINE, false, 1.5 if sel else 1.0)
		draw_texture_rect(Look.symbol(c.cls, true), Rect2(r.position + Vector2(W / 2 - 17, -1), Vector2(34, 34)), false, dim)
		var text: String = c.short; var size_ := 10
		while text.length() > 3 and ThemeDB.fallback_font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, size_).x > W - 4: text = text.left(-1)
		Look.centred(self, r.position + Vector2(W / 2, 44), text, size_, Color(Look.TEXT, dim.a))
		var w := 0.0
		for ch: String in u.bar: w += 11.0 if Look.GLYPH.has(ch) else 6.5
		if w > 0: Look.marks(self, r.position + Vector2(W - w - 1, 11), u.bar, 10, Look.GOLD)
		if int(u.rank) > 0: draw_texture_rect(Look.rank(int(u.rank)), Rect2(r.position + Vector2(2, 1), Vector2(12, 12)), false)
		var s := b.unit_strength(id) if b.has_unit(id) else 1.0
		draw_rect(Rect2(r.position + Vector2(4, r.size.y - 6), Vector2(W - 8, 2.5)), Color(0, 0, 0, 0.55)); draw_rect(Rect2(r.position + Vector2(4, r.size.y - 6), Vector2((W - 8) * s, 2.5)), Look.strength(s))
		draw_rect(Rect2(r.position + Vector2(4, r.size.y - 3), Vector2((W - 8) * u.ammo, 1.5)), Color("c9b26a"))
	if _from > 0: draw_texture_rect(Look.icon("play", Look.GOLD), Rect2(Vector2(16, size.y / 2 - 6), Vector2(-12, 12)), false)
	if _from < most: draw_texture_rect(Look.icon("play", Look.GOLD), Rect2(Vector2(size.x - 14, size.y / 2 - 6), Vector2(12, 12)), false)

func item(at: Vector2) -> Dictionary:
	for i: Array in _items: if (i[1] as Rect2).has_point(at): return i[0]
	return {}

func _get_tooltip(at: Vector2) -> String:
	var u := item(at)
	return "" if u.is_empty() else "%s%s\nKlik: wybierz, podwójny: wszystkie takie, prawy: pokaż na mapie" % [game.battle.cards[int(u.id)].name, "" if u.on else " (w pojeździe)"]

func _gui_input(e: InputEvent) -> void:
	if not e is InputEventMouseButton or not e.pressed: return
	accept_event(); var u := item(e.position)
	match e.button_index:
		MOUSE_BUTTON_WHEEL_UP: _from = maxf(0, _from - W * 1.5)
		MOUSE_BUTTON_WHEEL_DOWN: _from += W * 1.5
		MOUSE_BUTTON_LEFT:
			if u.is_empty() or not u.on: return
			var id := int(u.id)
			if e.double_click: var key: String = game.battle.cards[id].key; hand.choose(game.battle.panel.own.filter(func(o: Dictionary) -> bool: return o.on and game.battle.cards[int(o.id)].key == key).map(func(o: Dictionary) -> int: return int(o.id)), e.shift_pressed)
			elif e.shift_pressed and hand.selected.has(id): hand.selected.erase(id)
			else: hand.choose([id], e.shift_pressed)
		MOUSE_BUTTON_RIGHT: if not u.is_empty() and game.battle.has_unit(int(u.id)): game.camera.look_at_place(game.battle.unit_pos(int(u.id)))
