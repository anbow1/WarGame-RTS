class_name Bases extends Node3D
## Bases put together from downloaded models, stage by stage; what engineers leave on the ground; and the
## land and the shape under the cursor while a building is being placed. What stands where the rules say.

const UPRIGHT := ["tower", "pillbox", "nest"]
const MINE := 1.7
## the downloaded textures are not equally bright
const BRIGHT := {"bags": 1.0, "hesco": 0.7, "tarp": 0.8, "pillbox": 0.8, "nest": 0.9, "tower": 1.1}

var battle: Battle
var land: Land
var marks: Marks
var info := {}
var _parts := {}
var _views := {}
var _ghost: StandardMaterial3D
var _bad: StandardMaterial3D
var _dug := {}
var _black := {}
var _mines: MultiMeshInstance3D
var _posts: MultiMeshInstance3D
var _land: MeshInstance3D
var _shown := {}
var _cursor: Node3D
var _cursor_kind := ""

func build(hello: Dictionary) -> void:
	info = hello; _ghost = _glass(Color(0.5, 0.56, 0.54, 0.75)); _bad = _glass(Color(0.75, 0.2, 0.14, 0.7))
	for k: String in info.parts: _parts[k] = _pieces(k, String(info.parts[k]))
	var field := _scene("field/mine.glb"); var mine := Village.parts(field); field.free(); _mines = _many(mine[0][0], mine[0][1]); _posts = _many(_parts.bags[0][0], Transform3D.IDENTITY)
	_land = MeshInstance3D.new(); _land.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; add_child(_land)

func _scene(path: String) -> Node3D: return (load("res://models/" + path) as PackedScene).instantiate()

static func _glass(c: Color) -> StandardMaterial3D:
	var m := StandardMaterial3D.new(); m.albedo_color = c; m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA; m.cull_mode = BaseMaterial3D.CULL_DISABLED; m.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_ALWAYS; m.roughness = 1.0; return m

# [mesh with its colours, where it lies in the model, burnt version of it or null] of each piece of a model
func _pieces(key: String, path: String) -> Array:
	var root := _scene(path); var out := []; var wreck: Mesh = null
	for p: Array in _meshes(root, BRIGHT.get(key, 1.4)):
		if String(p[2]).begins_with("destroyed"): wreck = p[0]
		else: out.append([p[0], p[1], null])
	if wreck: for p: Array in out: p[2] = wreck
	if key == "bags": out = [[_breastwork(out[0][0], out[0][1]), Transform3D.IDENTITY, null]]
	root.free(); return out

func _meshes(root: Node3D, k: float) -> Array:
	var out := []
	for q: MeshInstance3D in root.find_children("*", "MeshInstance3D", true, false):
		var t := Transform3D.IDENTITY; var n: Node = q
		while n != root: t = (n as Node3D).transform * t; n = n.get_parent()
		var m: ArrayMesh = (q.mesh as ArrayMesh).duplicate()
		for i in m.get_surface_count(): m.surface_set_material(i, Models.brighter(m.surface_get_material(i), k))
		out.append([m, t, q.name if not String(q.get_parent().name).begins_with("destroyed") else "destroyed"])
	return out

# A curved wall of bags, its outside towards +z; the rules say where each bag lies.
func _breastwork(bag: Mesh, at: Transform3D) -> ArrayMesh:
	var a := bag.surface_get_arrays(0); var v: PackedVector3Array = a[Mesh.ARRAY_VERTEX]; var n: PackedVector3Array = a[Mesh.ARRAY_NORMAL]; var u: PackedVector2Array = a[Mesh.ARRAY_TEX_UV]; var idx: PackedInt32Array = a[Mesh.ARRAY_INDEX]
	var V := PackedVector3Array(); var N := PackedVector3Array(); var U := PackedVector2Array(); var C := PackedColorArray(); var I := PackedInt32Array()
	for b: Array in info.bags:
		var t := Transform3D(Basis(Vector3.UP, b[3]), Vector3(b[0], b[1], b[2])) * at; var base := V.size(); var turn := t.basis.orthonormalized()
		for i in v.size(): V.append(t * v[i]); N.append(turn * n[i]); C.append(Color(b[4], b[4], b[4]))
		U.append_array(u)
		for i in idx: I.append(base + i)
	var s := SurfaceTool.new(); s.begin(Mesh.PRIMITIVE_TRIANGLES)
	for i in V.size(): s.set_normal(N[i]); s.set_uv(U[i]); s.set_color(C[i]); s.add_vertex(V[i])
	for i in I: s.add_index(i)
	s.generate_tangents(); var m := s.commit(); var paint: BaseMaterial3D = bag.surface_get_material(0).duplicate(); paint.vertex_color_use_as_albedo = true; paint.vertex_color_is_srgb = true; m.surface_set_material(0, paint); return m

