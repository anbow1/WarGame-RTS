class_name Signs extends Control
## What is drawn over the field: map symbols of the units, bases, places to take, ways, ranges, mines, and
## the order that waits under the cursor (src/rts/ui/overlay.ts).

var game: Node3D
var hand: Commander
## id -> where its symbol is on the screen
var at := {}
var _cam: RtsCamera
var _land: Land
var _b: Battle

func _ready() -> void: set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT); mouse_filter = Control.MOUSE_FILTER_IGNORE; texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS

static func mark_colour(kind: String, k: float) -> Color: return Color({"attack": "ff5a46", "strike": "ffb428", "drone": "5ae6ff", "run": "e6ff5a", "smoke": "dcdcdc", "rally": "ffe38a"}.get(kind, "78ff82"), k)

## Which ranges to show now: only while an order to fire is being given or fire was just switched.
func ranges() -> String:
	if hand.mode in ["fireMission", "fireSmoke", "fireLight"]: return "indirect"
	return "direct" if hand.mode == "attackMove" or Time.get_ticks_msec() < hand.ranges_until else ""

func ground(x: float, z: float) -> float: return maxf(_land.water_level(), _land.height(x, z))
func _on(p: Vector3) -> Vector2: return Vector2.INF if _cam.is_position_behind(p) else _cam.unproject_position(p)

# A line along places of the ground, broken where it passes behind the camera; `dash` in points, 0 for a full one.
func _way(places: Array, up: float, col: Color, width: float, dash := 0.0) -> void:
	var was := Vector2.INF; var carry := 0.0; var out := PackedVector2Array(); var view := Rect2(Vector2.ZERO, size).grow(400)
	for q: Vector2 in places:
		var p := _on(Vector3(q.x, ground(q.x, q.y) + up, q.y))
		if p.is_finite() and was.is_finite() and (view.has_point(p) or view.has_point(was)):
			if dash <= 0.0: out.append(was); out.append(p)
			else:
				var l := was.distance_to(p); var d := (p - was) / maxf(l, 0.001); var t := -carry
				while t < l:
					if t + dash > 0: out.append(was + d * maxf(0, t)); out.append(was + d * minf(l, t + dash))
					t += dash * 1.9
				carry = fposmod(l + carry, dash * 1.9)
		was = p
	if out.size() > 1: draw_multiline(out, col, width, true)

func _circle(x: float, z: float, r: float, n := 48) -> Array:
	var out := []
	for i in n + 1: var a := i * TAU / n; out.append(Vector2(x + cos(a) * r, z + sin(a) * r))
	return out
func _ring(x: float, z: float, r: float, col: Color, width := 1.4, dash := 0.0) -> void: _way(_circle(x, z, r, 64 if r > 300 else (36 if r > 20 else 18)), 1.0, col, width, dash)
func _corners(list: Array) -> Array: return (list + [list[0]]).map(func(q: Array) -> Vector2: return Vector2(q[0], q[1]))

func _draw() -> void:
	_b = game.battle; _cam = game.camera; _land = game.land
	if not _b.ready_to_draw(): return
	_ground_of_mission(); _places(); _bases(); _houses(); _fields(); _ghosts(); _orders(); _units(); _drones()
	for m: Dictionary in hand.marks:
		var k: float = m.left / 1.5; var p := _on(Vector3(m.x, ground(m.x, m.z), m.z))
		if p.is_finite(): draw_arc(p, 6 + (1.0 - k) * 20, 0, TAU, 28, mark_colour(m.kind, k), 2.0, true)
	var rally: Variant = _b.panel.get("rally")
	if rally != null:
		var p := _on(Vector3(rally[0], ground(rally[0], rally[1]), rally[1]))
		if p.is_finite(): draw_texture_rect(Look.icon("rally", Look.GOLD), Rect2(p - Vector2(7, 22), Vector2(24, 24)), false); Look.centred(self, p + Vector2(0, 14), "Zbiórka", 11, Look.GOLD)
	if hand.box.size != Vector2.ZERO: var r := hand.box.abs(); draw_rect(r, Color(0.59, 1, 0.63, 0.08)); draw_rect(r, Color(0.59, 1, 0.63, 0.9), false, 1.0)
	_front(); _cursor()

