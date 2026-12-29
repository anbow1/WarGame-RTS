class_name Effects extends Node3D
## What the fight looks like: flashes, tracers, explosions, smoke, burning wrecks, screens, trails of rockets.
## The recipes are those of the browser version (src/rts/render/effects.ts); the marks they leave on the
## ground are in marks.gd, the sounds in sounds.gd.

## a round of blast size s leaves a crater this wide
static func crater_width(s: float) -> float: return minf(26.0, 2.0 + s * 3.1)

const SMALL_SEEN := 1500.0
const LIGHTS := 12
## tracers of the west and of the east
const TRACER := [Color(1.0, 0.35, 0.2), Color(0.45, 1.0, 0.35)]

class Fire:
	var at: Vector3
	var until := 0.0
	var big := false
	var scale := 1.0
	## grey smoke without flames
	var smoulder := false
	var debt := 0.0

var battle: Battle
var land: Land
var units: Units
var marks: Marks
var eye := Vector3.ZERO
var last_shot := Vector3.ZERO
## how many puffs, sparks and clods an effect gets
var amount := 1.0
## how wet the ground is (weather.gd)
var wet := 0.0
var smoke := Puffs.new()
var fire := Puffs.new()
var fires: Array[Fire] = []
var screens: Array = []
var flares: Array = []
## every kind of event seen so far, for the tests
var seen := {}
var _shells: MultiMeshInstance3D
var _trail := {}
var _lights: Array[OmniLight3D] = []
var _light := 0
var _fade := PackedFloat32Array()

func _ready() -> void:
	var n := FastNoiseLite.new(); n.seed = 7; n.noise_type = FastNoiseLite.TYPE_PERLIN; n.frequency = 0.022; n.fractal_octaves = 4
	var im := n.get_seamless_image(256, 256); im.convert(Image.FORMAT_L8); im.generate_mipmaps(); var noise := ImageTexture.create_from_image(im); var ground := land.height_picture
	smoke.setup("smoke", 14000, noise, ground); fire.setup("fire", 8000, noise, ground); add_child(smoke); add_child(fire); fire.sorting_offset = 50.0; smoke.sorting_offset = 20.0
	var streak := BoxMesh.new(); streak.size = Vector3(0.12, 0.12, 1)
	var m := StandardMaterial3D.new(); m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED; m.vertex_color_use_as_albedo = true; streak.material = m
	var mm := MultiMesh.new(); mm.transform_format = MultiMesh.TRANSFORM_3D; mm.use_colors = true; mm.mesh = streak; mm.instance_count = 512; mm.visible_instance_count = 0
	_shells = MultiMeshInstance3D.new(); _shells.multimesh = mm; _shells.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; _shells.custom_aabb = smoke.custom_aabb; add_child(_shells)
	for i in LIGHTS: var l := OmniLight3D.new(); l.light_color = Color(1, 0.66, 0.32); l.visible = false; add_child(l); _lights.append(l); _fade.append(1.0)

static func rnd(s: float) -> float: return randf_range(-s, s)
static func flung(s: float, up0: float, up1: float) -> Vector3: return Vector3(rnd(s), randf_range(up0, up1), rnd(s))

func _flash(x: Vector3, reach: float, power: float, fade: float) -> void:
	if eye.distance_to(x) > 1600.0: return
	var l := _lights[_light]; l.position = x; l.omni_range = reach; l.light_energy = power; l.visible = true; _fade[_light] = power / fade; _light = (_light + 1) % LIGHTS

