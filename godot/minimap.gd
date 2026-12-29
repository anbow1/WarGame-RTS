class_name Minimap extends Control
## The map from above: small in the corner, or over the whole screen (Tab), where units can be chosen and
## ordered. Left on the small one looks there; right orders; an order that waits for a place takes a left click.

var game: Node3D
var hand: Commander
var big := false
var relief: Texture2D
var _zoom := 1.0
var _mid := Vector2.ZERO
var _from := Vector2.INF
var _box := Rect2()
var _last := [0, Vector2.ZERO]

func _ready() -> void: clip_contents = true; texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS

## The ground as on a paper map: water blue, slopes shaded. Made once for a battle.
static func picture(land: Land) -> Texture2D:
	const N := 512; var im := Image.create_empty(N, N, false, Image.FORMAT_RGBA8); var c := land.half * 2.0 / N; var level := land.water_level()
	for j in N:
		var was := land.height(-land.half, (j + 0.5) * c - land.half)
		for i in N:
			var h := land.height((i + 0.5) * c - land.half, (j + 0.5) * c - land.half); var lift := clampf((h - was) * 0.09, -0.3, 0.3); was = h
			im.set_pixel(i, j, Color(0.2, 0.42, 0.62, 0.9) if h < level else (Color(1, 1, 0.9, lift * 0.7) if lift > 0 else Color(0, 0, 0, -lift)))
	im.generate_mipmaps(); return ImageTexture.create_from_image(im)

func _k() -> float: return minf(size.x, size.y) / (game.land.half * 2.0) * _zoom
func spot(x: float, z: float) -> Vector2: return size / 2 + (Vector2(x, z) - _mid) * _k()
func place(at: Vector2) -> Vector2: var h: float = game.land.half - 10.0; return (_mid + (at - size / 2) / _k()).clamp(Vector2(-h, -h), Vector2(h, h))

func _gui_input(e: InputEvent) -> void:
	accept_event()
	if e is InputEventMouseMotion:
		if big and e.button_mask & MOUSE_BUTTON_MASK_MIDDLE: _shift(e.relative)
		elif not big and hand.mode == "" and e.button_mask & MOUSE_BUTTON_MASK_LEFT: _look(e.position)
		elif big and _from.is_finite() and e.position.distance_to(_from) > 6: _box = Rect2(_from, e.position - _from)
		return
	if not e is InputEventMouseButton: return
	var at: Vector2 = e.position
	match e.button_index:
		MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN:
			if not big or not e.pressed: return
			var was := place(at); _zoom = clampf(_zoom * (1.25 if e.button_index == MOUSE_BUTTON_WHEEL_UP else 0.8), 1.0, 8.0); _mid += was - place(at); _shift(Vector2.ZERO)
		MOUSE_BUTTON_LEFT:
			if e.pressed and hand.mode != "": hand.point_on_map(place(at), e.shift_pressed)
			elif not big:
				if e.pressed: _look(at)
			elif e.pressed: _from = at
			elif _from.is_finite(): _choose(at, e.shift_pressed, e.double_click); _from = Vector2.INF; _box = Rect2()
		MOUSE_BUTTON_RIGHT:
			if not e.pressed: return
			if hand.mode != "": hand.leave()
			else: hand.order_on_map(place(at), e.shift_pressed, hand._twice(_last, at))

func _look(at: Vector2) -> void: var p := place(at); game.camera.look_at_place(Vector3(p.x, 0, p.y))
func _shift(by: Vector2) -> void: var free: float = game.land.half * (1.0 - 1.0 / _zoom); _mid = (_mid - by / _k()).clamp(Vector2(-free, -free), Vector2(free, free))

func _choose(at: Vector2, add: bool, _twice: bool) -> void:
	var b: Battle = game.battle; var found := []; var r := _box.abs() if _box.size != Vector2.ZERO else Rect2(at - Vector2(11, 9), Vector2(22, 18))
	for id: int in b.unit_ids(): if hand.mine(id) and b.unit_flag(id, Battle.Flag.ALIVE): var p := b.unit_pos(id); if r.has_point(spot(p.x, p.z)): found.append(id)
	if _box.size == Vector2.ZERO and found.size() > 1: found.sort_custom(func(m: int, n: int) -> bool: return _far(m, at) < _far(n, at)); found = [found[0]]
	if found.is_empty() and _box.size == Vector2.ZERO: _look(at); return
	hand.choose(found, add)
func _far(id: int, at: Vector2) -> float: var p: Vector3 = game.battle.unit_pos(id); return spot(p.x, p.z).distance_to(at)

func _line(way: Array, col: Color, w: float) -> void:
	var pts := PackedVector2Array()
	for q: Array in way: pts.append(spot(q[0], q[1]))
	if pts.size() > 1: draw_polyline(pts, col, w, big)

