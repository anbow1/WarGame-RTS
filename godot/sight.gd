class_name Sight extends Control
## What the crew sees drawn over its view: the cross, the range, where the gun points, loading and
## ammunition, height and speed, a drone's battery and signal, warnings and the keys.

const GREEN := Color("a8ffb0")
const WARN := Color("ffb45a")
const RED := Color("ff6a5a")
const NAMES := {"tank": "czołg", "heli": "śmigłowiec", "recon": "dron rozpoznawczy", "fpv": "dron uderzeniowy"}
const HELP := {
	"tank": "W S  jazda     A D  skręt     mysz  wieża     lewy przycisk  ogień     prawy, V  celownik     kółko  powiększenie     T  termowizja     R  dalmierz: śledź cel     1 2  pocisk     M  dym",
	"heli": "W S  naprzód, w tył (Shift: szybko)     A D  w bok     Spacja, Ctrl  wyżej, niżej     mysz  kierunek     lewy przycisk  ogień     prawy, V  celownik     T  termowizja     R  śledź cel     1 2 3  broń",
	"recon": "W S A D  lot (Shift: szybko)     Spacja, Ctrl  wyżej, niżej     mysz  kamera     kółko  powiększenie     T  termowizja     lewy przycisk  oznacz cel",
	"fpv": "W  naprzód (Shift: pełna prędkość)     S  wolno     A D  w bok     Spacja, Ctrl  wyżej, niżej     mysz  kierunek     T  termowizja     uderz w cel, by wybuchł",
}
const HELP_ALL := "J  ogień artylerii w to miejsce     N  samolot     P  pauza     H  ukryj klawisze     Enter, Esc  wróć do dowodzenia"

var crew: Crew
var help := true
var _font: Font
var _noise := RandomNumberGenerator.new()

func _ready() -> void: set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT); mouse_filter = Control.MOUSE_FILTER_IGNORE; _font = ThemeDB.fallback_font; texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS
func seated() -> void: help = true

func _text(at: Vector2, text: String, size_ := 15, col := GREEN, to_left := false) -> void:
	if to_left: at.x -= _font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, size_).x
	draw_string_outline(_font, at, text, HORIZONTAL_ALIGNMENT_LEFT, -1, size_, 4, Color(0, 0, 0, 0.7)); draw_string(_font, at, text, HORIZONTAL_ALIGNMENT_LEFT, -1, size_, col)
func _line(a: Vector2, b: Vector2, col := GREEN, w := 1.6) -> void: draw_line(a, b, Color(0, 0, 0, 0.5), w + 2.4, true); draw_line(a, b, col, w + 0.6, true)

func _draw() -> void:
	if not crew.on: return
	var d := crew.data; var c := size / 2
	if crew.flying(): _camera(d, c)
	if crew.last_words != "":
		draw_rect(Rect2(Vector2.ZERO, size), Color(0, 0, 0, 0.35)); Look.centred(self, c, crew.last_words, 34, WARN if crew.kind == "recon" else RED); return
	if d.is_empty(): return
	_targets(d); _cross(d, c); _heading(c)
	if d.note != "": Look.centred(self, c + Vector2(0, 118), d.note, 20, WARN if d.note not in ["GĄSIENICA ZERWANA", "BRAK PALIWA", "BRAK AMUNICJI", "BRAK RAKIET", "ZAKŁÓCANIE"] else RED)
	if crew.warmth() > 0: Look.centred(self, Vector2(c.x, 134), "TERMOWIZJA: ciepłe %s" % ("białe" if crew.warmth() == 1 else "czarne"), 13, GREEN)
	_machine(d)
	if crew.game.battle.speed == 0.0: Look.centred(self, c - Vector2(0, 90), "PAUZA", 26, Look.GOLD)
	if help: Look.centred(self, Vector2(c.x, size.y - 34), HELP[crew.kind], 13, Look.TEXT); Look.centred(self, Vector2(c.x, size.y - 14), HELP_ALL, 13, Look.SOFT)