# The edge of a mission's ground, the ways of convoys, and what the lesson points at.
func _ground_of_mission() -> void:
	var a := _cam.area
	if a.has_area(): _way(_edge(a), 3.0, Color(1, 0.76, 0.35, 0.8), 2.0, 11.0)
	var m: Variant = _b.panel.get("mission")
	if m != null:
		for c: Dictionary in m.columns:
			var col := column_colour(c); _way(c.way.map(func(q: Array) -> Vector2: return Vector2(q[0], q[1])), 2.0, Color(col, 0.55), 2.0, 9.0); _ring(c.x, c.z, c.r, Color(col, 0.75), 2.0, 8.0)
			var p := _on(Vector3(c.x, ground(c.x, c.z) + 28, c.z))
			if p.is_finite(): var w := ThemeDB.fallback_font.get_string_size(c.label, HORIZONTAL_ALIGNMENT_LEFT, -1, 13).x + 16; draw_rect(Rect2(p - Vector2(w / 2, 42), Vector2(w, 21)), Color(0.04, 0.055, 0.047, 0.72)); Look.centred(self, p - Vector2(0, 27), c.label, 13, col)
	var l: Variant = game.lesson
	if l != null and l.mark != null:
		var k := 0.5 + 0.5 * sin(Time.get_ticks_msec() * 0.005); _ring(l.mark.x, l.mark.z, l.mark.r + k * 2.0, Color(1, 0.85, 0.3, 0.6 + 0.4 * k), 3.0)
		var p := _on(Vector3(l.mark.x, ground(l.mark.x, l.mark.z) + 6, l.mark.z)); if p.is_finite(): draw_texture_rect(Look.icon("down", Look.GOLD), Rect2(p - Vector2(15, 48 + 8 * k), Vector2(30, 30)), false)

static func column_colour(c: Dictionary) -> Color: return Color("ff9080") if c.foe else (Color("ffc85a") if c.detour else Color("80e0a8"))
static func _edge(a: Rect2) -> Array:
	var out := []; var c := [a.position, Vector2(a.end.x, a.position.y), a.end, Vector2(a.position.x, a.end.y), a.position]
	for i in 4: for k in 24: out.append((c[i] as Vector2).lerp(c[i + 1], k / 24.0))
	out.append(a.position); return out

func _places() -> void:
	var taken := []; var known := {}; var eye := _cam.global_position; var high := maxf(1.0, eye.y - ground(eye.x, eye.z)); var siege: Variant = _b.panel.get("siege")
	var list: Array = _b.panel.get("objectives", [])
	for i in list.size():
		var o: Dictionary = list[i]; var col := Look.side(int(o.owner), game.side); known[o.name] = true; _ring(o.x, o.z, o.r, Color(col, 0.5), 1.5)
		var p := _on(Vector3(o.x, _land.height(o.x, o.z) + 30, o.z))
		if not p.is_finite() or not Rect2(Vector2.ZERO, size).grow(60).has_point(p): continue
		var name_: String = o.name; var w := maxf(104.0, ThemeDB.fallback_font.get_string_size(name_, HORIZONTAL_ALIGNMENT_LEFT, -1, 13).x + 40); var r := Rect2(p - Vector2(w / 2, 30), Vector2(w, 28)); taken.append(r)
		draw_rect(r, Color(0.04, 0.055, 0.047, 0.72)); Look.centred(self, p - Vector2(0, 14), name_, 13, col)
		if siege != null and siege.defended.has(float(i)): draw_texture_rect(Look.icon("hq", Look.GOLD), Rect2(r.position + Vector2(4, 4), Vector2(12, 12)), false)
		if o.contested: draw_texture_rect(Look.icon("attack", Look.GOLD), Rect2(r.position + Vector2(w - 17, 3), Vector2(14, 14)), false)
		var c: float = o.control if game.side == 0 else -o.control; draw_rect(Rect2(p + Vector2(-46, -9), Vector2(92, 4)), Color(1, 1, 1, 0.15)); draw_rect(Rect2(p + Vector2(minf(0, c * 46), -9), Vector2(absf(c) * 46, 4)), Look.OWN if c >= 0 else Look.FOE)
	# other villages: a small name, not from too far
	var reach := clampf(high * 6.0, 900.0, 5200.0)
	for s: Dictionary in _land.info.settlements:
		if known.has(s.name): continue
		var q := Vector3(s.x, _land.height(s.x, s.z) + 30, s.z); var far := eye.distance_to(q); var p := _on(q)
		if far > reach or not p.is_finite(): continue
		var w := ThemeDB.fallback_font.get_string_size(s.name, HORIZONTAL_ALIGNMENT_LEFT, -1, 11).x + 12; var r := Rect2(p - Vector2(w / 2, 15), Vector2(w, 16))
		if taken.any(func(t: Rect2) -> bool: return t.intersects(r)): continue
		taken.append(r); var k := clampf((reach - far) / (reach * 0.25), 0, 1); draw_rect(r, Color(0.04, 0.055, 0.047, 0.5 * k)); draw_string(ThemeDB.fallback_font, r.position + Vector2(6, 12), s.name, HORIZONTAL_ALIGNMENT_LEFT, -1, 11, Color(0.91, 0.89, 0.82, 0.85 * k))