# ---------------------------------------------------------------- pieces
## Fireball, sparks and a dark core of smoke: flames thrown out in a dome, sparks falling back, soot rising.
func core(x: Vector3, k: float) -> void:
	for i in roundi((16 * k + 6) * amount):
		var a := randf() * TAU; var e := randf() * 1.2; var v := 3.0 + randf() * 10.0 * k; var s := (2.5 * k + 1.0) * randf_range(0.7, 1.2)
		fire.put(x + Vector3(0, s * 0.45, 0), Vector3(cos(a) * cos(e) * v, sin(e) * v + 2, sin(a) * cos(e) * v), randf_range(0.25, 0.6), s, s * 1.6, Color(1, randf_range(0.5, 0.64), 0.16, 0.8))
	for i in roundi(14 * k * amount):
		var a := randf() * TAU; var v := randf_range(14, 50); fire.put(x, Vector3(cos(a) * v, randf_range(6, 26), sin(a) * v), randf_range(0.5, 1.2), 0.12, 0, Color(1, 0.8, 0.45), -14, 0, 0, Puffs.SPARK, 0.035)
	if smoke.full(): return
	for i in roundi(11 * k * amount):
		var c := randf_range(0.16, 0.26); var s := (2.2 * k + 1.0) * randf_range(0.6, 1.3)
		smoke.put(x + Vector3(rnd(1.5 * k), s * 0.4 + randf() * 2 * k, rnd(1.5 * k)), flung(2.5 * k, 2, 6), randf_range(4, 9), s, 1.4 * k, Color(c, c * 0.95, c * 0.9, 0.5), 1.1, 0.8, 0.6)

## Clods of earth, or splinters of a wreck, thrown up in arcs.
func debris(x: Vector3, n: float, up: float, out: float, dark: bool) -> void:
	if smoke.full(): return
	var c := Color(0.1, 0.1, 0.1) if dark else Color(0.3, 0.24, 0.18)
	for i in roundi(n * amount):
		var a := randf() * TAU; var o := out * randf_range(0.3, 1.0)
		smoke.put(x + Vector3(0, 0.3, 0), Vector3(cos(a) * o, up * randf_range(0.5, 1.2), sin(a) * o), randf_range(1.2, 2.6), randf_range(0.25, 0.7), 0, c, -16, 0, 0, Puffs.CLOD)

## A wide, low haze that hangs over the place of a heavy hit for 20 to 30 s.
func _haze(x: Vector3, size: float) -> void:
	if size < 2.5 or smoke.full(): return
	var s := minf(size, 8.0); var r := 5.0 + s * 2.0; var life := 18.0 + minf(10.0, s * 1.5)
	for i in roundi((3 + s * 1.2) * amount):
		var a := randf() * TAU; var d := sqrt(randf()) * r * 0.5
		smoke.put(x + Vector3(cos(a) * d, r * 0.24 + randf() * 3, sin(a) * d), Vector3(0.5 + rnd(0.4), randf_range(0.15, 0.45), 0.3 + rnd(0.4)), life * randf_range(0.75, 1.0), r * 0.6, r * 0.05, Color(0.66, 0.61, 0.52, 0.11), 0.01, 0.6)

func burn(x: Vector3, seconds: float, big: bool, k := 1.0, smoulder := false) -> Fire:
	var f := Fire.new(); f.at = x; f.until = smoke.clock + seconds; f.big = big; f.scale = k; f.smoulder = smoulder; fires.append(f); return f

## Dust behind each row of wheels or belts, taller and longer-lived with speed.
func dust(x: Vector3, back: Vector3, speed: float, width: float, road: bool) -> void:
	if smoke.full(): return
	var k := clampf((speed - 3.0) / 14.0, 0, 1); var side := Vector3(-back.z, 0, back.x); var c := Color(0.72, 0.64, 0.5) if road else Color(0.66, 0.58, 0.45)
	c.a = (0.2 + 0.18 * k) * (1.0 if road else 0.7)
	for s: float in [-1.0, 1.0]:
		smoke.put(x + side * s * width * 0.42 + Vector3(rnd(0.8), 0.4, rnd(0.8)), back * 1.2 + side * s * (0.6 + 1.6 * k) + Vector3(rnd(1.2), (0.4 + 1.4 * k) * randf_range(0.6, 1.4), rnd(1.2)), (4.0 + 5.0 * k) * randf_range(0.8, 1.2), (2.2 + 2.3 * k) * randf_range(0.8, 1.2), 1.4 + 1.6 * k, c, 0.08, 0.7)

## How hard a rotor blows on the ground from this high, 0..1.
static func blowing(high: float) -> float: return 1.0 - smoothstep(6.0, 45.0, high)