func _cross(d: Dictionary, c: Vector2) -> void:
	var guided: bool = _guided(d); var col := GREEN if d.laid or crew.flying() else Color("e8ecdf")
	if crew.kind == "tank" or crew.kind == "heli":
		var r := 46.0 if crew.inside() else 20.0
		for q: Vector2 in [Vector2.LEFT, Vector2.RIGHT, Vector2.DOWN]: _line(c + q * 9, c + q * r, col)
		draw_circle(c, 1.8, col)
		if crew.view > 0: for i in [1, 2, 3]: _line(c + Vector2(-5, 14 * i), c + Vector2(5, 14 * i), Color(col, 0.7), 1.2)
		if guided: draw_arc(c, 60, 0, TAU, 48, Color(col, 0.8), 1.6, true)
		_loading(d, c)
	else:
		_line(c + Vector2(-16, 0), c + Vector2(-6, 0), col); _line(c + Vector2(6, 0), c + Vector2(16, 0), col); _line(c + Vector2(0, -16), c + Vector2(0, -6), col); _line(c + Vector2(0, 6), c + Vector2(0, 16), col)
	var far: String = "%d m" % int(d.range) if d.range > 0 else "niebo"
	_text(c + Vector2(66, 5), far, 17, col)
	# where the barrel points while the turret still turns
	if crew.kind == "tank" and not d.laid and crew.game.battle.has_unit(crew.id):
		var b: Battle = crew.game.battle; var a := b.unit_heading(crew.id) + b.unit_turret(crew.id); var cam: Camera3D = crew.game.camera; var p := cam.global_position + Vector3(sin(a) * cos(crew.pitch), sin(crew.pitch), cos(a) * cos(crew.pitch)) * 800.0
		if cam.is_position_behind(p): Look.centred(self, c + Vector2(0, -60), "WIEŻA SIĘ OBRACA", 14, Look.TEXT)
		else: var q := cam.unproject_position(p); q = q.clamp(Vector2(30, 30), size - Vector2(30, 30)); draw_arc(q, 9, 0, TAU, 24, Color.BLACK, 3.4, true); draw_arc(q, 9, 0, TAU, 24, Color.WHITE, 1.6, true)

func _guided(d: Dictionary) -> bool: return d.weapons.size() > int(d.weapon) and d.weapons[int(d.weapon)][2]

# A ring that closes while the gun is loaded.
func _loading(d: Dictionary, c: Vector2) -> void:
	if d.reload <= 0.05: return
	var k := clampf(1.0 - d.reload / maxf(0.1, d.reloadOf), 0, 1); draw_arc(c, 34, -PI / 2, -PI / 2 + TAU, 48, Color(0, 0, 0, 0.35), 4, true); draw_arc(c, 34, -PI / 2, -PI / 2 + TAU * k, 48, WARN, 2.4, true)
	if d.reloadOf >= 2.0: _text(c + Vector2(66, 26), "ładowanie %.1f s" % d.reload, 13, WARN)

# The unit under the cross by name, and a frame round the one followed.
func _targets(d: Dictionary) -> void:
	var b: Battle = crew.game.battle; var cam: Camera3D = crew.game.camera; var lock := int(d.lock); var under := int(d.under)
	if under >= 0 and b.cards.has(under): var own := b.is_mine(under, crew.game.side); Look.centred(self, size / 2 + Vector2(0, 78), b.cards[under].name, 14, Look.OWN if own else Look.FOE)
	# where a guided missile would go now
	if _guided(d) and int(d.aimed) > -2 and d.reload <= 0.05:
		Look.centred(self, size / 2 + Vector2(0, 98), "RAKIETA: %s" % ("w to miejsce" if int(d.aimed) < 0 or not b.cards.has(int(d.aimed)) else String(b.cards[int(d.aimed)].name)), 14, GREEN)
		if lock < 0: _frame(b, cam, int(d.aimed), GREEN)
	_frame(b, cam, lock, RED)

func _frame(b: Battle, cam: Camera3D, lock: int, col: Color) -> void:
	if lock < 0 or not b.has_unit(lock) or not b.cards.has(lock): return
	var p := b.unit_pos(lock) + Vector3(0, 1.2, 0)
	if cam.is_position_behind(p): return
	var q := cam.unproject_position(p); var r := clampf(cam.unproject_position(p + cam.global_basis.x * float(b.cards[lock].size[0]) * 0.6).distance_to(q), 16, 220)
	for s: Vector2 in [Vector2(-1, -1), Vector2(1, -1), Vector2(1, 1), Vector2(-1, 1)]: var k := q + s * r; _line(k, k - Vector2(s.x * r * 0.4, 0), col); _line(k, k - Vector2(0, s.y * r * 0.4), col)