func _many(mesh: Mesh, _at: Transform3D) -> MultiMeshInstance3D:
	var n := MultiMeshInstance3D.new(); n.multimesh = MultiMesh.new(); n.multimesh.transform_format = MultiMesh.TRANSFORM_3D; n.multimesh.mesh = mesh; add_child(n); n.set_meta("at", _at); return n

func _stand(at: Vector3, heading: float, upright: bool) -> Transform3D:
	var y := land.height(at.x, at.z); var b := Basis(Vector3.UP, heading)
	if upright: for d: Vector2 in [Vector2(2, 2), Vector2(-2, 2), Vector2(2, -2), Vector2(-2, -2)]: y = minf(y, land.height(at.x + d.x, at.z + d.y))
	else: b = Basis(Quaternion(Vector3.UP, land.normal(at.x, at.z))) * b
	return Transform3D(b, Vector3(at.x, y - 0.04, at.z))

## Buildings, from the panel message.
func show_bases(list: Array) -> void:
	var now := {}
	for d: Dictionary in list:
		var id: String = d.id; now[id] = true
		if not _views.has(id): _views[id] = {"root": _root(d), "key": ""}; _clear(d)
		var states: String = d.parts if d.parts != "" else ("b" if d.destroyed else "r")
		if states != _views[id].key: _views[id].key = states; _fill(_views[id].root, d, states)
	for id: String in _views.keys(): if not now.has(id): _views[id].root.queue_free(); _views.erase(id)

func _root(d: Dictionary) -> Node3D:
	var root := Node3D.new(); add_child(root); root.set_meta("at", Transform3D(Basis(Vector3.UP, d.rotation), Vector3(d.x, 0, d.z))); return root

func _layout(kind: String) -> Array:
	if info.bases.has(kind): return info.bases[kind]
	return [{"model": "crates" if kind == "ammo" else "fuel", "x": 0.0, "z": 0.0, "yaw": 0.0, "scale": 1.0}]

func _fill(root: Node3D, d: Dictionary, states: String) -> void:
	for c in root.get_children(): c.queue_free()
	if d.kind == "fuel" and not _parts.has("fuel"): _parts["fuel"] = _pieces("fuel", "depot_fuel.glb")
	var place: Transform3D = root.get_meta("at"); var list := _layout(d.kind); var sets := {}
	for i in list.size():
		var s := states[i]; var p: Dictionary = list[i]
		if s == "h": continue
		var t := _stand(place * Vector3(p.x, 0, p.z), float(d.rotation) + float(p.yaw), p.model in UPRIGHT); var k := Vector3.ONE * float(p.scale)
		# soft things burn down to a heap, unless the model has a burnt version of its own
		if s == "b" and p.model in info.burns and _parts[p.model][0][2] == null:
			k = Vector3(1.05, 0.3 if p.model == "tower" else 0.22, 1.05) * float(p.scale); t.basis *= Basis(Vector3.BACK, sin(i * 7.3 + place.origin.x) * 0.15)
		t.basis *= Basis.from_scale(k); var id: String = p.model + s
		if not sets.has(id): sets[id] = [p.model, s, []]
		sets[id][2].append(t)
	for q: Array in sets.values(): _put(root, q[0], q[1], q[2])

func _put(root: Node3D, model: String, s: String, places: Array) -> void:
	var wreck := false
	for piece: Array in _parts[model]:
		var mesh: Mesh = piece[0]
		if s == "b" and piece[2] != null:
			if wreck: continue
			mesh = piece[2]; wreck = true
		var n := MultiMeshInstance3D.new(); n.multimesh = MultiMesh.new(); n.multimesh.transform_format = MultiMesh.TRANSFORM_3D; n.multimesh.mesh = mesh; n.multimesh.instance_count = places.size()
		for i in places.size(): n.multimesh.set_instance_transform(i, (places[i] as Transform3D) * (piece[1] as Transform3D))
		if s == "g": n.material_override = _ghost; n.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		elif s == "b" and piece[2] == null: n.multimesh.mesh = _sooty(mesh)
		root.add_child(n)

# The same thing black with soot.
func _sooty(mesh: Mesh) -> Mesh:
	if not _black.has(mesh):
		var m: Mesh = mesh.duplicate(); _black[mesh] = m
		for i in m.get_surface_count(): m.surface_set_material(i, Models.brighter(m.surface_get_material(i), 0.14))
	return _black[mesh]

