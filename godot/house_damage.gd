class_name HouseDamage extends Node3D
## Houses under fire: holes and soot on those that still stand, and the fall of those that do not. A house
## comes apart into pieces of its own walls and roof, which drop, tip over and sink into the rubble that the
## rules laid out (src/rts/map/ruinLayout.ts); splinters are thrown out on the side of the blow.
## Where the shells went in comes from src/rts/map/houseHits.ts. ruin.gdshader draws it all.

const HOLES := 10
const SHARDS := 384
## share of g: a house does not drop freely, it breaks its way down
const DROP := 7.4

class House:
	var index := 0
	var mesh: Mesh
	## of the drawn mesh
	var place: Transform3D
	## its own metres to the world, without stretch
	var turn: Transform3D
	var box: AABB
	var tall := 8.0
	var node: MeshInstance3D
	var looks: Array[ShaderMaterial] = []
	## place in its own metres and radius
	var holes: Array[Vector4] = []
	var hp := 1.0
	var smoke: Effects.Fire

class Chunk:
	var node: MeshInstance3D
	var mid: Vector3
	var from: Transform3D
	var speed: Vector3
	var spin: Vector3
	var wait := 0.0
	var size := 1.0
	var floor_ := 0.0
	var down := -1.0
	var at: Vector3
	var turned := Vector3.ZERO

class Fall:
	var house: House
	var chunks: Array[Chunk] = []
	var walls: MeshInstance3D
	var age := 0.0
	## when most of it reaches the ground
	var lands := 1.0
	var landed := false
	## the heaps, pushed up as the walls come down, and how deep they wait
	var spill: Array[Node3D] = []
	var deep := 1.6

class Shard:
	var at: Vector3
	var speed: Vector3
	var spin: Vector3
	var turned: Vector3
	var size: Vector3
	var until := 0.0

var village: Village
var land: Land
var effects: Effects
## 0.45 on the weakest graphics to 1
var amount := 1.0
var hurt := {}             # building -> House
var falls: Array[Fall] = []
var _shape := {}           # mesh -> TriangleMesh
var _shards: MultiMeshInstance3D
var _bits: Array = []      # Shard or null for each instance
var _next := 0
var _flying := 0
var _clock := 0.0

static func rnd(s: float) -> float: return randf_range(-s, s)

# ---------------------------------------------------------------- a house taken out of the crowd
func _take(index: int) -> House:
	if hurt.has(index): return hurt[index]
	var at := village.lift(index)
	if at.is_empty(): return null
	var h := House.new(); h.index = index; h.mesh = at[0].mesh; h.place = at[2]
	var b := h.place.basis; h.turn = Transform3D(b.orthonormalized(), h.place.origin); h.box = h.mesh.get_aabb(); var k := b.get_scale().abs(); h.box = AABB(h.box.position * k, h.box.size * k); h.tall = maxf(2.5, h.box.end.y)
	h.node = MeshInstance3D.new(); h.node.mesh = h.mesh; h.node.transform = h.place; add_child(h.node)
	for i in h.mesh.get_surface_count():
		var m := _look(h.mesh.surface_get_material(i), h.tall); h.looks.append(m); h.node.set_surface_override_material(i, m)
	_as(h.node, h, Vector4(0, 0, 0, 0)); hurt[index] = h; return h

static func _look(src: Material, tall: float) -> ShaderMaterial:
	var m := ShaderMaterial.new(); m.shader = load("res://ruin.gdshader"); m.set_shader_parameter("tall", tall)
	var s := src as StandardMaterial3D
	# the paint as it is when dry: the shader darkens it in the rain
	if s: m.set_shader_parameter("tint", s.get_meta("dry")[0] if s.has_meta("dry") else s.albedo_color); m.set_shader_parameter("picture", s.albedo_texture)
	return m

static func _as(n: MeshInstance3D, h: House, piece: Vector4) -> void:
	# left out of the bounced light: working it out anew for every moving piece is costly, and that pass cannot read the values below
	n.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
	n.set_instance_shader_parameter("piece_i", piece); n.set_instance_shader_parameter("seed_i", Vector2(h.place.origin.x, h.place.origin.z))

