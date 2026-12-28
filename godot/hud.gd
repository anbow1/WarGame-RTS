class_name Hud extends CanvasLayer
## Panel of the battle: points and time, orders, reinforcements, minimap, messages, and signs over the units.

signal ordered(what: String)
signal bought(pkg: String)
signal speed_asked(v: float)
signal paused()
signal to_menu()
signal look(x: float, z: float)

const WEST := Color(0.36, 0.62, 1.0)
const EAST := Color(1.0, 0.36, 0.3)
const NEUTRAL := Color(0.85, 0.85, 0.8)
const SPEEDS := [0.5, 1.0, 2.0, 3.0]
const ORDERS := [["assault", "Natarcie (F)"], ["stop", "Stój (H)"], ["holdFire", "Wstrzymaj ogień (O)"], ["unload", "Wysiadka (U)"], ["leave", "Wyjdź z domu (U)"], ["smoke", "Dym (M)"]]

var game: Node3D
var _score: Label
var _goal: Label
var _rate: Label
var _picked: Label
var _speeds := {}
var _orders := {}
var _shop: VBoxContainer
var _queue: Label
var _news: VBoxContainer
var _map: TextureRect
var _signs: Control
var _bottom: Control

static func colour(side: int) -> Color: return NEUTRAL if side < 0 else (WEST if side == 0 else EAST)

static func label(text: String, size: int, colour_ := Color.WHITE) -> Label:
	var l := Label.new(); l.text = text; l.add_theme_font_size_override("font_size", size); l.add_theme_color_override("font_color", colour_)
	l.add_theme_constant_override("outline_size", 4); l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.75)); return l

static func panel(margin := 10) -> PanelContainer:
	var p := PanelContainer.new(); var s := StyleBoxFlat.new(); s.bg_color = Color(0.06, 0.075, 0.07, 0.82); s.set_corner_radius_all(4); s.set_content_margin_all(margin); p.add_theme_stylebox_override("panel", s); return p

static func button(text: String, call: Callable) -> Button:
	var b := Button.new(); b.text = text; b.focus_mode = Control.FOCUS_NONE; b.add_theme_font_size_override("font_size", 15); b.pressed.connect(call); return b

func setup(shop: Array, map_picture: Texture2D) -> void:
	_signs = Control.new(); _signs.set_anchors_preset(Control.PRESET_FULL_RECT); _signs.mouse_filter = Control.MOUSE_FILTER_IGNORE; _signs.draw.connect(_draw_signs); add_child(_signs)
	var top := panel(8); top.set_anchors_and_offsets_preset(Control.PRESET_CENTER_TOP); top.grow_horizontal = Control.GROW_DIRECTION_BOTH; add_child(top)
	var row := HBoxContainer.new(); row.add_theme_constant_override("separation", 12); top.add_child(row)
	_score = label("", 17); row.add_child(_score)
	row.add_child(button("Pauza", func() -> void: paused.emit()))
	for v: float in SPEEDS:
		var b := button("×%s" % str(v).trim_suffix(".0").replace(".", ","), func() -> void: speed_asked.emit(v)); _speeds[v] = b; row.add_child(b)
	row.add_child(button("Menu", func() -> void: to_menu.emit()))
	_goal = label("", 14); _goal.position = Vector2(12, 10); add_child(_goal)
	_rate = label("", 13, Color(0.8, 0.85, 0.8)); _rate.position = Vector2(12, 170); add_child(_rate)
	_news = VBoxContainer.new(); _news.position = Vector2(12, 200); _news.mouse_filter = Control.MOUSE_FILTER_IGNORE; add_child(_news)
	var right := panel(); right.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT); right.grow_horizontal = Control.GROW_DIRECTION_BEGIN; add_child(right)
	_shop = VBoxContainer.new(); right.add_child(_shop); _shop.add_child(label("Posiłki", 16))
	for p: Dictionary in shop:
		var b := button("%s   %d" % [p.label, int(p.cost)], func() -> void: bought.emit(p.id)); b.alignment = HORIZONTAL_ALIGNMENT_LEFT; b.set_meta("cost", p.cost); _shop.add_child(b)
	_queue = label("", 13); _shop.add_child(_queue)
	_bottom = panel(); _bottom.set_anchors_and_offsets_preset(Control.PRESET_CENTER_BOTTOM); _bottom.grow_horizontal = Control.GROW_DIRECTION_BOTH; _bottom.grow_vertical = Control.GROW_DIRECTION_BEGIN; add_child(_bottom)
	var box := VBoxContainer.new(); _bottom.add_child(box); _picked = label("", 15); box.add_child(_picked)
	var line := HBoxContainer.new(); box.add_child(line)
	for o: Array in ORDERS: _orders[o[0]] = button(o[1], func() -> void: ordered.emit(o[0])); line.add_child(_orders[o[0]])
	_map = TextureRect.new(); _map.texture = map_picture; _map.expand_mode = TextureRect.EXPAND_IGNORE_SIZE; _map.size = Vector2(240, 240)
	_map.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT, Control.PRESET_MODE_KEEP_SIZE, 10); _map.draw.connect(_draw_map); _map.gui_input.connect(_map_input); add_child(_map)