## Bare, trodden ground, and no fence or bale left standing in the middle.
func _clear(d: Dictionary) -> void:
	if _dug.has(d.id): return
	_dug[d.id] = true; var r := 0.0
	for p: Dictionary in _layout(d.kind): r = maxf(r, Vector2(p.x, p.z).length())
	marks.tread(d.x, d.z, r * 0.9, 215); land.village.blast(d.x, d.z, r + 2.0)

## Mines and breastworks, from the WORKS message.
func show_works(w: Dictionary) -> void:
	var mines := []; var posts := []
	for f: Dictionary in w.fields: mines.append_array(f.mines); _dig("f%d" % int(f.id), f.mines, 0.75)
	for p: Dictionary in w.posts: posts.append_array(p.nests); _dig("p%d" % int(p.id), p.nests, 2.3)
	_lay(_mines, mines, MINE, -0.02); _lay(_posts, posts, 1.0, 0.0)

func _dig(id: String, spots: Array, r: float) -> void:
	if _dug.has(id): return
	_dug[id] = true
	for p: Array in spots: marks.tread(p[0], p[1], r, 235)

func _lay(n: MultiMeshInstance3D, spots: Array, k: float, lift: float) -> void:
	n.multimesh.instance_count = spots.size(); var own: Transform3D = n.get_meta("at")
	for i in spots.size():
		var t := _stand(Vector3(spots[i][0], 0, spots[i][1]), spots[i][2], false); t.origin.y += lift + 0.04; t.basis *= Basis.from_scale(Vector3.ONE * k); n.multimesh.set_instance_transform(i, t * own)

## The shape under the cursor, red where it cannot stand; `a` is the rules' answer, null when nothing is being placed.
func show_cursor(kind: String, a: Variant) -> void:
	if _cursor and (a == null or kind != _cursor_kind): _cursor.queue_free(); _cursor = null
	if a == null: return
	if not _cursor:
		_cursor = Node3D.new(); add_child(_cursor); _cursor_kind = kind
		for p: Dictionary in info.bases[kind]:
			if p.from > 1: continue
			for piece: Array in _parts[p.model]: var m := MeshInstance3D.new(); m.mesh = piece[0]; m.transform = Transform3D(Basis(Vector3.UP, p.yaw).scaled(Vector3.ONE * float(p.scale)), Vector3(p.x, 0, p.z)) * (piece[1] as Transform3D); m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; _cursor.add_child(m)
	_cursor.position = Vector3(a.x, maxf(land.water_level(), land.height(a.x, a.z)) + 0.1, a.z); _cursor.rotation.y = a.heading
	for m: MeshInstance3D in _cursor.get_children(): m.material_override = _ghost if a.ok else _bad

## The land where the building can stand: a light sheet over the ground with a bright edge. Empty hides it.
func show_land(l: Dictionary) -> void:
	_land.visible = not l.is_empty()
	if l.is_empty() or is_same(l, _shown): return
	_shown = l; var c: float = l.cell; var cells := {}
	for i in range(0, l.cells.size(), 2): cells[Vector2i(int(l.cells[i]), int(l.cells[i + 1]))] = true
	var mesh := ArrayMesh.new(); _land.mesh = mesh
	if cells.is_empty(): return
	var fill := PackedVector3Array(); var edge := PackedVector3Array(); var w := 0.9
	for k: Vector2i in cells:
		var a := Vector2(k) * c; var b := a + Vector2(c, c); _quad(fill, a, b, 0.35)
		if not cells.has(k + Vector2i(-1, 0)): _quad(edge, a, Vector2(a.x + w, b.y), 0.5)
		if not cells.has(k + Vector2i(1, 0)): _quad(edge, Vector2(b.x - w, a.y), b, 0.5)
		if not cells.has(k + Vector2i(0, -1)): _quad(edge, a, Vector2(b.x, a.y + w), 0.5)
		if not cells.has(k + Vector2i(0, 1)): _quad(edge, Vector2(a.x, b.y - w), b, 0.5)
	for s: Array in [[fill, 0.12], [edge, 0.7]]:
		var arrays := []; arrays.resize(Mesh.ARRAY_MAX); arrays[Mesh.ARRAY_VERTEX] = s[0]; mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays); var m := _glass(Color(0.61, 1.0, 0.85, s[1])); m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED; m.disable_fog = true; m.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_DISABLED; mesh.surface_set_material(mesh.get_surface_count() - 1, m)

func _quad(out: PackedVector3Array, a: Vector2, b: Vector2, up: float) -> void:
	var q := [a, Vector2(b.x, a.y), b, Vector2(a.x, b.y)].map(func(p: Vector2) -> Vector3: return Vector3(p.x, maxf(land.water_level(), land.height(p.x, p.y)) + up, p.y))
	for i: int in [0, 1, 2, 0, 2, 3]: out.append(q[i])