func _show_holes(h: House) -> void:
	var list := PackedVector4Array(h.holes); list.resize(HOLES)
	for m in h.looks: m.set_shader_parameter("holes", list); m.set_shader_parameter("hole_count", h.holes.size()); m.set_shader_parameter("worn", 1.0 - h.hp)

## The place on the walls or the roof nearest to where the shell burst, in the house's own metres.
func _on_wall(h: House, world: Vector3) -> Vector3:
	var p := h.turn.affine_inverse() * world; var mid := h.box.get_center()
	p.y = clampf(p.y, 1.0, h.box.end.y * 0.92)
	var out := Vector3(p.x - mid.x, 0, p.z - mid.z)
	if out.length() < 0.3: out = Vector3(rnd(1), 0, rnd(1)) + Vector3(0.01, 0, 0)
	var aim := Vector3(mid.x, minf(p.y, h.box.end.y * 0.6), mid.z); var from := Vector3(mid.x, p.y, mid.z) + out.normalized() * h.box.size.length()
	if not _shape.has(h.mesh): _shape[h.mesh] = h.mesh.generate_triangle_mesh()
	var shape: TriangleMesh = _shape[h.mesh]; var k := h.place.basis.get_scale()
	# towards the middle past the point of the burst: walls first, and the roof from above
	var hit := shape.intersect_ray(from / k, ((aim - from) / k).normalized()) if shape else {}
	if hit.is_empty() and shape: hit = shape.intersect_ray(Vector3(p.x, h.box.end.y + 2.0, p.z) / k, Vector3.DOWN)
	return hit.position * k if not hit.is_empty() else Vector3(clampf(p.x, h.box.position.x, h.box.end.x), p.y, clampf(p.z, h.box.position.z, h.box.end.z))

## Radius (m) of the hole a blast of this size makes in a wall.
static func hole_size(size: float) -> float: return 0.3 if size < 0.65 else clampf(0.35 + size * 0.42, 0.5, 2.6)

func _pierce(h: House, p: Vector3, r: float) -> void:
	r = minf(r, h.tall * 0.3)
	for i in h.holes.size():
		# another shell into the same place widens the hole
		var o := h.holes[i]
		if Vector3(o.x, o.y, o.z).distance_to(p) < maxf(o.w, r) * 1.1: h.holes[i] = Vector4(o.x, o.y, o.z, minf(sqrt(o.w * o.w + r * r * 0.5), h.tall * 0.34)); return
	if h.holes.size() >= HOLES:
		var least := 0
		for i in h.holes.size(): if h.holes[i].w < h.holes[least].w: least = i
		h.holes.remove_at(least)
	h.holes.append(Vector4(p.x, p.y, p.z, r))

# ---------------------------------------------------------------- struck, but standing
func wound(e: Dictionary) -> void:
	var h := _take(int(e.index))
	if h == null: return
	var old: bool = e.get("old", false); h.hp = float(e.hp); var hits: Array = e.hits
	if hits.is_empty() and (old or h.holes.is_empty()):
		# where it was struck is not known (a loaded game): the same places every time
		var dice := RandomNumberGenerator.new(); dice.seed = int(e.index) * 7919
		for i in ceili((1.0 - h.hp) * 5.0):
			var a := dice.randf() * TAU; var far := h.box.size.length(); var p := h.box.get_center() + Vector3(cos(a) * far, 0, sin(a) * far); p.y = h.tall * dice.randf_range(0.25, 0.8)
			_pierce(h, _on_wall(h, h.turn * p), dice.randf_range(0.5, 1.1))
	for q: Array in hits:
		var size := float(q[3]); var p := _on_wall(h, Vector3(q[0], q[1], q[2])); _pierce(h, p, hole_size(size))
		if old: continue
		var x := h.turn * p; var out := (x - h.turn * h.box.get_center()) * Vector3(1, 0, 1); out = out.normalized() if out.length() > 0.1 else Vector3.RIGHT
		_burst(x, out, size)
	_show_holes(h)
	# a badly hit house smokes from its largest hole, and burns when it is nearly gone
	if h.hp < 0.62 and not h.holes.is_empty():
		var most := h.holes[0]
		for o in h.holes: if o.w > most.w: most = o
		if h.smoke == null or h.smoke.until < effects.smoke.clock + 20.0:
			h.smoke = effects.burn(h.turn * Vector3(most.x, most.y - 1.0, most.z), randf_range(60, 110), h.hp < 0.3, 0.55 if h.hp > 0.3 else 0.75, h.hp > 0.42)

