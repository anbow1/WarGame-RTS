class_name Roadside extends Node3D
## What stands along the roads: electricity poles with their wires, a high voltage line across the
## fields, street lamps, road signs, bus stops, wayside crosses, wells, stacks of logs. Downloaded models
## (authors in public/models/rts/CREDITS.md); only the wires are drawn here. All of it is picture: the
## rules know nothing of it. Where it stands comes with the map (src/rts/map/roadsidePlacement.ts), the
## same as in the browser. village.gd draws the things and flattens them, this node hangs the wires.

## seen from as far as this (m)
const REACH := {"pole": 1800.0, "pole_end": 1800.0, "pylon": 6000.0, "lamp": 1100.0, "stop": 900.0, "logs": 800.0, "well": 700.0, "cross": 700.0, "rail": 700.0}
## how near (m) a vehicle has to come to push it over; the pylons stand
const CRUSH := {"pole": 1.7, "pole_end": 1.7, "pylon": 0.0, "lamp": 1.6, "stop": 3.0, "logs": 3.2, "rail": 2.0, "well": 2.4, "cross": 1.7, "cabinet": 1.8}
## where the wires hang on a model (m)
const HOOKS := {"pole": [[-1.05, 9.2, 0], [-0.65, 9.2, 0], [0.65, 9.2, 0], [1.05, 9.2, 0], [-1.05, 8.2, 0], [1.05, 8.2, 0]],
	"pole_end": [[-0.35, 8.45, 1.35], [-0.15, 8.75, 1.35], [0.15, 8.75, 1.35], [0.35, 8.45, 1.35], [-0.35, 7.9, 1.35], [0.35, 7.9, 1.35]],
	"pylon": [[-8.2, 28.1, 0], [8.2, 28.1, 0], [-8.2, 33.6, 0], [8.2, 33.6, 0], [-8.2, 39.7, 0], [8.2, 39.7, 0], [-8.2, 46.5, 0], [8.2, 46.5, 0]]}
const CELL := 512.0

var land: Land
var models: Array = []
## model, x, y, z, turn: as the "props" of the map message
var things := PackedFloat32Array()
## spans of wire: [thing, thing, what hangs]; a thing -> its spans
var spans: Array = []
var _by_thing := {}
var _down := {}
var _first := 0
var _cells := {}            # square -> [node, its spans]
var _stale := {}
var _wire: ShaderMaterial

func take(land_: Land, things_: PackedFloat32Array, wires: PackedFloat32Array, first: int) -> void:
	land = land_; things = things_; _first = first; models = land.info.roadsideModels
	for i in range(0, wires.size(), 3):
		var s := spans.size(); spans.append([int(wires[i]), int(wires[i + 1]), "pylon" if wires[i + 2] > 0.5 else "pole"])
		for t: int in [int(wires[i]), int(wires[i + 1])]:
			if not _by_thing.has(t): _by_thing[t] = []
			_by_thing[t].append(s)

func name_of(i: int) -> String: return models[int(things[i * 5])]
func at(i: int) -> Vector3: var x := things[i * 5 + 1]; var z := things[i * 5 + 3]; return Vector3(x, maxf(0.0, land.height(x, z)), z)

# ---------------------------------------------------------------- wires
func hang() -> void:
	_wire = ShaderMaterial.new(); _wire.shader = load("res://wire.gdshader")
	for s in spans.size():
		var p := (at(spans[s][0]) + at(spans[s][1])) / 2; var k := Vector3i(floori(p.x / CELL), floori(p.z / CELL), int(spans[s][2] == "pylon"))
		if not _cells.has(k): var n := MeshInstance3D.new(); n.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; n.gi_mode = GeometryInstance3D.GI_MODE_DISABLED; n.material_override = _wire; add_child(n); _cells[k] = [n, []]
		_cells[k][1].append(s); spans[s].append(k)
	for k: Vector3i in _cells: _draw_cell(k)