# Which way one looks, as a strip of degrees, and which way the hull points.
func _heading(c: Vector2) -> void:
	var y := 96.0; var wide := 230.0; var deg := fposmod(180.0 - rad_to_deg(crew.yaw), 360.0)
	for i in range(-40, 41, 5):
		var at := snappedf(deg, 5.0) + i; var x := c.x + (at - deg) / 40.0 * wide
		if absf(x - c.x) > wide: continue
		var n := int(fposmod(at, 360.0)); var k := 1.0 - absf(x - c.x) / wide * 0.8; _line(Vector2(x, y), Vector2(x, y + (9 if n % 15 == 0 else 5)), Color(GREEN, k), 1.2)
		if n % 45 == 0: Look.centred(self, Vector2(x, y - 5), {0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW"}[n], 13, Color(GREEN, k))
	draw_colored_polygon(PackedVector2Array([Vector2(c.x, y + 12), Vector2(c.x - 5, y + 20), Vector2(c.x + 5, y + 20)]), GREEN)
	if crew.kind == "tank" and crew.game.battle.has_unit(crew.id):
		# the hull from above, with the turret looking up
		var turn: float = crew.yaw - crew.game.battle.unit_heading(crew.id); var p := Vector2(size.x - 60, size.y - 250); draw_set_transform(p, turn)
		draw_rect(Rect2(-11, -18, 22, 36), Color(0, 0, 0, 0.4)); draw_rect(Rect2(-11, -18, 22, 36), GREEN, false, 1.6); draw_line(Vector2(-6, -13), Vector2(6, -13), GREEN, 1.6); draw_set_transform(Vector2.ZERO)
		var gun: float = crew.yaw - crew.game.battle.unit_heading(crew.id) - crew.game.battle.unit_turret(crew.id); draw_circle(p, 6, GREEN); draw_line(p, p + Vector2.UP.rotated(gun) * 28, GREEN, 2.4, true)

func _bar(p: Vector2, text: String, k: float) -> void:
	_text(p, text, 13, Look.TEXT); draw_rect(Rect2(p + Vector2(78, -9), Vector2(110, 9)), Color(0, 0, 0, 0.5)); draw_rect(Rect2(p + Vector2(78, -9), Vector2(110 * clampf(k, 0, 1), 9)), Look.strength(k)); _text(p + Vector2(196, 0), "%d%%" % roundi(k * 100), 13, Look.TEXT)

# Bottom right: the machine, its state and weapons.
func _machine(d: Dictionary) -> void:
	var x := size.x - 250; var b: Battle = crew.game.battle; var rows: int = 3 + (2 if crew.flying() else (d.weapons.size() + (1 if crew.kind == "tank" else 0))); var y := size.y - 66.0 - rows * 20.0
	draw_rect(Rect2(x - 14, y - 22, 252, rows * 20 + 26), Color(0.04, 0.055, 0.047, 0.62)); _text(Vector2(x, y), String(d.name), 15, Look.GOLD); y += 20
	_text(Vector2(x, y), "%d km/h" % roundi(absf(d.speed) * 3.6), 15); if crew.kind != "tank": _text(Vector2(x + 100, y), "wysokość %d m" % roundi(d.alt), 15)
	y += 20
	if crew.flying(): _bar(Vector2(x, y), "Bateria", d.battery); y += 20; _bar(Vector2(x, y), "Sygnał", d.signal); y += 20; _text(Vector2(x, y), "do drużyny %d m" % _home(d), 13, Look.SOFT); return
	_bar(Vector2(x, y), "Stan", b.unit_strength(crew.id) if b.has_unit(crew.id) else 0.0); y += 20
	if crew.kind == "tank": _bar(Vector2(x, y), "Paliwo", d.fuel); y += 20
	for i in d.weapons.size():
		var w: Array = d.weapons[i]; var now: bool = i == int(d.weapon); _text(Vector2(x, y), "%d  %s" % [i + 1, w[0]], 14, (GREEN if now else Look.SOFT) if w[1] > 0 else RED); _text(Vector2(x + 224, y), str(int(w[1])), 14, (GREEN if now else Look.SOFT) if w[1] > 0 else RED, true); y += 20

func _home(d: Dictionary) -> int:
	var b: Battle = crew.game.battle; var s := int(d.squad)
	return int(b.unit_pos(s).distance_to(crew.game.camera.global_position)) if b.has_unit(s) else 0

# A drone's camera: the frame, and snow when the link is weak or jammed.
func _camera(d: Dictionary, c: Vector2) -> void:
	var f := Vector2(minf(size.x * 0.36, 520), minf(size.y * 0.33, 330))
	for s: Vector2 in [Vector2(-1, -1), Vector2(1, -1), Vector2(1, 1), Vector2(-1, 1)]: var k := c + s * f; _line(k, k - Vector2(s.x * 34, 0), Color(1, 1, 1, 0.7)); _line(k, k - Vector2(0, s.y * 34), Color(1, 1, 1, 0.7))
	var bad := 1.0 if crew.last_words != "" and crew.kind == "fpv" else 0.0
	if not d.is_empty(): bad = maxf(bad, 0.75 if d.jammed else clampf((0.16 - d.signal) / 0.16, 0.0, 0.8))
	if bad <= 0.0: return
	_noise.seed = Time.get_ticks_msec() / 40
	for i in int(170 * bad): var y := _noise.randf() * size.y; var x := _noise.randf() * size.x; draw_rect(Rect2(x, y, _noise.randf_range(20, 260), _noise.randf_range(1, 3)), Color(1, 1, 1, _noise.randf_range(0.08, 0.5) * bad))
	if bad > 0.9: draw_rect(Rect2(Vector2.ZERO, size), Color(0.1, 0.1, 0.1, 0.55))