func _bases() -> void:
	for d: Dictionary in _b.panel.get("depots", []):
		if d.kind == "nest" and d.progress >= 1.0 or d.destroyed and d.kind not in ["hq", "ammo", "fuel"]: continue
		var p := _on(Vector3(d.x, d.y + 6, d.z))
		if not p.is_finite() or not Rect2(Vector2.ZERO, size).grow(40).has_point(p): continue
		var own: bool = int(d.side) == game.side; var col := Color("8b8780") if d.destroyed else (Color("6fe3b8") if own else Color("ff7a6c")); var r := 14.0 if d.kind == "hq" else 11.0; var c := p - Vector2(0, r + 6)
		draw_circle(c, r, Color(0.047, 0.078, 0.07, 0.82)); draw_arc(c, r, 0, TAU, 32, Color(1, 1, 1, 0.25) if d.progress < 1.0 else col, 2.2, true)
		if d.progress < 1.0: draw_arc(c, r, -PI / 2, -PI / 2 + TAU * d.progress, 32, Look.GOLD, 2.4, true)
		draw_texture_rect(Look.icon({"ammo": "rearm"}.get(d.kind, d.kind), col), Rect2(c - Vector2.ONE * r * 0.65, Vector2.ONE * r * 1.3), false)
		if not d.destroyed and d.hp < 0.995 and d.progress >= 1.0: _bar(c + Vector2(-14, r + 3), 28, d.hp)
		if _cam.distance < 1200 and d.label != "": Look.centred(self, c - Vector2(0, r + 4), d.label, 11, Color("d6f7ea") if own else Color("ffd6c4"))

func _bar(p: Vector2, w: float, k: float) -> void: draw_rect(Rect2(p, Vector2(w, 3.5)), Color(0, 0, 0, 0.65)); draw_rect(Rect2(p, Vector2(w * clampf(k, 0, 1), 3.5)), Look.strength(k))

func _houses() -> void:
	for g: Dictionary in _b.panel.get("garrisons", []):
		var p := _on(Vector3(g.x, g.y, g.z))
		if not p.is_finite(): continue
		var own: bool = int(g.side) == game.side; draw_line(p, p - Vector2(0, 17), Color("0c2a44") if own else Color("4a0b0b"), 2.0, true); draw_colored_polygon(PackedVector2Array([p - Vector2(0, 17), p + Vector2(15, -12.5), p - Vector2(0, 8)]), Color("5ab4ff") if own else Color("ff5a5a"))
		Look.marks(self, p + Vector2(18, -9), "%d/%d" % [int(g.count), int(g.cap)], 11, Color.WHITE)

func _fields() -> void:
	for f: Dictionary in game.works.get("fields", []): _field(f.corners, Color("8fd0ff") if f.own else Color("ff6a5a"), 0.75)
	for j: Dictionary in hand.chosen().get("jobs", []):
		if j.mine: _field(j.corners, Color("beffaa"), 0.6)
		else: _ring(j.x, j.z, 14.0, Color(0.745, 1, 0.667, 0.6), 1.4, 5)