func detail(x: float) -> void:
	for k: Vector3i in _cells: (_cells[k][0] as MeshInstance3D).visibility_range_end = (3600.0 if k.z else 1000.0) * x

func _hook(i: int, h: Array) -> Vector3: return at(i) + Basis(Vector3.UP, things[i * 5 + 4]) * Vector3(h[0], h[1], h[2])

func _draw_cell(k: Vector3i) -> void:
	var v := PackedVector3Array(); var t := PackedVector3Array(); var u := PackedVector2Array(); var idx := PackedInt32Array(); var high := k.z == 1
	for s: int in _cells[k][1]:
		var a: int = spans[s][0]; var b: int = spans[s][1]; var ha: Array = HOOKS[name_of(a)]; var hb: Array = HOOKS[name_of(b)]
		if _down.has(a) and _down.has(b): continue
		# the poles may look opposite ways: a wire goes to the nearer end of the arm
		var cross := (_hook(a, ha[0]) - _hook(a, ha[1])).dot(_hook(b, hb[0]) - _hook(b, hb[1])) < 0.0
		for w in ha.size():
			var p := _hook(a, ha[w]); var other: Array = hb[w]; var q := _hook(b, [-other[0], other[1], other[2]] if cross else other); var thick := (0.016 if high else 0.009)
			if high and w >= 6: thick = 0.01
			if _down.has(a) or _down.has(b):
				# torn off: it hangs from the pole that still stands and lies in the grass
				if _down.has(a): var x := p; p = q; q = x
				var way := (q - p) * Vector3(1, 0, 1); var end := p + way.normalized() * minf(way.length() * 0.5, 9.0 + w * 1.7); end.y = maxf(0.0, land.height(end.x, end.z)) + 0.05; _strand(v, t, u, idx, p, end, 1.4, thick, 8)
			else: var l := p.distance_to(q); _strand(v, t, u, idx, p, q, l * (0.026 if high else 0.018) + (w % 3) * 0.06, thick, 14 if high else 6)
			# the string of insulators under an arm
			if high and w < 6: for e: Vector3 in [p, q]: _strand(v, t, u, idx, e, e + Vector3(0, 2.5, 0), 0.0, 0.11, 1)
	var node: MeshInstance3D = _cells[k][0]
	if v.is_empty(): node.mesh = null; return
	var arrays := []; arrays.resize(Mesh.ARRAY_MAX); arrays[Mesh.ARRAY_VERTEX] = v; arrays[Mesh.ARRAY_NORMAL] = t; arrays[Mesh.ARRAY_TEX_UV] = u; arrays[Mesh.ARRAY_INDEX] = idx
	var mesh := ArrayMesh.new(); mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays); node.mesh = mesh; node.extra_cull_margin = 2.0

## A band the shader turns to the eye: direction as its normal, UV = side and half its width (m).
static func _strand(v: PackedVector3Array, t: PackedVector3Array, u: PackedVector2Array, idx: PackedInt32Array, a: Vector3, b: Vector3, sag: float, thick: float, n: int) -> void:
	var o := v.size()
	for i in n + 1:
		var k := float(i) / n; var p := a.lerp(b, k); p.y -= sag * 4.0 * k * (1.0 - k); var d := (b - a) + Vector3(0, -sag * 4.0 * (1.0 - 2.0 * k), 0); d = d.normalized()
		v.append(p); v.append(p); t.append(d); t.append(d); u.append(Vector2(-1, thick)); u.append(Vector2(1, thick))
		if i < n: var j := o + i * 2; idx.append_array([j, j + 1, j + 2, j + 1, j + 3, j + 2])

## A thing of the village's list fell.
func fell(prop: int) -> void:
	var i := prop - _first
	if i < 0 or _down.has(i): return
	_down[i] = true
	for s: int in _by_thing.get(i, []): _stale[spans[s][3]] = true

func update() -> void:
	for k: Vector3i in _stale: _draw_cell(k)
	_stale.clear()