## Bricks, dust and a lick of fire out of a wall that was just struck.
func _burst(x: Vector3, out: Vector3, size: float) -> void:
	var k := clampf(size, 0.3, 3.0)
	for i in roundi((3 + 5 * k) * amount):
		var c := randf_range(0.46, 0.6); effects.smoke.put(x + out * 0.4, out * randf_range(2, 7) * k + Effects.flung(1.5 * k, -0.5, 2.0), randf_range(2.0, 4.5), 1.0 + k, 1.6 + k * 0.5, Color(c, c * 0.93, c * 0.84, 0.55), 0.1, 0.5, 0.3)
	if size >= 0.65:
		for i in roundi(4 * k * amount): effects.fire.put(x - out * 0.5, out * randf_range(3, 9) + Effects.flung(1.2, 0, 3), randf_range(0.2, 0.45), 1.0 + 0.8 * k, 3.0, Color(1, 0.55, 0.18, 0.9))
	throw(x + out * 0.3, out, roundi((2 + 7 * k) * amount), 3.0 + 3.0 * k, 0.8)

# ---------------------------------------------------------------- the fall
func collapse(e: Dictionary) -> void:
	var h := _take(int(e.index))
	if h == null: return
	var old: bool = e.get("old", false); hurt.erase(h.index); h.hp = 0.0; h.node.queue_free(); h.node = null
	if h.smoke: h.smoke.until = 0.0
	if e.has("hit"): _pierce(h, _on_wall(h, Vector3(e.hit[0], e.hit[1], e.hit[2])), hole_size(float(e.hit[3])))
	_show_holes(h)
	var walls := _part(h, Vector4(0, 0, 0, 1)); var spill := village.rubble(e)
	if old: return
	var f := Fall.new(); f.house = h; f.walls = walls; f.spill = spill; _break_up(f, e); falls.append(f)
	f.deep = clampf(h.tall * 0.3, 1.6, 5.0)
	for n in spill: n.position.y = -f.deep; (n as GeometryInstance3D).gi_mode = GeometryInstance3D.GI_MODE_DISABLED

func _part(h: House, piece: Vector4) -> MeshInstance3D:
	var n := MeshInstance3D.new(); n.mesh = h.mesh; n.transform = h.place; add_child(n)
	for i in h.looks.size(): n.set_surface_override_material(i, h.looks[i])
	_as(n, h, piece); return n

