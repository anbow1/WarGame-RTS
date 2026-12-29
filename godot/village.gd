class_name Village extends Node3D
## Houses, bridges, fences, tractors, bales and parked cars from downloaded models, where the rules put
## them (src/rts/most/map.ts). Everything alike in one square of the map is drawn in one go.

const SETS := ["pl_set", "church_pl", "rural", "brown", "down", "wood"]
const HOUSE_CELL := 256.0
const PROP_CELL := 128.0
const HASH := 16.0
const NEAR := 24.0
## how near (m) a vehicle has to come to flatten a thing, by its model; cars and the rest 2.6
const CRUSH := {"farm/fence_picket": 2.8, "farm/bale": 2.2}
const BURNT := Color(0.16, 0.15, 0.14)
const TRODDEN := Color(0.7, 0.66, 0.6)

var land: Land
var battle: Battle
var roadside: Roadside
var _names: Array
var _house_mesh := {}      # model -> [mesh, its place inside the model]
var _house_at := {}        # building -> [multimesh, index, transform, model]
var _bridges: Array = []
var _rubble := {}          # kind -> [mesh, place]
var _near := {}            # square -> houses, for the dust in the streets
var damage := HouseDamage.new()
var _props := PackedFloat32Array()
var _prop_at: Array = []   # thing -> [multimeshes, index]
var _prop_parts: Array = []
var _hash := {}
var _wait := 0.0
var _prop_nodes: Array = []

func build(land_: Land, props: PackedFloat32Array, names: Array) -> void:
	land = land_; _names = names; damage.village = self; damage.land = land; add_child(damage); _load_houses(); _houses(); _build_bridges(); _props = props; _place_props()

## Every mesh below a node with its place relative to it.
static func parts(root: Node3D) -> Array:
	var out := []
	var walk := func(n: Node, t: Transform3D, me: Callable) -> void:
		if n is Node3D and n != root: t = t * (n as Node3D).transform
		if n is MeshInstance3D: out.append([n.mesh, t])
		for c in n.get_children(): me.call(c, t, me)
	walk.call(root, Transform3D.IDENTITY, walk); return out

static var _dry := {}
## Rain on roofs and walls, 0..1: darker and smoother.
static func soak(k: float) -> void:
	for m: StandardMaterial3D in _dry:
		if not m.has_meta("dry"): m.set_meta("dry", [m.albedo_color, m.roughness])
		var was: Array = m.get_meta("dry"); var c: Color = was[0]; var d := 1.0 - 0.26 * k; m.albedo_color = Color(c.r * d, c.g * d, c.b * d, c.a); m.roughness = lerpf(was[1], 0.58, k); m.metallic_specular = lerpf(0.3, 0.4, k)

## Dull walls: a model's own shine makes whole roofs flash in the sun.
static func _dull(mesh: Mesh, bright := 1.0) -> void:
	for i in mesh.get_surface_count():
		var m := mesh.surface_get_material(i) as StandardMaterial3D
		if m and not _dry.has(m): _dry[m] = 0.0
		if m: m.metallic = minf(m.metallic, 0.1); m.roughness = maxf(m.roughness, 0.8); m.metallic_specular = 0.3; m.albedo_color = Color(m.albedo_color.r * bright, m.albedo_color.g * bright, m.albedo_color.b * bright, m.albedo_color.a)

## What a house is made of, by its model (houseStuff in src/rts/map/housePlacement.ts).
static func stuff(model: String) -> String: return "wood" if model.begins_with("wood_") else ("fuel" if model.begins_with("fuel_") else "brick")

func _scene(path: String) -> Node3D: return (load("res://models/%s.glb" % path) as PackedScene).instantiate()

func _load_houses() -> void:
	for s: String in SETS:
		var root := _scene("buildings/" + s)
		for n in root.get_children():
			var list := parts(n)
			if n is MeshInstance3D: _house_mesh[String(n.name)] = [n.mesh, Transform3D.IDENTITY]
			elif not list.is_empty(): _house_mesh[String(n.name)] = list[0]
			if _house_mesh.has(String(n.name)): _dull(_house_mesh[String(n.name)][0])
		root.free()

static func many(mesh: Mesh, places: Array, colours := false) -> MultiMeshInstance3D:
	var mm := MultiMesh.new(); mm.transform_format = MultiMesh.TRANSFORM_3D; mm.use_colors = colours; mm.mesh = mesh; mm.instance_count = places.size()
	for i in places.size():
		mm.set_instance_transform(i, places[i])
		if colours: mm.set_instance_color(i, Color.WHITE)
	var n := MultiMeshInstance3D.new(); n.multimesh = mm; return n