## Under a low helicopter a ring of dust, grass or spray runs outwards. `r.dust`: seconds of blowing not yet drawn.
func downwash(x: Vector3, k: float, r: Vehicles.Ride) -> void:
	seen["downwash"] = int(seen.get("downwash", 0)) + 1
	var gap := 0.03 / amount; var n := mini(int(r.dust / gap), 10); r.dust -= n * gap
	if n >= 10: r.dust = 0.0
	if smoke.full() or eye.distance_to(x) > SMALL_SEEN: return
	for i in n:
		var a := randf() * TAU; var out := Vector3(cos(a), 0, sin(a)); var p := x + out * randf_range(5.0, 11.0 + 6.0 * k); p.y = land.height(p.x, p.z); var v := (7.0 + 13.0 * k) * randf_range(0.7, 1.2)
		if p.y < land.water_level() + 0.2:
			# rings of spray, white where it is torn off the water
			p.y = land.water_level() + 0.3; smoke.put(p, out * v * 1.1 + Vector3(0, randf_range(0.5, 2.5) * k, 0), randf_range(1.0, 2.2), 1.6 + 1.4 * k, 3.4, Color(0.88, 0.92, 0.94, 0.42 * k), -2.0, 0.3)
			if i % 2 == 0: smoke.put(p, out * v + Vector3(0, randf_range(1, 4), 0), 0.9, 0.09, 0, Color(0.9, 0.94, 0.96), -9.0, 0, 0, Puffs.CLOD)
			continue
		if land.forest.wood(p.x, p.z) > 0.5: continue
		var road := land.road_kind(p.x, p.z); var damp := clampf(wet * 1.3, 0.0, 1.0); var bare := 0.0 if road == 2 else (1.0 if road == 1 else 0.75)
		if bare * (1.0 - damp) > 0.05: smoke.put(p + Vector3(0, 1.0 + k, 0), out * v + Vector3(0, randf_range(0.8, 3.6) * k, 0), randf_range(2.5, 5.0), 2.2 + 2.0 * k, 3.2 + 2.6 * k, Color(0.74, 0.66, 0.52, 0.50 * k * bare * (1.0 - damp)), 0.35, 0.5)
		elif damp > 0.05: smoke.put(p + Vector3(0, 0.7, 0), out * v + Vector3(0, randf_range(0.3, 2.0), 0), randf_range(0.8, 1.8), 1.4, 3.0, Color(0.80, 0.84, 0.87, 0.28 * k * damp), -1.0, 0.3)
		# torn grass and bits of straw
		if road == 0 and i % 3 == 0: var c := Color(0.42, 0.45, 0.18) if randf() < 0.5 else Color(0.62, 0.53, 0.28); smoke.put(p + Vector3(0, 0.3, 0), out * v * randf_range(0.5, 0.9) + Vector3(0, randf_range(1.5, 5.0) * k, 0), randf_range(1.0, 2.2), 0.05, 0, c, -4.0, 0.3, 0, Puffs.CLOD)