func _break_up(f: Fall, e: Dictionary) -> void:
	var h := f.house; var b := h.box; var size := clampf(h.tall * 0.3, 2.4, 4.6) / lerpf(0.75, 1.0, amount)
	var n := Vector3i(clampi(roundi(b.size.x / size), 2, 5), clampi(roundi(h.tall / size), 2, 5), clampi(roundi(b.size.z / size), 2, 5))
	var low := Vector3(b.position.x, 0, b.position.z); var part := Vector3(b.size.x, h.tall, b.size.z) / Vector3(n)
	for m in h.looks: m.set_shader_parameter("low", low); m.set_shader_parameter("chunk", part); m.set_shader_parameter("chunks", Vector3(n))
	# the blow came from here; without one the house gives way in the middle
	var from := (h.turn.affine_inverse() * Vector3(e.hit[0], e.hit[1], e.hit[2]) - b.get_center()) * Vector3(1, 0, 1) if e.has("hit") else Vector3.ZERO
	var side := from.normalized() if from.length() > 0.5 else Vector3.ZERO; var block := h.tall > 11.0; var ground := land.height(h.place.origin.x, h.place.origin.z)
	for i in n.x: for j in n.y: for k in n.z:
		# nothing but air inside, below the roof
		if i > 0 and i < n.x - 1 and k > 0 and k < n.z - 1 and j < n.y - 1: continue
		var c := Chunk.new(); var mid := low + (Vector3(i, j, k) + Vector3(0.5, 0.5, 0.5)) * part
		c.node = _part(h, Vector4(i, j, k, 2)); c.from = h.place; c.mid = h.turn * mid; c.at = c.mid; c.size = part.length() * 0.5
		var out := (mid - b.get_center()) * Vector3(1, 0, 1); var rim := clampf(out.length() / (b.size.length() * 0.35), 0, 1); out = out.normalized() if out.length() > 0.2 else Vector3.ZERO
		var near := clampf(out.dot(side), 0, 1) if side != Vector3.ZERO else 0.5; var high := float(j) / maxf(1.0, n.y - 1)
		if block:
			# a block sinks as a whole, storey after storey, leaning to the side that was struck
			c.wait = 0.10 * (1.0 - near) + 0.16 * j + randf() * 0.08; c.speed = h.turn.basis * (side * high * 1.3 + out * rim * 0.5) + Vector3(rnd(0.3), 0, rnd(0.3))
		else:
			# the wall that was struck is blown out, the roof falls in, the rest follows
			c.wait = 0.34 * (1.0 - near) + 0.12 * high + randf() * 0.12; c.speed = h.turn.basis * (out * (near * rim * randf_range(2.0, 4.5) - 0.7 * high) + Vector3(0, near * randf_range(0.0, 2.6), 0)) + Vector3(rnd(0.4), 0, rnd(0.4))
		var tip := (h.turn.basis * Vector3.UP.cross(out if near > 0.3 else -out)); c.spin = tip * randf_range(0.25, 0.9) * (0.45 if block else 1.0) * (0.4 + rim) + Vector3(rnd(0.3), rnd(0.2), rnd(0.3))
		c.floor_ = ground + minf(1.6, h.tall * 0.12) * randf_range(0.2, 1.0); f.chunks.append(c)
	f.lands = 0.25 + sqrt(2.0 * h.tall * 0.55 / DROP)
	# the blast that did it: fire inside, bricks out of the side that was struck
	var x := h.turn * (b.get_center() * Vector3(1, 0, 1) + Vector3(0, h.tall * 0.4, 0)); var away := h.turn.basis * side
	effects._flash(x + away * b.size.length() * 0.3, 26.0 + h.tall * 2.0, 7.0, 0.5)
	for i in roundi((12 + h.tall) * amount):
		# through the windows on every side
		var a := randf() * TAU; var o := Vector3(cos(a), 0, sin(a)); var p := h.turn * (b.get_center() * Vector3(1, 0, 1) + o * Vector3(b.size.x, 0, b.size.z) * 0.5 + Vector3(0, randf_range(0.2, 0.8) * h.tall, 0))
		var w := h.turn.basis * o; effects.fire.put(p, w * randf_range(3, 9) + Vector3(0, randf_range(0, 3), 0), randf_range(0.22, 0.5), randf_range(1.2, 2.4), 3.5, Color(1, randf_range(0.45, 0.62), 0.16, 0.85), 0, 0, 0, Puffs.PUFF, 0.0, randf() * 0.12)
		var c := randf_range(0.42, 0.56); effects.smoke.put(p, w * randf_range(4, 10) + Vector3(0, randf_range(-1, 2), 0), randf_range(3, 6), 1.8, 3.0, Color(c, c * 0.94, c * 0.85, 0.5), -0.2, 0.7, 0.3)
	throw(x, away if away.length() > 0.1 else Vector3.ZERO, roundi((26 + h.tall * 2.0) * amount), 11.0, b.size.length() * 0.3)