func _houses() -> void:
	var cells := {}
	for h: Array in land.info.houses:
		var name_: String = h[8]
		if not _house_mesh.has(name_): push_warning("no house " + name_); continue
		var t := Transform3D(Basis(Vector3.UP, h[4]).scaled_local(Vector3(h[5], h[6], h[7])), Vector3(h[1], h[2], h[3]))
		var k := "%s|%d|%d" % [name_, floori(h[1] / HOUSE_CELL), floori(h[3] / HOUSE_CELL)]
		if not cells.has(k): cells[k] = []
		cells[k].append([int(h[0]), t])
		for i in [-6.0, 6.0]: for j in [-6.0, 6.0]:
			var q := Vector2i(floori((h[1] + i) / NEAR), floori((h[3] + j) / NEAR)); if not _near.has(q): _near[q] = []
			if h not in _near[q]: _near[q].append(h)
	for k: String in cells:
		var name_ := k.get_slice("|", 0); var part: Array = _house_mesh[name_]
		var n := many(part[0], cells[k].map(func(e: Array) -> Transform3D: return e[1] * part[1])); add_child(n)
		for i in cells[k].size(): _house_at[cells[k][i][0]] = [n.multimesh, i, cells[k][i][1] * part[1], name_]

## Takes a house out of the crowd, to be drawn by itself: [its multimesh, index, place, model], or nothing when it is gone.
func lift(index: int) -> Array:
	var at: Array = _house_at.get(index, [])
	if not at.is_empty(): _house_at.erase(index); (at[0] as MultiMesh).set_instance_transform(at[1], Transform3D(Basis.from_scale(Vector3.ZERO), at[2].origin))
	return at

## A downloaded piece of rubble by its kind: [mesh, its place in the model].
func piece(kind: String) -> Array:
	if _rubble.is_empty():
		var root := _scene("ruins/ruins")
		for n in root.get_children(): var list := parts(n); _rubble[String(n.name)] = [n.mesh, Transform3D.IDENTITY] if n is MeshInstance3D else list[0]
		for k: String in _rubble:
			_dull(_rubble[k][0])
			for i in (_rubble[k][0] as Mesh).get_surface_count(): var m := (_rubble[k][0] as Mesh).surface_get_material(i) as StandardMaterial3D; if m: m.vertex_color_use_as_albedo = true
		root.free()
	return _rubble[kind]

## Lays out the rubble of a fallen house where the rules put it; returns the heaps, which are not there before it falls.
func rubble(e: Dictionary) -> Array[Node3D]:
	var kinds := {}; var loose: Array[Node3D] = []
	for p: Array in e.pieces:
		var t := Transform3D((Basis(Vector3.UP, p[4]) * Basis(Vector3(0, 0, 1), p[5])).scaled_local(Vector3(p[6], p[7], p[8])), Vector3(p[1], p[2], p[3]))
		if not kinds.has(p[0]): kinds[p[0]] = [[], []]
		kinds[p[0]][0].append(t * piece(p[0])[1]); kinds[p[0]][1].append(Color(p[9], p[9], p[9]))
	for k: String in kinds:
		var n := many(piece(k)[0], kinds[k][0], true)
		for i in kinds[k][1].size(): n.multimesh.set_instance_color(i, kinds[k][1][i])
		n.visibility_range_end = 1500; add_child(n)
		if k in ["bricks", "heap"]: loose.append(n)
	return loose

## How far (m, at most `far`) one gets from here before the next house.
func open_way(from: Vector3, way: Vector3, far: float) -> float:
	var d := 0.0
	while d < far:
		d += 2.0; var p := from + way * d
		for h: Array in _near.get(Vector2i(floori(p.x / NEAR), floori(p.z / NEAR)), []): if Vector2(h[1] - p.x, h[3] - p.z).length() < 6.0: return d
	return far

# ---------------------------------------------------------------- bridges
func _build_bridges() -> void:
	for b: Dictionary in land.info.bridges:
		var dir := Vector3(b.bx - b.ax, 0, b.bz - b.az); var n := _scene("bridge")
		# the model is 50 m long with its deck at zero
		n.transform = Transform3D(Basis(Vector3.UP, atan2(dir.x, dir.z)).scaled_local(Vector3(1, 1, dir.length() / 50.0)), Vector3((b.ax + b.bx) / 2, b.deckY, (b.az + b.bz) / 2))
		add_child(n); _bridges.append(n); bridge_state(_bridges.size() - 1, "intact")
		for p: Array in parts(n): _dull(p[0])

func bridge_state(i: int, state: String) -> void:
	if i < _bridges.size(): for c: Node3D in _bridges[i].get_children(): c.visible = c.name == state