func _field(corners: Array, col: Color, k: float) -> void:
	var pts := PackedVector2Array(); var mid := Vector2.ZERO
	for q: Array in corners:
		var p := _on(Vector3(q[0], ground(q[0], q[1]) + 0.8, q[1]))
		if not p.is_finite(): return
		pts.append(p); mid += Vector2(q[0], q[1]) / corners.size()
	if not Geometry2D.triangulate_polygon(pts).is_empty(): draw_colored_polygon(pts, Color(col, k * 0.12))
	_way(_corners(corners), 0.8, Color(col, k), 1.4, 5)
	if pts[0].distance_to(pts[1]) > 26: var p := _on(Vector3(mid.x, ground(mid.x, mid.y) + 0.8, mid.y)); draw_texture_rect(Look.icon("mine", col), Rect2(p - Vector2(8, 8), Vector2(16, 16)), false, Color(1, 1, 1, k))

func _ghosts() -> void:
	for g: Dictionary in _b.panel.get("ghosts", []):
		if g.age > 60: continue
		var p := _on(Vector3(g.x, _land.height(g.x, g.z) + 3, g.z))
		if not p.is_finite(): continue
		var k: float = 0.55 * (1.0 - g.age / 60.0); draw_texture_rect(Look.symbol(g.cls, false), Rect2(p - Vector2(17, 35), Vector2(34, 34)), false, Color(1, 1, 1, k)); draw_string(ThemeDB.fallback_font, p + Vector2(15, -20), "?", HORIZONTAL_ALIGNMENT_LEFT, -1, 13, Color(1, 0.7, 0.7, k + 0.2))

func _orders() -> void:
	var c := hand.chosen(); var kind := ranges()
	if c.is_empty(): return
	var told := {}
	for p: Dictionary in c.paths:
		# a group walks one way: one line
		var id := str(p.way.slice(1))
		if not told.has(id) and p.way.size() > 1: told[id] = true; _way(p.way.map(func(q: Array) -> Vector2: return Vector2(q[0], q[1])), 2.0, Color(1, 0.47, 0.35, 0.75) if p.attack else Color(0.55, 1, 0.59, 0.6), 1.6, 6)
		if int(p.foe) >= 0 and _b.has_unit(int(p.foe)) and _b.has_unit(int(p.id)):
			var a := _on(_b.unit_pos(int(p.id)) + Vector3.UP); var z := _on(_b.unit_pos(int(p.foe)) + Vector3.UP)
			if a.is_finite() and z.is_finite(): draw_line(a, z, Color(1, 0.31, 0.24, 0.8), 1.5, true)
	if kind != "":
		for r: Dictionary in c.ranges:
			if not _b.has_unit(int(r.id)): continue
			var p := _b.unit_pos(int(r.id)); var col := Color(0.5, 0.78, 1, 0.45)
			if kind == "indirect":
				if r.far > 0: _ring(p.x, p.z, r.far, col, 1.2, 7); if r.near > 0: _ring(p.x, p.z, r.near, col, 1.2, 7)
			elif r.direct > 0:
				_ring(p.x, p.z, r.direct, col, 1.2, 7)
				if r.aim != null: for s: float in [-PI / 6, PI / 6]: var a: float = r.aim + s; _way([Vector2(p.x, p.z), Vector2(p.x + sin(a) * r.direct * 0.5, p.z + cos(a) * r.direct * 0.5), Vector2(p.x + sin(a) * r.direct, p.z + cos(a) * r.direct)], 1.5, Color(col, 0.25), 1.0)
	for j: Dictionary in _b.panel.get("jammers", []):
		var id := int(j.id)
		if not _b.has_unit(id) or (hand.mine(id) and not hand.selected.has(id)): continue
		var p := _b.unit_pos(id); _ring(p.x, p.z, j.r, Color(0.84, 0.67, 1, 0.75 if j.on else 0.3) if hand.mine(id) else Color(1, 0.51, 0.78, 0.5), 1.4, 9)