## Dust that rolls out over the ground when the mass comes down: further along open ground than against the next house.
func _roll(f: Fall) -> void:
	var h := f.house; var mid := h.turn * (h.box.get_center() * Vector3(1, 0, 1)); mid.y = land.height(mid.x, mid.z); var k := clampf(h.tall / 9.0, 0.6, 2.4); var n := roundi((22 + 16 * k) * amount)
	for i in n:
		var a := (i + randf()) * TAU / n; var o := Vector3(cos(a), 0, sin(a)); var r := absf((h.turn.basis.inverse() * o).x) * h.box.size.x * 0.5 + absf((h.turn.basis.inverse() * o).z) * h.box.size.z * 0.5
		var free := village.open_way(mid + o * (r + 1.0), o, 16.0) / 16.0; var c := randf_range(0.5, 0.64); var p := mid + o * r * 0.8
		effects.smoke.put(p + Vector3(0, randf_range(0.5, 1.8), 0), o * (4.0 + 11.0 * free) * randf_range(0.7, 1.2) * sqrt(k) + Vector3(0, randf_range(0.0, 0.8) + (1.0 - free) * 2.5, 0), randf_range(7, 13), 2.0 + 1.2 * k, randf_range(1.6, 2.6), Color(c, c * 0.95, c * 0.86, 0.6), 0.1, 0.7, 0.3)
	effects._pall(mid, roundi(12 + 10 * k), h.box.size.length() * 0.25, h.tall)
	for i in roundi(8 * k * amount):
		var c := randf_range(0.48, 0.6); effects.smoke.put(mid + Vector3(rnd(h.box.size.x * 0.3), 1.5, rnd(h.box.size.z * 0.3)), Effects.flung(1.6, 3, 7) * sqrt(k), randf_range(8, 15), 3.0 + 1.5 * k, 2.0, Color(c, c * 0.95, c * 0.87, 0.5), 0.5, 0.6, 0.3)
	throw(mid + Vector3(0, 1.0, 0), Vector3.ZERO, roundi(14 * k * amount), 6.0, h.box.size.length() * 0.35)
	effects.burn(mid + Vector3(rnd(2.5), 0, rnd(2.5)), randf_range(90, 150), true, 1.0, true)
	if randf() < 0.5: effects.burn(mid + Vector3(rnd(3), 0, rnd(3)), randf_range(40, 70), false)

# ---------------------------------------------------------------- splinters
## Bricks, plaster and laths thrown out from about x, towards `out` or to all sides.
func throw(x: Vector3, out: Vector3, n: int, fast: float, wide: float) -> void:
	if effects.eye.distance_to(x) > 900.0: return
	if _shards == null: _build_shards()
	for i in n:
		var s := Shard.new(); var a := randf() * TAU; var way := (out * 1.3 + Vector3(cos(a), 0, sin(a)) * (0.7 if out != Vector3.ZERO else 1.0))
		s.at = x + Vector3(rnd(wide), rnd(wide * 0.5), rnd(wide)); s.speed = way * fast * randf_range(0.35, 1.1) + Vector3(0, randf_range(0.1, 0.9) * fast, 0); s.spin = Vector3(rnd(9), rnd(5), rnd(9)); s.turned = Vector3(randf() * TAU, randf() * TAU, 0); s.until = _clock + randf_range(14, 26)
		var kind := randf(); var tone: Color
		if kind < 0.3: s.size = Vector3(0.1, randf_range(0.08, 0.18), randf_range(0.7, 2.3)); tone = Color(0.24, 0.17, 0.11)
		elif kind < 0.75: s.size = Vector3(0.24, 0.2, 0.32) * randf_range(0.8, 2.0); tone = Color(0.42, 0.22, 0.15)
		else: s.size = Vector3(0.12, 0.4, 0.5) * randf_range(0.8, 1.9); tone = Color(0.55, 0.52, 0.47)
		if _bits[_next] == null: _flying += 1
		_bits[_next] = s; _shards.multimesh.set_instance_color(_next, tone * randf_range(0.7, 1.2)); _set_shard(_next, s); _next = (_next + 1) % SHARDS

func _build_shards() -> void:
	# the smallest downloaded piece of a wall, cut down to a brick or a lath
	var piece: Array = village.piece("slab"); var none: Array = []; none.resize(SHARDS); none.fill(Transform3D(Basis.from_scale(Vector3.ZERO), Vector3.ZERO))
	_shards = Village.many(piece[0], none, true); _shards.gi_mode = GeometryInstance3D.GI_MODE_DISABLED; _shards.custom_aabb = AABB(Vector3(-5000, -100, -5000), Vector3(10000, 1000, 10000)); add_child(_shards); _bits.resize(SHARDS)