# ---------------------------------------------------------------- small things
func _place_props() -> void:
	var names := _names; var cells := {}
	for f: String in names:
		var root := _scene(f); var list := parts(root); var box := AABB(); var first := true
		for p: Array in list: var b: AABB = p[1] * (p[0] as Mesh).get_aabb(); box = b if first else box.merge(b); first = false; _dull(p[0]); _tinted(p[0])
		# centred on its footprint, standing on the ground
		var mid := Transform3D(Basis.IDENTITY, -Vector3(box.get_center().x, box.position.y, box.get_center().z))
		# what stands by a road has its foot in the ground already
		if f == "road/lamp": mid = Transform3D(Basis.IDENTITY, Vector3(-0.9, 0, 0))
		elif f.begins_with("road/"): mid = Transform3D.IDENTITY
		_prop_parts.append(list.map(func(p: Array) -> Array: return [p[0], mid * p[1]])); root.free()
	_prop_at.resize(_props.size() / 5)
	for i in _prop_at.size():
		var o := i * 5; var x := _props[o + 1]; var z := _props[o + 3]
		var k := Vector3i(int(_props[o]), floori(x / PROP_CELL), floori(z / PROP_CELL)); var q := Vector2i(floori(x / HASH), floori(z / HASH))
		if not cells.has(k): cells[k] = []
		if not _hash.has(q): _hash[q] = PackedInt32Array()
		cells[k].append(i); _hash[q].append(i)
	for k: Vector3i in cells:
		var multis := []
		for p: Array in _prop_parts[k.x]:
			var n := many(p[0], cells[k].map(func(i: int) -> Transform3D: return _stand(i, false) * p[1]), true); multis.append(n.multimesh)
			n.set_meta("reach", _far(names[k.x])); add_child(n); _prop_nodes.append(n)
		for i in cells[k].size(): _prop_at[cells[k][i]] = [multis, i]

static func _far(n: String) -> float: return float(Roadside.REACH.get(n.trim_prefix("road/"), 450.0)) if n.begins_with("road/") else 1100.0 if n.begins_with("cars") else 700.0

static func _tinted(mesh: Mesh) -> void:
	for i in mesh.get_surface_count(): var m := mesh.surface_get_material(i) as StandardMaterial3D; if m: m.vertex_color_use_as_albedo = true

func _stand(i: int, wreck: bool) -> Transform3D:
	var o := i * 5; var x := _props[o + 1]; var z := _props[o + 3]; var y := maxf(0.0, land.height(x, z)); var up := land.normal(x, z)
	var n := _name(i)
	if n.begins_with("road/") and not wreck and n != "road/logs" and n != "road/rail": up = Vector3.UP
	var b := Basis(Quaternion(Vector3.UP, up)) * Basis(Vector3.UP, _props[o + 4] + (0.15 if wreck else 0.0))
	if not wreck: return Transform3D(b, Vector3(x, y, z))
	# a car is crushed and burnt, a fence or a bale lies flat
	if _burns(i): return Transform3D(b.scaled_local(Vector3(1.06, 0.42, 1.02)), Vector3(x, y - 0.05, z))
	return Transform3D(b * Basis(Vector3.RIGHT, 1.5), Vector3(x, y + 0.08, z))

func _name(i: int) -> String: return _names[int(_props[i * 5])]
func _crush(n: String) -> float: return float(Roadside.CRUSH.get(n.trim_prefix("road/"), 1.6)) if n.begins_with("road/") else float(CRUSH.get(n, 2.6))
func _burns(i: int) -> bool: var n := _name(i); return n.begins_with("cars") or n.begins_with("farm/tractor")

func _flatten(i: int) -> void:
	var at: Array = _prop_at[i]
	if at.is_empty() or _name(i) == "road/pylon": return
	roadside.fell(i); _prop_at[i] = []; var t := _stand(i, true); var list: Array = _prop_parts[int(_props[i * 5])]
	for k in list.size(): (at[0][k] as MultiMesh).set_instance_transform(at[1], t * list[k][1]); (at[0][k] as MultiMesh).set_instance_color(at[1], BURNT if _burns(i) else TRODDEN)

## Flattens what stands within r metres; r below zero takes each thing's own reach.
func blast(x: float, z: float, r: float) -> void:
	var span := ceili(maxf(r, 3.0) / HASH); var c := Vector2i(floori(x / HASH), floori(z / HASH))
	for j in range(-span, span + 1):
		for i in range(-span, span + 1):
			for k: int in _hash.get(c + Vector2i(i, j), PackedInt32Array()):
				if Vector2(_props[k * 5 + 1] - x, _props[k * 5 + 3] - z).length() < (r if r > 0 else _crush(_name(k))): _flatten(k)

func update(dt: float) -> void:
	_wait -= dt
	if _wait > 0: return
	_wait = 0.2; roadside.update()
	for id: int in battle.unit_ids():
		if not battle.unit_flag(id, Battle.Flag.ALIVE) or battle.cards[id].cls in ["infantry", "heli"] or absf(battle.unit_speed(id)) < 0.5: continue
		var p := battle.unit_pos(id)
		if p.y < land.height(p.x, p.z) + 4.0: blast(p.x, p.z, -1.0)

func detail(x: float) -> void:
	for n: MultiMeshInstance3D in _prop_nodes: n.visibility_range_end = float(n.get_meta("reach")) * x
	roadside.detail(x)