func _units() -> void:
	at.clear(); var view := Rect2(Vector2.ZERO, size).grow(30); var k := 0.8 if _cam.distance < 400 else 1.0; var font := ThemeDB.fallback_font
	for id: int in _b.unit_ids():
		if not _b.cards.has(id) or not _b.unit_flag(id, Battle.Flag.ALIVE) or _b.unit_flag(id, Battle.Flag.SURRENDERED): continue
		if game.crew.on and id == game.crew.id: continue
		var c: Dictionary = _b.cards[id]; var p := _b.unit_pos(id); var own := _b.is_mine(id, game.side); var sel := hand.selected.has(id) or hand.looked == id
		if sel and _cam.distance < 900: _ring(p.x, p.z, maxf(3.5, float(c.size[0]) * 0.62) if c.cls != "infantry" else 7.0, Color(1, 1, 1, 0.75), 1.8)
		var foot := _on(p + Vector3.UP); var q := _on(p + Vector3(0, float(c.size[2]) + 2.0, 0))
		if not q.is_finite() or not view.has_point(q): continue
		q -= Vector2(0, 16 * k); var r := Rect2(q - Vector2(13, 9) * k, Vector2(26, 18) * k); at[id] = r
		draw_line(q + Vector2(0, 9 * k), foot, Color(0, 0, 0, 0.45), 1.0, true); draw_texture_rect(Look.symbol(c.cls, own), Rect2(q - Vector2.ONE * 17 * k * 26 / 24.4, Vector2.ONE * 34 * k * 26 / 24.4), false)
		if sel:
			if own: draw_rect(r.grow(1), Color.WHITE, false, 2.0)
			else: draw_polyline(PackedVector2Array([q + Vector2(0, -16) * k, q + Vector2(17, 0) * k, q + Vector2(0, 16) * k, q + Vector2(-17, 0) * k, q + Vector2(0, -16) * k]), Color.WHITE, 2.0, true)
		var s := _b.unit_strength(id)
		if own or s < 0.995: draw_rect(Rect2(q + Vector2(-13, 11 if own else 17) * k, Vector2(26 * k, 3)), Color(0, 0, 0, 0.6)); draw_rect(Rect2(q + Vector2(-13, 11 if own else 17) * k, Vector2(26 * k * s, 3)), Look.strength(s))
		if _b.unit_flag(id, Battle.Flag.DUG_IN): var t := q + Vector2(0, 21 * k); draw_polyline(PackedVector2Array([t + Vector2(-9, 0) * k, t + Vector2(-5, -4) * k, t + Vector2(5, -4) * k, t + Vector2(9, 0) * k]), Color("d9be6c"), 1.8, true)
		if own:
			var u := _b.own(id); var x := q + Vector2(16, 4) * k
			if not u.is_empty():
				if u.sign != "": Look.marks(self, x, u.sign, 11, Color("e8f4ff"))
				if int(u.group) >= 0: draw_rect(Rect2(q + Vector2(-2, -14 * k), Vector2(4, 3)), Look.GOLD)
				if int(u.rank) > 0: draw_texture_rect(Look.rank(int(u.rank)), Rect2(q + Vector2(-29, -7) * k, Vector2(14, 14) * k), false)
	for h: Dictionary in _b.panel.get("hauls", []): # supply trucks on their way in, and what they bring
		if at.has(int(h.id)) and h.sign != "": var q: Vector2 = at[int(h.id)].get_center() + Vector2(16, 4) * k; draw_string_outline(font, q, h.sign, HORIZONTAL_ALIGNMENT_LEFT, -1, 11, 4, Color(0, 0, 0, 0.7)); draw_string(font, q, h.sign, HORIZONTAL_ALIGNMENT_LEFT, -1, 11, Color("e8f4ff"))
	var under := hand.unit_at(hand.mouse) if not game.crew.on and not game.hud.over_panel() and _cam.distance < 4000 else -1
	if under >= 0 and at.has(under): draw_string_outline(font, at[under].position + Vector2(0, -8), _b.cards[under].name, HORIZONTAL_ALIGNMENT_LEFT, -1, 12, 4, Color(0, 0, 0, 0.8)); draw_string(font, at[under].position + Vector2(0, -8), _b.cards[under].name, HORIZONTAL_ALIGNMENT_LEFT, -1, 12, Color.WHITE)