func _set_shard(i: int, s: Shard) -> void:
	# the piece is 0.14 by 2.72 by 6 m
	var k := clampf((s.until - _clock) / 2.0, 0.0, 1.0); var b := Basis.from_euler(s.turned).scaled_local(s.size * k / Vector3(0.14, 2.72, 6.0)); _shards.multimesh.set_instance_transform(i, Transform3D(b, s.at - b * Vector3(0, 1.36, 0)))

func _move_shards(dt: float) -> void:
	if _flying == 0: return
	for i in SHARDS:
		var s: Shard = _bits[i]
		if s == null: continue
		if _clock >= s.until: _bits[i] = null; _flying -= 1; _shards.multimesh.set_instance_transform(i, Transform3D(Basis.from_scale(Vector3.ZERO), s.at)); continue
		if s.speed == Vector3.ZERO:
			if s.until - _clock < 2.0: _set_shard(i, s)
			continue
		s.speed.y -= 9.8 * dt; s.at += s.speed * dt; s.turned += s.spin * dt
		var low := land.height(s.at.x, s.at.z) + minf(s.size.x, s.size.y) * 0.5
		if s.at.y < low:
			# it bounces, rolls on and comes to rest flat
			s.at.y = low; s.speed = Vector3(s.speed.x * 0.55, absf(s.speed.y) * 0.3, s.speed.z * 0.55); s.spin *= 0.5
			if s.speed.length() < 0.8: s.speed = Vector3.ZERO; s.turned = Vector3(0, s.turned.y, PI / 2 if s.size.x < s.size.y else 0.0)
		_set_shard(i, s)

# ---------------------------------------------------------------- every frame
## `dt` is time of the battle.
func update(dt: float) -> void:
	if dt <= 0.0: return
	_clock += dt; _move_shards(dt)
	if falls.is_empty(): return
	# long frames are taken in short steps, so that nothing jumps through the ground
	for f in falls: _fall(f, minf(dt, 0.25))
	falls = falls.filter(func(f: Fall) -> bool: return not f.chunks.is_empty())

func _fall(f: Fall, dt: float) -> void:
	f.age += dt; var glow := maxf(0.0, 1.0 - f.age / 0.45); f.walls.set_instance_shader_parameter("glow_i", glow)
	if not f.landed and f.age >= f.lands * 0.75: f.landed = true; _roll(f)
	for n in f.spill: n.position.y = -f.deep * (1.0 - smoothstep(f.lands * 0.5, f.lands * 1.1, f.age))
	var left: Array[Chunk] = []
	for c in f.chunks:
		if f.age < c.wait: c.node.set_instance_shader_parameter("glow_i", glow); left.append(c); continue
		if c.down < 0.0:
			c.speed.y -= DROP * dt; c.at += c.speed * dt; c.turned += c.spin * dt; c.spin *= 1.0 + 0.9 * dt
			if c.at.y < c.floor_ + c.size * 0.35: c.down = f.age; c.speed *= Vector3(0.25, 0, 0.25)
			elif randf() < dt * 5.0 * amount:
				var p := randf_range(0.46, 0.6); effects.smoke.put(c.at, c.speed * 0.3, randf_range(2.5, 5), 0.6 + c.size * 0.55, 2.4, Color(p, p * 0.94, p * 0.86, 0.5), -0.1, 0.5, 0.3)
		else:
			# broken up, it settles into the rubble under the dust
			c.at += c.speed * dt; c.at.y -= dt * c.size * 1.1
			if f.age - c.down > 1.5: c.node.queue_free(); continue
		var t := Basis.from_euler(c.turned); c.node.transform = Transform3D(t * c.from.basis, c.at + t * (c.from.origin - c.mid)); c.node.set_instance_shader_parameter("glow_i", glow); c.node.set_instance_shader_parameter("loose_i", clampf((f.age - c.wait) * 3.0, 0.0, 1.0)); left.append(c)
	f.chunks = left
	if left.is_empty():
		f.walls.set_instance_shader_parameter("glow_i", 0.0)
		for n in f.spill: n.position.y = 0.0