# ---------------------------------------------------------------- events
func event(e: Dictionary) -> void:
	seen[e.t] = int(seen.get(e.t, 0)) + 1
	var x := Vector3(e.get("x", 0), e.get("y", 0), e.get("z", 0))
	match e.t:
		"shot": last_shot = x; _shot(e, x)
		"tracer":
			if eye.distance_to(x) > SMALL_SEEN * 1.6: return
			var way := Vector3(e.tx, e.ty, e.tz) - x; var d := way.length()
			if d > 1.0: fire.put(x, way / d * 850.0, d / 850.0, 0.07, 0, TRACER[1 if int(e.side) == 1 else 0], 0, 0, 0, Puffs.STREAK, 0.016, float(e.get("delay", 0.0)))
		"hit": _hit(x, e.pen)
		"impact": _impact(x, float(e.size), e.water)
		"bomb": _bomb(x)
		"aps":
			fire.put(x, Vector3.ZERO, 0.15, 3, 6, Color(1, 0.95, 0.7)); _flash(x, 30, 8, 0.15)
			for i in 5: smoke.put(x + flung(1, -1, 1), flung(4, 1, 3), 1.8, 1.2, 3, Color(0.25, 0.25, 0.25, 0.6), 0.3, 0.5)
			for i in 9: fire.put(x, flung(16, 0, 10), randf_range(0.2, 0.4), 0.12, 0, Color(1, 0.85, 0.5), -6, 0, 0, Puffs.SPARK, 0.04)
		"smoke":
			for i in 26 if e.big else 16:
				smoke.put(x + Vector3(rnd(3), 1.5, rnd(3)), flung(14, 2, 10), randf_range(3, 5), 6, 6, Color(0.93, 0.93, 0.9, 0.6), 0.2, 0.5)
				if i % 2: fire.put(x + Vector3(0, 1.5, 0), flung(14, 5, 14), randf_range(0.6, 1.3), 0.14, 0, Color(1, 0.95, 0.8), -9, 0, 0, Puffs.SPARK, 0.05)
			if e.big: fire.put(x + Vector3(0, 1, 0), Vector3.ZERO, 0.25, 8, 10, Color(1, 0.9, 0.7, 0.8))
		"cloud": screens.append({"at": x, "r": float(e.r), "born": smoke.clock, "life": float(e.life), "bloom": float(e.bloom), "debt": 0.0})
		"flare": flares.append({"at": x + Vector3(0, e.height, 0), "sink": float(e.sink), "until": smoke.clock + float(e.life), "low": x.y + 20.0, "debt": 0.0})
		"death":
			var card: Dictionary = battle.cards.get(int(e.unitId), {})
			# vehicles.gd lets a helicopter fall first
			if card.get("cls", "infantry") not in ["infantry", "heli"]: x.y = land.height(x.x, x.z); death(x, e.catastrophic)
		"houseDown":
			land.village.collapse(e)
			if not e.get("old", false): _fall(x, e.height)
		"bridgeDamaged", "bridgeDestroyed":
			var gone: bool = e.t == "bridgeDestroyed"; land.village.bridge_state(int(e.index), "destroyed" if gone else "damaged")
			if e.get("old", false): return
			x.y = maxf(land.height(x.x, x.z), land.water_level()) + 4.0
			_pall(x, 26 if gone else 9, 7.0, 6.0); debris(x, 40 if gone else 14, 14, 9, false)
			if gone:
				for i in 24: smoke.put(Vector3(x.x + rnd(9), land.water_level(), x.z + rnd(9)), flung(3, 8, 22), 1.8, 3, 3, Color(0.85, 0.9, 0.92, 0.7), -9)
		"depotDestroyed": _depot(x, e.kind)