func _drones() -> void:
	var known := {}
	for d: Dictionary in _b.panel.get("drones", []): known[int(d.id)] = d
	for id: int in _b.drone_ids():
		var i := _b.drone_info(id)
		if i.z == 1 or (game.crew.on and id == game.crew.id): continue
		var p := _b.drone_pos(id); var own: bool = i.y == game.side; var q := _on(p); var d: Dictionary = known.get(id, {})
		if own and d.get("sight", 0) > 0: _ring(p.x, p.z, d.sight, Color(0.43, 0.92, 1, 0.35), 1.2, 5)
		if not q.is_finite(): continue
		draw_texture_rect(Look.icon("drone-fpv" if i.x in [1, 3] else "drone-recon", Color("6eebff") if own else Look.FOE), Rect2(q - Vector2(8, 8), Vector2(16, 16)), false)
		if d.get("jammed", false): Look.marks(self, q + Vector2(10, 4), "zakłócany", 11, Color("ffb070"))

func _front() -> void:
	if hand.front.is_empty(): return
	var a: Vector3 = hand.front[0]; var b: Vector3 = hand.front[1]; var col := Color(0.9, 1, 0.35, 0.95) if hand.run else Color(0.59, 1, 0.63, 0.95); var n := hand.selected.size()
	_way([Vector2(a.x, a.z), Vector2(a.x, a.z).lerp(Vector2(b.x, b.z), 0.5), Vector2(b.x, b.z)], 2.0, col, 2.0)
	for i in n: var p := a.lerp(b, (i + 0.5) / n); var q := _on(Vector3(p.x, ground(p.x, p.z) + 2, p.z)); if q.is_finite(): draw_circle(q, 3.5, col)
	# they face to the left of the line
	var d := Vector2(b.x - a.x, b.z - a.z); var face := Vector2(d.y, -d.x).normalized() * maxf(30.0, d.length() * 0.25); var mid := (a + b) / 2; var m := _on(Vector3(mid.x, ground(mid.x, mid.z) + 2, mid.z)); var e := Vector2(mid.x, mid.z) + face; var tip := _on(Vector3(e.x, ground(e.x, e.y) + 2, e.y))
	if m.is_finite() and tip.is_finite(): draw_line(m, tip, col, 2.0, true); var w := (m - tip).normalized() * 12; draw_colored_polygon(PackedVector2Array([tip, tip + w.rotated(0.45), tip + w.rotated(-0.45)]), col)

## The order under the cursor: its name, the mines or the building it would make, the house it would fill.
func _cursor() -> void:
	var p := hand.mouse; var a: Variant = hand.aim
	if game.hud.over_panel(): return
	if hand.mode == "":
		if a != null and a.text != "": var c := Color("96ffa0") if a.ok else Color("ffb070"); draw_arc(p, 12, 0, TAU, 28, c, 1.6, true); _say(p, a.text, c)
		return
	var col := Color("ff9070") if hand.mode in ["attackMove", "fireMission", "airstrike", "airstrike2", "droneFpv"] else Color("9dffd8")
	if a != null:
		col = Color("beffaa") if a.ok else Color("ff6e5a")
		if not a.corners.is_empty(): _field(a.corners, col, 0.9)
		elif a.r > 0: _ring(a.x, a.z, a.r, col, 1.8, 0.0 if hand.mode == "build" else 5.0)
	draw_arc(p, 12, 0, TAU, 28, col, 1.6, true); draw_line(p - Vector2(17, 0), p - Vector2(7, 0), col, 1.6); draw_line(p + Vector2(7, 0), p + Vector2(17, 0), col, 1.6); draw_line(p - Vector2(0, 17), p - Vector2(0, 7), col, 1.6); draw_line(p + Vector2(0, 7), p + Vector2(0, 17), col, 1.6)
	var text: String = Commander.SAYS.get(hand.mode, "")
	if a != null and a.text != "": text = a.text if text == "" else "%s: %s" % [text, a.text]
	_say(p, text, col)

func _say(p: Vector2, text: String, col: Color) -> void:
	if text == "": return
	var font := ThemeDB.fallback_font; draw_string_outline(font, p + Vector2(18, -10), text, HORIZONTAL_ALIGNMENT_LEFT, -1, 13, 4, Color(0, 0, 0, 0.8)); draw_string(font, p + Vector2(18, -10), text, HORIZONTAL_ALIGNMENT_LEFT, -1, 13, col)