func news(text: String) -> void:
	var l := label(text, 15); _news.add_child(l)
	if _news.get_child_count() > 7: _news.get_child(0).free()
	get_tree().create_timer(9.0).timeout.connect(func() -> void:
		if is_instance_valid(l): l.queue_free())

## A question or notice over the whole screen.
func notice(title: String, text: String) -> void:
	var c := CenterContainer.new(); c.set_anchors_preset(Control.PRESET_FULL_RECT); add_child(c); var p := panel(28); c.add_child(p); var v := VBoxContainer.new(); v.add_theme_constant_override("separation", 14); p.add_child(v)
	v.add_child(label(title, 30)); v.add_child(label(text, 17)); v.add_child(button("Wróć do menu", func() -> void: to_menu.emit()))

func update_panel(p: Dictionary) -> void:
	_score.text = "%s   Zachód %d : %d Wschód  (do %d)   punkty %d" % [clock(p.time), int(p.victory[0]), int(p.victory[1]), int(p.victoryGoal), int(p.points)]
	var lines := PackedStringArray()
	for o: Dictionary in p.objectives: lines.append("%s: %s%s" % [o.name, ["wolne", "Zachód", "Wschód"][int(o.owner) + 1], "  (walka)" if o.contested else ""])
	_goal.text = "\n".join(lines)
	for b in _shop.get_children():
		if b is Button: b.disabled = float(b.get_meta("cost")) > p.points
	var q := PackedStringArray()
	for e: Dictionary in p.queue: q.append("%s za %d s" % [e.label, ceili(e.eta)])
	_queue.text = "\n".join(q)

static func clock(t: float) -> String: return "%d:%02d" % [int(t / 60.0), int(t) % 60]

func update(_dt: float) -> void:
	_rate.text = "%d kl/s, %s, jakość %d (F1-F3)" % [Engine.get_frames_per_second(), RenderingServer.get_video_adapter_name(), game._quality]
	for v: float in _speeds: _speeds[v].modulate = Color(1, 0.85, 0.4) if is_equal_approx(game.battle.speed, v) else Color.WHITE
	var ids: Array = game.selected.keys(); _bottom.visible = not ids.is_empty(); _signs.queue_redraw(); _map.queue_redraw()
	if ids.is_empty(): return
	var names := {}; var foot := false; var inside := false; var carrier := false; var hold := true
	for id: int in ids:
		var c: Dictionary = game.battle.cards[id]; names[c.name] = names.get(c.name, 0) + 1
		if c.cls == "infantry": foot = true; inside = inside or game.battle.unit_flag(id, Battle.Flag.INSIDE)
		else: carrier = true
		hold = hold and game.battle.unit_flag(id, Battle.Flag.HOLD_FIRE)
	var text := PackedStringArray()
	for n: String in names: text.append(n if names[n] == 1 else "%d × %s" % [names[n], n])
	if ids.size() == 1: text.append("sprawność %d%%, amunicja %d%%" % [roundi(game.battle.unit_strength(ids[0]) * 100), roundi(game.ammo(ids[0]) * 100)])
	_picked.text = ", ".join(text.slice(0, 5)); _orders.unload.visible = carrier; _orders.leave.visible = foot and inside; _orders.smoke.visible = carrier
	_orders.holdFire.text = "Otwórz ogień (O)" if hold else "Wstrzymaj ogień (O)"; _orders.assault.modulate = Color(1, 0.85, 0.4) if game.mode == "assault" else Color.WHITE

# ---------------------------------------------------------------- signs over the field
func _ring(at: Vector3, r: float, colour_: Color, width: float) -> void:
	var pts := PackedVector2Array(); var cam: Camera3D = game.camera
	for i in 33:
		var a := i * TAU / 32; var p := Vector3(at.x + cos(a) * r, 0, at.z + sin(a) * r); p.y = maxf(game.land.height(p.x, p.z), at.y if at.y > 0.0 and r < 20 else -100.0) + 0.3
		if cam.is_position_behind(p): return
		pts.append(cam.unproject_position(p))
	_signs.draw_polyline(pts, colour_, width, true)