func _shot(e: Dictionary, x: Vector3) -> void:
	var kind: String = e.kind; var foot: bool = battle.cards.get(int(e.unitId), {}).get("cls", "") == "infantry"
	units.vehicles.kick(int(e.unitId), kind); var far := eye.distance_to(x)
	if kind == "smallarms":
		if far > SMALL_SEEN: return
		fire.put(x, Vector3.ZERO, 0.08, 1.2, 0, Color(1, 0.7, 0.3, 0.8)); return
	var dir := Vector3.UP; var m: Variant = null if foot else units.vehicles.muzzle(int(e.unitId))
	if m != null: x = m[0]; dir = m[1]
	match kind:
		"gun", "howitzer", "autocannon", "aagun", "mortar":
			var k: float = {"gun": 1.0, "howitzer": 1.3, "mortar": 0.6}.get(kind, 0.32); var big := k > 0.5
			_flash(x + dir * 1.5, 80 * k, 9 * k, 0.2 if big else 0.1)
			# a tongue of fire out of the barrel, smaller ones to the sides of a muzzle brake
			for i in 5 if big else 2: fire.put(x + dir * i * 0.7 * k, dir * (8.0 + i * 8.0) * k, 0.12 + 0.02 * i, (3.8 - i * 0.6) * k, 7 * k, Color(1, 0.72, 0.36))
			if kind in ["gun", "howitzer"]:
				var side := dir.cross(Vector3.UP).normalized()
				for s: float in [-1.0, 1.0]: fire.put(x, side * s * 16.0, 0.1, 2.0 * k, 8, Color(1, 0.7, 0.35, 0.8))
			for i in roundi((12 if big else 2) * amount): smoke.put(x + dir * randf() * 2.0, dir * randf_range(4, 24) * k + flung(3.0 * k, 0, 2), randf_range(2.2, 4.0) if big else 1.6, 2.6 * k + 0.6, 3.0 * k + 0.6, Color(0.68, 0.66, 0.61, 0.42 if big else 0.28), 0.3, 0.8)
			if big and x.y < land.height(x.x, x.z) + 6.0:
				# the blast raises the dust in front of the gun
				var g := Vector3(x.x, land.height(x.x, x.z) + 0.4, x.z)
				for i in roundi(12 * k * amount): smoke.put(g + Vector3(rnd(4), 0, rnd(4)), flung(10, 0.3, 1.6), randf_range(2.2, 4.0), 3.2, 3.2, Color(0.56, 0.5, 0.4, 0.32), 0, 0.7)
		"mlrs":
			var back := Vector3(-dir.x, 0.0, -dir.z); _flash(x, 95, 9, 0.4); fire.put(x, dir * 6, 0.22, 7, 26, Color(1, 0.78, 0.35))
			for i in 6: fire.put(x + dir * i * 2.0, dir * (18.0 + i * 5.0), 0.4, 3.5, 3, Color(1, 0.65, 0.25, 0.95))
			for i in 16: smoke.put(x + dir * i * 1.6 + flung(1, -1, 1), dir * (10.0 + i * 1.8) + flung(2.5, -1, 1), randf_range(4.5, 6), 4, 5, Color(0.8, 0.78, 0.74, 0.55), 0.4, 0.8)
			for i in 12: smoke.put(Vector3(x.x, land.height(x.x, x.z) + 0.6, x.z) + Vector3(rnd(3), 0, rnd(3)), back * randf_range(6, 18) + flung(6, 0.5, 2), 3.5, 4.5, 5, Color(0.6, 0.55, 0.46, 0.45), 0, 0.8)
		_:
			# a missile leaves with a flash forward and a cloud behind the man or the launcher
			if m == null: dir = Vector3(sin(battle.unit_heading(int(e.unitId))), 0.1, cos(battle.unit_heading(int(e.unitId)))) if battle.has_unit(int(e.unitId)) else Vector3.UP
			_flash(x, 34, 5, 0.12); fire.put(x, dir * 8, 0.1, 2.6, 14, Color(1, 0.7, 0.35))
			for i in 9: smoke.put(x, -dir * randf_range(4, 16) + flung(2, 0, 1.5), randf_range(1.8, 3.2), 1.6, 2.6, Color(0.75, 0.73, 0.68, 0.45), 0.2, 0.8)

func _hit(x: Vector3, pen: bool) -> void:
	if not pen and eye.distance_to(x) > SMALL_SEEN * 1.6: return
	for i in 22 if pen else 12: fire.put(x, flung(20, 0, 13), randf_range(0.25, 0.6), 0.1, 0, Color(1, 0.75, 0.4), -10, 0, 0, Puffs.SPARK, 0.03)
	fire.put(x, Vector3.ZERO, 0.1, 1.4, 8, Color(1, 0.85, 0.6))
	if not pen: smoke.put(x, Vector3.UP, 1.5, 1.0, 1.6, Color(0.45, 0.43, 0.4, 0.4), 0.2, 0.6); return
	_flash(x + Vector3(0, 2, 0), 40, 6, 0.35); fire.put(x, Vector3.ZERO, 0.3, 5, 9, Color(1, 0.55, 0.2)); core(x, 0.4)
	for i in 5: smoke.put(x, flung(2, 1, 3), 3.5, 2.6, 2.6, Color(0.15, 0.14, 0.13, 0.65), 0.5, 0.7)