func _draw() -> void:
	var b: Battle = game.battle; var h: float = game.land.half
	draw_rect(Rect2(Vector2.ZERO, size), Color("0b0e0a")); draw_texture_rect(game.land.ground_picture, Rect2(spot(-h, -h), Vector2.ONE * h * 2 * _k()), false, Color(1.25, 1.25, 1.2)); draw_texture_rect(relief, Rect2(spot(-h, -h), Vector2.ONE * h * 2 * _k()), false)
	for road: Array in game.land.info.roads: _line(road, Color(0.85, 0.8, 0.62, 0.55), 1.6 if big else 1.0)
	var area: Rect2 = game.camera.area
	if area.has_area():
		var a := Rect2(spot(area.position.x, area.position.y), area.size * _k())
		for q: Rect2 in [Rect2(0, 0, size.x, a.position.y), Rect2(0, a.end.y, size.x, size.y - a.end.y), Rect2(0, a.position.y, a.position.x, a.size.y), Rect2(a.end.x, a.position.y, size.x - a.end.x, a.size.y)]: if q.size.x > 0 and q.size.y > 0: draw_rect(q, Color(0, 0, 0, 0.45))
		draw_rect(a, Color(1, 0.76, 0.35, 0.9), false, 1.5)
	if not b.ready_to_draw(): return
	var mission: Variant = b.panel.get("mission")
	if mission != null: for c: Dictionary in mission.columns: var col := Signs.column_colour(c); _line(c.way, Color(col, 0.7), 1.6); draw_arc(spot(c.x, c.z), maxf(4.0, c.r * _k()), 0, TAU, 24, col, 1.6, true)
	var lesson: Variant = game.lesson
	if lesson != null and lesson.mark != null: draw_arc(spot(lesson.mark.x, lesson.mark.z), maxf(6.0, lesson.mark.r * _k()), 0, TAU, 24, Look.GOLD, 2.0, true)
	var known := hand.chosen(); var kind: String = game.hud.signs.ranges()
	for o: Dictionary in b.panel.get("objectives", []):
		var col := Look.side(int(o.owner), game.side); draw_arc(spot(o.x, o.z), maxf(5.0, o.r * _k()), 0, TAU, 28, col, 1.6, true)
		if big: Look.centred(self, spot(o.x, o.z) - Vector2(0, maxf(5.0, o.r * _k()) + 6), o.name, 14, col)
	if big: for f: Dictionary in game.works.get("fields", []): _field(f.corners, Look.OWN if f.own else Look.FOE)
	for d: Dictionary in b.panel.get("depots", []):
		var col := Color("8b8780") if d.destroyed else (Color("6fe3b8") if int(d.side) == game.side else Color("ff7a6c")); var s := 16.0 if big else 9.0
		if Look.DRAWN.has(d.kind): draw_texture_rect(Look.icon(d.kind, col), Rect2(spot(d.x, d.z) - Vector2.ONE * s / 2, Vector2.ONE * s), false)
		else: draw_rect(Rect2(spot(d.x, d.z) - Vector2(3, 3), Vector2(6, 6)), col)
	if not known.is_empty():
		for p: Dictionary in known.paths: _line(p.way, Color(1, 0.47, 0.35, 0.8) if p.attack else Color(0.55, 1, 0.59, 0.7), 1.5)
		for r: Dictionary in known.ranges:
			if not b.has_unit(int(r.id)) or kind == "": continue
			var p := b.unit_pos(int(r.id))
			for far: float in ([r.direct] if kind == "direct" else [r.far, r.near]): if far > 0: draw_arc(spot(p.x, p.z), far * _k(), 0, TAU, 72, Color(0.5, 0.78, 1, 0.5), 1.2, true)
	for g: Dictionary in b.panel.get("ghosts", []):
		if g.age < 60: draw_circle(spot(g.x, g.z), 3.0 if big else 2.0, Color(Look.FOE, 0.5 * (1.0 - g.age / 60.0)))
	for id: int in b.unit_ids():
		if not b.cards.has(id) or not b.unit_flag(id, Battle.Flag.ALIVE): continue
		var p := b.unit_pos(id); var at := spot(p.x, p.z); var own := b.is_mine(id, game.side); var sel: bool = hand.selected.has(id)
		if big: draw_texture_rect(Look.symbol(b.cards[id].cls, own), Rect2(at - Vector2.ONE * 14, Vector2.ONE * 28), false)
		if big and sel: draw_rect(Rect2(at - Vector2(12, 9), Vector2(24, 18)), Color.WHITE, false, 2.0)
		if not big: draw_circle(at, 2.8, Color.WHITE if sel else Look.side(int(b.cards[id].side), game.side))
	for m: Dictionary in hand.marks: draw_arc(spot(m.x, m.z), 4 + 8 * (1.0 - m.left / 1.5), 0, TAU, 20, Signs.mark_colour(m.kind, m.left / 1.5), 2.0, true)
	var rally: Variant = b.panel.get("rally")
	if rally != null: draw_texture_rect(Look.icon("rally", Look.GOLD), Rect2(spot(rally[0], rally[1]) - Vector2(5, 14), Vector2(16, 16)), false)
	_view()
	if _box.size != Vector2.ZERO: draw_rect(_box.abs(), Color(0.59, 1, 0.63, 0.1)); draw_rect(_box.abs(), Color(0.59, 1, 0.63, 0.9), false, 1.0)
	draw_rect(Rect2(Vector2.ZERO, size), Color("3c4636"), false, 1.0)

func _field(corners: Array, col: Color) -> void:
	var pts := PackedVector2Array()
	for q: Array in corners: pts.append(spot(q[0], q[1]))
	draw_colored_polygon(pts, Color(col, 0.25)); pts.append(pts[0]); draw_polyline(pts, col, 1.2)

# What the camera sees.
func _view() -> void:
	var cam: RtsCamera = game.camera; var s := get_viewport().get_visible_rect().size; var pts := PackedVector2Array()
	for q: Vector2 in [Vector2.ZERO, Vector2(s.x, 0), s, Vector2(0, s.y)]:
		var o := cam.project_ray_origin(q); var d := cam.project_ray_normal(q); var far := cam.distance * 4.0; var t: float = minf(far, (o.y - cam.target.y) / -d.y) if d.y < -0.01 else far; var p := o + d * t; pts.append(spot(p.x, p.z))
	pts.append(pts[0]); draw_polyline(pts, Color(1, 1, 1, 0.75), 1.2, true)