func _draw_signs() -> void:
	var b: Battle = game.battle; var cam: Camera3D = game.camera; var font := ThemeDB.fallback_font
	if not b.ready_to_draw(): return
	var view := Rect2(Vector2.ZERO, _signs.size).grow(60)
	for o: Dictionary in b.panel.get("objectives", []):
		var p := Vector3(o.x, game.land.height(o.x, o.z), o.z)
		if cam.is_position_behind(p): continue
		_ring(p, o.r, Color(colour(int(o.owner)), 0.45), 1.5)
		_centred(font, cam.unproject_position(p + Vector3(0, 30, 0)), o.name, 16, colour(int(o.owner)))
	for g: Dictionary in b.panel.get("ghosts", []):
		var p := Vector3(g.x, game.land.height(g.x, g.z) + 2, g.z)
		if not cam.is_position_behind(p): _centred(font, cam.unproject_position(p), "?", 20, Color(EAST if game.side == 0 else WEST, 0.6))
	game.sign_at.clear()
	for id: int in b.unit_ids():
		if not b.cards.has(id) or not b.unit_flag(id, Battle.Flag.ALIVE): continue
		var c: Dictionary = b.cards[id]; var p := b.unit_pos(id)
		if cam.is_position_behind(p): continue
		if game.selected.has(id): _ring(p, maxf(3.5, float(c.size[0]) * 0.62) if c.cls != "infantry" else 7.0, Color(1, 0.92, 0.55, 0.9), 2.0)
		var at := cam.unproject_position(p + Vector3(0, float(c.size[2]) + 2.0, 0))
		if not view.has_point(at): continue
		var w := maxf(34.0, font.get_string_size(c.short, HORIZONTAL_ALIGNMENT_LEFT, -1, 12).x + 10.0); var r := Rect2(at - Vector2(w / 2, 24), Vector2(w, 17)); game.sign_at[id] = r
		_signs.draw_rect(r, Color(colour(int(c.side)).darkened(0.62), 0.8)); _signs.draw_rect(r, Color(1, 0.92, 0.55) if game.selected.has(id) else colour(int(c.side)), false, 1.0)
		_signs.draw_string(font, r.position + Vector2(5, 13), c.short, HORIZONTAL_ALIGNMENT_LEFT, -1, 12, Color.WHITE)
		_signs.draw_rect(Rect2(r.position + Vector2(0, 18), Vector2(w * b.unit_strength(id), 2.5)), Color(0.5, 0.9, 0.4).lerp(Color(1, 0.3, 0.2), 1.0 - b.unit_strength(id)))
		if b.unit_flag(id, Battle.Flag.SUPPRESSED): _signs.draw_circle(r.position + Vector2(w + 6, 8), 3.5, Color(1, 0.75, 0.2))
	for m: Dictionary in game.marks:
		var k: float = m.left / 1.5; var col := Color(1, 0.35, 0.25, k) if m.kind == "attack" else Color(0.5, 1, 0.5, k)
		_ring(Vector3(m.x, 0, m.z), 3.0 + 10.0 * (1.0 - k) * game.camera.distance / 300.0, col, 2.5)
	if game.box.size != Vector2.ZERO: _signs.draw_rect(game.box.abs(), Color(1, 0.92, 0.55, 0.12)); _signs.draw_rect(game.box.abs(), Color(1, 0.92, 0.55, 0.8), false, 1.0)

func _centred(font: Font, at: Vector2, text: String, size: int, col: Color) -> void:
	var p := at - Vector2(font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, size).x / 2, 0)
	_signs.draw_string_outline(font, p, text, HORIZONTAL_ALIGNMENT_LEFT, -1, size, 4, Color(0, 0, 0, 0.7)); _signs.draw_string(font, p, text, HORIZONTAL_ALIGNMENT_LEFT, -1, size, col)

func _spot(x: float, z: float) -> Vector2: return Vector2(x / game.land.half + 1, z / game.land.half + 1) * 0.5 * _map.size

func _draw_map() -> void:
	var b: Battle = game.battle
	_map.draw_rect(Rect2(Vector2.ZERO, _map.size), Color(0.8, 0.8, 0.7, 0.6), false, 1.0)
	if not b.ready_to_draw(): return
	for road: Array in game.land.info.roads:
		var pts := PackedVector2Array()
		for q: Array in road: pts.append(_spot(q[0], q[1]))
		if pts.size() > 1: _map.draw_polyline(pts, Color(0.75, 0.7, 0.55, 0.5), 1.0)
	for o: Dictionary in b.panel.get("objectives", []): _map.draw_arc(_spot(o.x, o.z), 6, 0, TAU, 16, colour(int(o.owner)), 2.0)
	for id: int in b.unit_ids():
		if b.cards.has(id) and b.unit_flag(id, Battle.Flag.ALIVE): var p := b.unit_pos(id); _map.draw_circle(_spot(p.x, p.z), 2.6, Color(1, 0.92, 0.55) if game.selected.has(id) else colour(int(b.cards[id].side)))
	# what the camera sees
	var eye := _spot(game.camera.global_position.x, game.camera.global_position.z); var aim := _spot(game.camera.target.x, game.camera.target.z); _map.draw_line(eye, aim, Color.WHITE, 1.0); _map.draw_circle(aim, 2, Color.WHITE)

func _map_input(e: InputEvent) -> void:
	var at := Vector2.INF
	if e is InputEventMouseButton and e.pressed and e.button_index == MOUSE_BUTTON_LEFT: at = e.position
	elif e is InputEventMouseMotion and e.button_mask & MOUSE_BUTTON_MASK_LEFT: at = e.position
	if at.is_finite(): var p: Vector2 = (at / _map.size * 2 - Vector2.ONE) * game.land.half; look.emit(p.x, p.y); _map.accept_event()