func _impact(x: Vector3, size: float, water: bool) -> void:
	if size < 0.8 and eye.distance_to(x) > SMALL_SEEN * 1.6: return
	if water:
		# a column of water, then the spray that falls back
		for i in roundi(8 + size * 14): smoke.put(x + Vector3(rnd(1), 0, rnd(1)), Vector3(rnd(2), randf_range(6, 8 + 17 * size), rnd(2)), randf_range(1.2, 2.0), 1.4 * size + 0.8, 2.2, Color(0.88, 0.92, 0.94, 0.75), -13)
		for i in roundi(10 * size): smoke.put(x, flung(5 * size, 4, 12 * size), 1.6, 0.35, 0.2, Color(0.9, 0.94, 0.96), -16, 0, 0, Puffs.CLOD)
		return
	for i in roundi((6 + size * 10) * maxf(0.6, amount)):
		smoke.put(x + Vector3(rnd(1), 0, rnd(1)), Vector3(rnd(4) * size, 5 + randf() * 14 * size, rnd(4) * size), randf_range(1.6, 2.8), 2.2 * size + 0.8, 3 * size, Color(0.36, 0.3, 0.22, 0.75), -2, 0.3)
	if size <= 0.5: return
	if size >= 0.8: land.village.blast(x.x, x.z, 2.0 + size * 2.0)
	_flash(x + Vector3(0, 3, 0), 28 + 32 * size, 5 + 2 * size, 0.35 + 0.12 * size); fire.put(x + Vector3(0, 1, 0), Vector3.ZERO, 0.18, 4 * size, 15, Color(1, 0.6, 0.25))
	core(x + Vector3(0, 0.6, 0), minf(2.5, size * 0.7)); debris(x, 10 + size * 12, 14 + size * 6, 4 + size * 3, false); marks.crater(x, crater_width(size)); _haze(x, size)

func _bomb(x: Vector3) -> void:
	land.village.blast(x.x, x.z, 18.0); _flash(x + Vector3(0, 10, 0), 190, 14, 0.9); fire.put(x + Vector3(0, 4, 0), Vector3.ZERO, 0.5, 26, 40, Color(1, 0.55, 0.2)); core(x + Vector3(0, 2, 0), 3.0); debris(x, 60, 30, 16, false); marks.crater(x, crater_width(8))
	for i in 16: fire.put(x + Vector3(rnd(5), 3, rnd(5)), flung(14, 0, 18), 0.7, 7, 6, Color(1, 0.45, 0.12, 0.9))
	for i in roundi(34 * amount): smoke.put(x + Vector3(rnd(6), 2, rnd(6)), flung(12, 6, 26), randf_range(4, 8), 9, 7, Color(0.36, 0.32, 0.27, 0.7), -1, 0.5)
	_haze(x, 8)

## A vehicle, or a building of a base, blows up and burns.
func death(x: Vector3, bad: bool) -> void:
	_flash(x + Vector3(0, 5, 0), 130 if bad else 70, 12 if bad else 8, 0.9 if bad else 0.6); fire.put(x + Vector3(0, 2, 0), Vector3.ZERO, 0.45, 18 if bad else 9, 20, Color(1, 0.55, 0.2)); core(x + Vector3(0, 1.5, 0), 2.5 if bad else 1.0)
	debris(x + Vector3(0, 1, 0), 60 if bad else 16, 22 if bad else 12, 16 if bad else 7, true); marks.scorch(x, 11 if bad else 7)
	for i in 26 if bad else 10: fire.put(x + Vector3(rnd(2), 2, rnd(2)), flung(10, 5, 19), 0.8, 4, 3, Color(1, 0.5, 0.15, 0.9))
	for i in 14: smoke.put(x + Vector3(rnd(3), 2, rnd(3)), flung(5, 4, 10), randf_range(4, 6.5), 7, 5, Color(0.18, 0.17, 0.16, 0.65), 0.5, 0.7)
	burn(x, 150 if bad else 70, bad)

func _depot(x: Vector3, kind: String) -> void:
	x.y = land.height(x.x, x.z)
	if kind not in ["fuel", "ammo"]: death(x, kind in ["hq", "supply"]); return
	_bomb(x); marks.scorch(x, 20)
	if kind == "fuel": burn(x - Vector3(2.5, 0, 0), 300, true, 2.2); burn(x + Vector3(2.5, 0, 0), 300, true, 2.0)
	else: burn(x, 45, true, 1.3)

func _pall(x: Vector3, n: int, r: float, h: float) -> void:
	for i in roundi(n * amount):
		var a := randf() * TAU; var o := sqrt(randf()) * r; var c := randf_range(0.5, 0.64); var v := randf_range(5, 14)
		smoke.put(x + Vector3(cos(a) * o, randf() * h * 0.6, sin(a) * o), Vector3(cos(a) * v, rnd(1.5) + 0.5, sin(a) * v), randf_range(7, 16), randf_range(4, 8) + r * 0.2, randf_range(1.1, 2.1), Color(c, c * 0.95, c * 0.86, 0.55), 0.35, 0.8, 0.3)

## A house comes down: dust rolls out from under it, then the ruin smoulders for a while.
func _fall(x: Vector3, height: float) -> void:
	_pall(x, 26, 6.0, height); debris(x + Vector3(0, height * 0.4, 0), 26, 9, 10, false)
	burn(x + Vector3(rnd(2.5), 0, rnd(2.5)), randf_range(90, 150), true, 1.0, true)
	if randf() < 0.5: burn(x + Vector3(rnd(3), 0, rnd(3)), randf_range(40, 70), false)

# ---------------------------------------------------------------- every frame
## `dt` is time of the battle: nothing moves while it is paused.
func update(dt: float) -> void:
	smoke.update(dt); fire.update(dt)
	for i in LIGHTS:
		var l := _lights[i]
		if l.visible: l.light_energy -= _fade[i] * maxf(dt, 0.0); l.visible = l.light_energy > 0.0
	_rounds()
	if dt <= 0.0: return
	fires = fires.filter(func(f: Fire) -> bool: return f.until > smoke.clock)
	for f in fires: _burning(f, dt)
	for id: int in battle.unit_ids():
		if battle.unit_flag(id, Battle.Flag.BURNING) and battle.unit_flag(id, Battle.Flag.ALIVE):
			var p := battle.unit_pos(id)
			if randf() < dt * 5.0: smoke.put(p + Vector3(rnd(0.5), 2.2, rnd(0.5)), flung(0.8, 2, 3), 7, 1.8, 1.4, Color(0.1, 0.1, 0.1, 0.6), 3, 0.8, 0.6)
			if randf() < dt * 7.0: fire.put(p + Vector3(rnd(0.7), 1.8, rnd(0.7)), Vector3(0, 2.2, 0), 0.5, 1.2, 0.5, Color(1, 0.5, 0.15, 0.9))
	for id: int in battle.drone_ids():
		if battle.drone_info(id).z == 1 and randf() < dt * 26.0: var p := battle.drone_pos(id); _falling(p, 1.0)
	for id: int in battle.jet_ids():
		if battle.jet_shot_down(id): for i in 2: _falling(battle.jet_pos(id) + flung(2, -2, 2), 2.6)
	_screens(dt)

## Smoke and flames behind a helicopter going down.
func trailing(p: Vector3, dt: float) -> void: if randf() < dt * 30.0: _falling(p + Vector3(rnd(1), 2, rnd(1)), 1.6)

func _falling(p: Vector3, k: float) -> void:
	fire.put(p, flung(1.5, -1.5, 1.5), 0.3, 2.2 * k, 1.5, Color(1, 0.5, 0.15, 0.9)); smoke.put(p, flung(1.2, 0.5, 1.5), 2.6 * k, 2.0 * k, 2.2, Color(0.2, 0.19, 0.18, 0.6), 0.4, 0.4)

func _burning(f: Fire, dt: float) -> void:
	var k := f.scale; var fuel := k > 1.5; var left := minf(1.0, (f.until - smoke.clock) / 25.0)
	f.debt += dt * (7.0 if f.big else 4.0) * minf(2.0, k) * (0.35 + 0.65 * left) * lerpf(0.6, 1.0, amount)
	while f.debt > 1.0:
		f.debt -= 1.0; var c := 0.34 if f.smoulder else (0.055 if fuel else randf_range(0.1, 0.17))
		smoke.put(f.at + Vector3(rnd(0.7 * k), 2 * minf(1.5, k), rnd(0.7 * k)), flung(1.2, 4, 8) * Vector3(1, 1.5 if fuel else 1.0, 1), randf_range(13, 21) * (1.4 if fuel else 1.0), randf_range(2.2, 3.4) * k, (1.7 if f.big else 1.2) * minf(1.5, k) * randf_range(0.7, 1.3), Color(c, c * 0.97, c * 0.93, (0.7 if fuel else (0.32 if f.smoulder else 0.55)) * randf_range(0.75, 1.15)), (4.6 if f.big else 3.4) * minf(1.6, k) * randf_range(0.75, 1.25), 1.0, 0.35 if fuel else 0.75)
	if f.smoulder: return
	for i in 2: if randf() < dt * (9.0 if f.big else 4.0) * minf(2.0, k) * left: fire.put(f.at + Vector3(rnd(0.9 * k), 1.2, rnd(0.9 * k)), Vector3(rnd(0.3), 2.8 * minf(1.8, k), rnd(0.3)), randf_range(0.45, 0.8), 1.9 * k, 0.5 * k, Color(1, 0.45, 0.12, 0.9), 2.0)

func _screens(dt: float) -> void:
	screens = screens.filter(func(s: Dictionary) -> bool: return smoke.clock < s.born + s.life)
	for s: Dictionary in screens:
		var age: float = smoke.clock - s.born; var r: float = s.r * minf(1.0, 0.25 + age / s.bloom) * minf(1.0, (s.life - age) / 10.0)
		if r < 2.0: continue
		s.debt += dt * r * 1.6
		while s.debt > 1.0:
			s.debt -= 1.0; var a := randf() * TAU; var d := sqrt(randf()) * r * 0.85; var c := randf_range(0.82, 0.92)
			smoke.put(s.at + Vector3(cos(a) * d, 1 + randf() * r * 0.6, sin(a) * d), flung(0.8, 0.2, 0.6), randf_range(7, 10), r * 0.8, r * 0.08, Color(c, c, c * 0.98, 0.55), 0.05, 0.1)
	flares = flares.filter(func(f: Dictionary) -> bool: return smoke.clock < f.until)
	for f: Dictionary in flares:
		f.at.y = maxf(f.low, f.at.y - f.sink * dt); fire.put(f.at, Vector3.ZERO, 0.09, 8, 0, Color(1, 0.97, 0.85)); fire.put(f.at, Vector3.ZERO, 0.09, 26, 0, Color(1, 0.9, 0.7, 0.35))
		if randf() < dt * 5.0: smoke.put(f.at + Vector3(0, 2, 0), flung(0.4, 0.4, 0.8), 7, 1.6, 1.1, Color(0.9, 0.9, 0.88, 0.35), 0.05, 0.8)

# Shells and rockets now in the air, and the trails of the rockets.
func _rounds() -> void:
	var mm := _shells.multimesh; var n := 0; var now := {}
	for id: int in battle.shell_ids():
		var p := battle.shell_pos(id)
		if battle.shell_is_rocket(id):
			now[id] = p
			if _trail.has(id): now[id] = _smoke_way(_trail[id], p)
		if n >= mm.instance_count: continue
		var v := battle.shell_velocity(id); var l := v.length()
		if l < 1: continue
		# never thinner than a point of the screen
		var z := v / l; var x := (Vector3.UP if absf(z.y) < 0.98 else Vector3.RIGHT).cross(z).normalized(); var w := maxf(1.2, eye.distance_to(p) * 0.009)
		mm.set_instance_transform(n, Transform3D(Basis(x * w, z.cross(x) * w, z * clampf(l * 0.02, 2.0, 16.0)), p)); mm.set_instance_color(n, battle.shell_tone(id) * 7.0); n += 1
	mm.visible_instance_count = n; _trail = now

# Puffs along the way flown since the last one; returns where that is.
func _smoke_way(from: Vector3, to: Vector3) -> Vector3:
	var way := to - from; var d := way.length(); var step := 3.5 if amount >= 1.0 else 7.0
	if d < step: return from
	var n := mini(12, int(d / step)); step = maxf(step, d / 12.0) if d / step > 12.0 else step; var dir := way / d
	for i in n: smoke.put(from + dir * step * (i + 1), flung(0.2, 0.05, 0.25), randf_range(6, 10), 0.9, 1.1, Color(0.92, 0.92, 0.9, 0.45), 0.02, 0.8)
	fire.put(to, Vector3.ZERO, 0.06, 1.6, 0, Color(1, 0.75, 0.4)); return from + dir * step * n
