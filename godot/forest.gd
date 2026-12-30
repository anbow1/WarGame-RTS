class_name Forest extends Node3D
## Woods of any map from the baked Poly Haven models (proba-silnikow/narzedzia). Trees stand where the
## rules put them, because they hide units. Three detail levels near the camera, a picture turned to it far away.

const KINDS := {"spruce1": ["swierk_a", "sosna_a", "swierk_b"], "spruce2": ["swierk_a", "sosna_b", "swierk_b"], "broadleaf": ["lisc_a", "lisc_b", "lisc_a"]}
const POLE := 32.0        # the trees are kept in cells of 32 m, each with ready numbers for the card
const BLOCK := 128.0      # so much is looked at as a whole: is it in the picture or not
const STEP := 2.0         # one possible plant of the undergrowth every so many metres
const BUSH_FAR := 1300.0  # bushes are not drawn farther than this
const DALEKO := 2048.0    # cells of the far pictures
const NUM := 16           # numbers that say where one tree stands and what colour it has
const PLANTS := 130.0     # ferns, seedlings, stumps and logs reach this far; they are made up on the spot, from the place alone
var siatki := {}          # name -> Array of [mesh, from, to]
var _names: Array[String] = []
var _cells := {}          # cell -> name -> its trees as numbers
var _blocks := {}         # block -> Array of [middle, numbers of the names, their trees]
var _plants := {}         # block -> cell -> the same for the undergrowth, only round the camera
var _crowds: Array[Crowd] = []
var _plants_at := Vector3(1e9, 0, 0)
var szczegol := 1.0
## where the woods are: the whole map, 8 m a cell
var mask: ImageTexture
## how long the shadow of a tree is on the ground (m): so far beside the picture trees are kept, for their shadows
var shadow := 40.0
var _dense := PackedByteArray()
var _tufts := FastNoiseLite.new()
var _far: Array = []
## where the ground is, set by Land
var ground := Callable()
## whether a bush may stand at a place: not on a road, set by Land
var free := Callable()

## All trees of one level of detail in and near the picture, kind by kind: one thing for the card instead of one for
## every cell. Trees that throw shadows are crowds of their own, simpler ones, since a shadow does not show leaves.
class Crowd:
	var level := 0
	var casts := false
	var step := 8.0       # chosen anew when the camera has moved this far (m)
	var bands := PackedVector2Array() # for each kind from where to where (m), before the reach of the quality; y below 0 none
	var nodes: Array[MultiMeshInstance3D] = []
	var far := 0.0
	var near := 0.0
	var eye := Vector3(1e9, 0, 0)
	var ahead := Vector3.ZERO
	var fov := 0.0
	var due := 0.0

func build(lists: Dictionary, bushes: PackedFloat32Array) -> void:
	var noise := FastNoiseLite.new(); noise.seed = 11; noise.frequency = 0.006
	for n in ["swierk_a", "swierk_b", "sosna_a", "sosna_b"]: _drzewo(n, [80.0, 260.0, 620.0], 0.3, 0.3)
	for n in ["lisc_a", "lisc_b"]: _drzewo(n, [80.0, 260.0, 620.0], 0.35, 0.55)
	_drzewo("mlody", [35.0, 120.0, 260.0], 0.8, 0.35)
	for n in ["krzak_a", "krzak_b"]: _drzewo(n, [35.0, 110.0, 240.0], 1.0, 0.55)
	for i in 4: _small("paproc", i, [22.0, 95.0], "forest_leaves"); _small("siewka", i, [30.0, 130.0], "forest_leaves")
	for n in ["pniak", "kloda", "glaz"]: _small(n, 0, [35.0, 130.0], "forest_trunk")
	_tufts.seed = 4; _tufts.frequency = 0.035
	var places := PackedVector2Array(); var far := {}
	for kind: String in KINDS:
		var d: PackedFloat32Array = lists[kind]
		for i in d.size() / 9:
			var o := i * 9; var p := Vector3(d[o], d[o + 1], d[o + 2]); var h := fposmod(p.x * 12.9898 + p.z * 78.233, 1.0); var v := noise.get_noise_2d(p.x, p.z) + (h - 0.5) * 0.35
			var model: String = KINDS[kind][1 if v > 0.08 else (0 if h < 0.6 else 2)]
			var t := Transform3D(Basis(Vector3.UP, d[o + 3]).scaled_local(Vector3(d[o + 4], d[o + 5], d[o + 4])), p)
			if kind != "broadleaf" and fposmod(h * 7.0, 1.0) < 0.3: model = "mlody"; t = t.scaled_local(Vector3.ONE * (1.7 + h * 0.6)) # spruces with branches down to the ground
			var j := 0.86 + h * 0.28; var c := Color(j * d[o + 6] / 1.38, j * d[o + 7] / 1.36, j * d[o + 8] / 1.1)
			places.append(Vector2(p.x, p.z))
			_stand(far, model, t, c)
	_mask(places); _thicket(places, far)
	for o in range(0, bushes.size(), 6):
		var k := 0.85 + bushes[o + 5] * 0.3; var t := Transform3D(Basis(Vector3.UP, bushes[o + 3]).scaled_local(Vector3.ONE * bushes[o + 4] * 0.85), Vector3(bushes[o], bushes[o + 1] - 0.5, bushes[o + 2]))
		_stand(far, "krzak_a" if fposmod(bushes[o + 5] * 13.0, 1.0) < 0.5 else "krzak_b", t, Color(k, k, k * 0.92))
	for k: Vector2i in far:
		for n: String in far[k]:
			var q := _mm(siatki[n][3][0]); q.multimesh.instance_count = far[k][n].size() / NUM; q.multimesh.buffer = far[k][n]; q.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; q.extra_cull_margin = 16.0
			add_child(q)
	for k: Vector2i in _cells: _entry(k, _cells[k], _blocks)
	_cells.clear(); _gather_crowds()

func _stand(far: Dictionary, model: String, t: Transform3D, c: Color) -> void:
	var p := t.origin; _put(_cells, Vector2i(floori(p.x / POLE), floori(p.z / POLE)), model, t, c); _put(far, Vector2i(floori(p.x / DALEKO), floori(p.z / DALEKO)), model, t, c)

## Bushes and young spruces along the edge of a wood, so that one does not look in under the trees.
func _thicket(places: PackedVector2Array, far: Dictionary) -> void:
	for p in places:
		if wood(p.x, p.y) < 0.2: continue
		var h := fposmod(p.x * 7.133 + p.y * 3.717, 1.0)
		for i in 4:
			var out := Vector2(1, 0).rotated(i * PI / 2)
			if wood(p.x + out.x * 11.0, p.y + out.y * 11.0) > 0.05: continue
			for j in 2:
				var g := fposmod(h * (31.7 + i * 5.3 + j * 11.9), 1.0)
				if g > 0.62: continue
				var q := p + out.rotated((g - 0.3) * 2.4) * (2.0 + g * 5.0 + j); var k := 0.85 + g * 0.45; var y: float = ground.call(q.x, q.y); var turn := Basis(Vector3.UP, g * 400.0)
				if y < 0.8 or not free.call(q.x, q.y): continue
				if g < 0.46: _stand(far, "krzak_a" if g < 0.24 else "krzak_b", Transform3D(turn.scaled(Vector3.ONE * (0.75 + g * 1.1)), Vector3(q.x, y - 0.5, q.y)), Color(k, k, k * 0.95))
				else: _stand(far, "mlody", Transform3D(turn.scaled(Vector3.ONE * (g - 0.05)), Vector3(q.x, y - 0.05, q.y)), Color(k, k, k))

## How deep in the woods a place is, 0 outside to 1.
func wood(x: float, z: float) -> float:
	var i := int((x + 4096.0) / 8.0); var j := int((z + 4096.0) / 8.0)
	return _dense[j * 1024 + i] / 255.0 if i >= 0 and j >= 0 and i < 1024 and j < 1024 else 0.0

func _put(cells: Dictionary, k: Vector2i, n: String, t: Transform3D, c: Color) -> void:
	if not cells.has(k): cells[k] = {}
	if not cells[k].has(n): cells[k][n] = PackedFloat32Array()
	var b := t.basis; var o := t.origin; cells[k][n].append_array(PackedFloat32Array([b.x.x, b.y.x, b.z.x, o.x, b.x.y, b.y.y, b.z.y, o.y, b.x.z, b.y.z, b.z.z, o.z, c.r, c.g, c.b, c.a]))

func _number(n: String) -> int:
	var i := _names.find(n)
	if i < 0: i = _names.size(); _names.append(n)
	return i

# A cell with its trees, put with the others of its block.
func _entry(k: Vector2i, trees: Dictionary, blocks: Dictionary) -> void:
	var b := Vector2i(floori(k.x * POLE / BLOCK), floori(k.y * POLE / BLOCK)); var mid := (Vector2(k) + Vector2(0.5, 0.5)) * POLE; var kinds := PackedInt32Array(); var lists: Array[PackedFloat32Array] = []
	for n: String in trees: kinds.append(_number(n)); lists.append(trees[n])
	var e := [Vector3(mid.x, ground.call(mid.x, mid.y), mid.y), kinds, lists]
	if blocks == _blocks:
		if not blocks.has(b): blocks[b] = []
		blocks[b].append(e)
	else:
		if not blocks.has(b): blocks[b] = {}
		blocks[b][k] = e

func _mm(mesh: Mesh) -> MultiMeshInstance3D:
	var mm := MultiMesh.new(); mm.transform_format = MultiMesh.TRANSFORM_3D; mm.use_colors = true; mm.mesh = mesh
	var n := MultiMeshInstance3D.new(); n.multimesh = mm; n.gi_mode = GeometryInstance3D.GI_MODE_DISABLED; return n

func _gather_crowds() -> void:
	for n: String in siatki: _number(n)
	for l in 3: _crowd(l, false, [4.0, 8.0, 16.0][l], func(z: Array) -> Vector2: return Vector2(z[l - 1] if l > 0 else 0.0, z[l]))
	# every shadow is drawn four times, once for each part of the picture's depth, so what throws it has fewer leaves the farther it is
	_crowd(0, true, 4.0, func(z: Array) -> Vector2: return Vector2(0.0, z[0] * 0.3))
	_crowd(1, true, 8.0, func(z: Array) -> Vector2: return Vector2(z[0] * 0.3, z[0]))
	_crowd(2, true, 12.0, func(z: Array) -> Vector2: return Vector2(z[0], z[2] * 0.5))
	_crowd(2, true, 16.0, func(z: Array) -> Vector2: return Vector2(z[2] * 0.5, z[2]))

## What throws the shadow of a tree: near by all its leaves on simple branches, far off only the leaves.
func _shade(steps: Array, level: int) -> Mesh:
	if level == 1: return steps[1][0]
	var m := ArrayMesh.new(); var leaves: ArrayMesh = steps[level][0]; var from := [[leaves, 0]]
	if level == 0: for i in range(1, (steps[1][0] as ArrayMesh).get_surface_count()): from.append([steps[1][0], i])
	for f: Array in from: m.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, (f[0] as ArrayMesh).surface_get_arrays(f[1])); m.surface_set_material(m.get_surface_count() - 1, (f[0] as ArrayMesh).surface_get_material(f[1]))
	return m

func _crowd(level: int, casts: bool, step: float, band: Callable) -> void:
	var c := Crowd.new(); c.level = level; c.casts = casts; c.step = step; c.near = 1e9
	for n in _names:
		var steps: Array = siatki[n]; var small := steps.size() < 3; var b := Vector2(0, -1); var node: MultiMeshInstance3D = null
		# the small things of the ground have two levels, and only the near ones but ferns throw shadows
		if small and level < 2 and (not casts or (level == 0 and not n.begins_with("paproc"))): b = Vector2(steps[level][1], steps[level][2])
		elif not small: b = band.call([steps[0][2], steps[1][2], steps[2][2]])
		if b.y > 0.0:
			node = _mm(_shade(steps, level) if casts and not small else steps[level][0]); node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_SHADOWS_ONLY if casts else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			node.set_instance_shader_parameter("pas", b); node.visible = false; add_child(node); c.far = maxf(c.far, b.y); c.near = minf(c.near, b.x)
		c.bands.append(b); c.nodes.append(node)
	_crowds.append(c)

func _json(p: String) -> Dictionary: return JSON.parse_string(FileAccess.get_file_as_string("res://forest/%s.json" % p))
func _f(p: String) -> PackedFloat32Array: return FileAccess.get_file_as_bytes("res://forest/%s.f32" % p).to_float32_array()

func _mat(sh: String, k: String, n: String, par: Dictionary) -> ShaderMaterial:
	var m := ShaderMaterial.new(); m.shader = load("res://%s.gdshader" % sh); m.set_shader_parameter("tex_k", load("res://forest/%s" % k)); m.set_shader_parameter("tex_n", load("res://forest/%s" % n))
	for p in par: m.set_shader_parameter(p, par[p])
	return m

func _dodaj(mesh: ArrayMesh, plik: String, mat: Material, ile: int) -> void:
	# 5 numbers a corner: place, picture; 9 numbers: place, normal, picture, light
	var v := _f(plik + "_v"); var idx := FileAccess.get_file_as_bytes("res://forest/%s_i.f32" % plik).to_int32_array()
	var n := v.size() / ile; var P := PackedVector3Array(); var N := PackedVector3Array(); var U := PackedVector2Array(); var A := PackedVector2Array(); P.resize(n); N.resize(n); U.resize(n); A.resize(n)
	for i in n:
		var o := i * ile; P[i] = Vector3(v[o], v[o + 1], v[o + 2])
		if ile == 9: N[i] = Vector3(v[o + 3], v[o + 4], v[o + 5]); U[i] = Vector2(v[o + 6], v[o + 7]); A[i] = Vector2(v[o + 8], 0)
		else: N[i] = Vector3.UP; U[i] = Vector2(v[o + 3], v[o + 4]); A[i] = Vector2.ONE
	for i in range(0, idx.size(), 3): var t := idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t
	var ar := []; ar.resize(Mesh.ARRAY_MAX); ar[Mesh.ARRAY_VERTEX] = P; ar[Mesh.ARRAY_NORMAL] = N; ar[Mesh.ARRAY_TEX_UV] = U; ar[Mesh.ARRAY_TEX_UV2] = A; ar[Mesh.ARRAY_INDEX] = idx
	if ile == 9:
		var st := SurfaceTool.new(); st.create_from_arrays(ar); st.generate_tangents(); st.commit(mesh)
	else: mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, ar)
	mesh.surface_set_material(mesh.get_surface_count() - 1, mat)

func _drzewo(n: String, zas: Array, wiatr: float, przesw: float) -> void:
	var o := _json(n); var poz := []
	for l in 3:
		var m := ArrayMesh.new(); var od: float = zas[l - 1] if l > 0 else 0.0; var lim := {"wiatr": wiatr}; var pl := lim.duplicate(); pl.przeswit = przesw
		_dodaj(m, "%s_l%d" % [n, l], _mat("forest_leaves", "%s_l%d_k.webp" % [n, l], "%s_l%d_n.webp" % [n, l], pl), 5)
		for p in o.pnie:
			if int(p.lod) == l: _dodaj(m, p.plik, _mat("forest_trunk", "%s_%s_k.webp" % [n, p.rodz], "%s_%s_n.webp" % [n, p.rodz], lim), 9)
		poz.append([m, od, zas[l]])
	var q := QuadMesh.new(); q.size = Vector2(2, 2); var d: Dictionary = o.dal
	q.material = _mat("forest_far", n + "_dal_k.webp", n + "_dal_n.webp", {"od": zas[2], "do_": BUSH_FAR if n.begins_with("krzak") else 1e9, "r": d.r, "h": Vector2(d.h[0], d.h[1]), "wys": o.wys}); poz.append([q, zas[2], 1e9]); siatki[n] = poz

func _small(n: String, nr: int, zas: Array, sh: String) -> void:
	var poz := []
	for l in 2:
		var m := ArrayMesh.new(); var od: float = zas[0] if l else 0.0
		_dodaj(m, "%s_%d_l%d" % [n, nr, l], _mat(sh, n + "_k.webp", n + "_n.webp", {"wiatr": 0.0 if sh == "forest_trunk" else 1.0}), 9); poz.append([m, od, zas[l]])
	siatki["%s_%d" % [n, nr]] = poz

func _mask(p: PackedVector2Array) -> void:
	var m := PackedFloat32Array(); m.resize(1024 * 1024); var b := PackedByteArray(); b.resize(1024 * 1024)
	for q in p:
		var x := (q.x + 4096.0) / 8.0; var y := (q.y + 4096.0) / 8.0; var i0 := int(x); var j0 := int(y)
		for j in range(maxi(0, j0 - 1), mini(1024, j0 + 2)):
			for i in range(maxi(0, i0 - 1), mini(1024, i0 + 2)): var ex := i + 0.5 - x; var ey := j + 0.5 - y; m[j * 1024 + i] += maxf(0.0, 1.0 - sqrt(ex * ex + ey * ey) / 1.8)
	for i in b.size():
		if m[i] > 0.7: b[i] = int(smoothstep(0.7, 1.7, m[i]) * 255)
	_dense = b; mask = ImageTexture.create_from_image(Image.create_from_data(1024, 1024, false, Image.FORMAT_R8, b))

## Chooses the trees round the camera and in its picture; the shaders pick the level for every single tree.
## `now`: everything at once, otherwise what is most out of date first, a little in each frame.
func follow(eye: Vector3, above: float, now := false) -> void:
	_grow(eye, above, now)
	var cam := get_viewport().get_camera_3d()
	if not cam: return
	var ahead := -cam.global_basis.z; var sides: Array[Plane] = []; var most := 1.0; var worst: Crowd = null
	for c in _crowds:
		var late := maxf(maxf(eye.distance_to(c.eye) / c.step, ahead.angle_to(c.ahead) / 0.07), c.due)
		if cam.fov > c.fov * 1.02: late = 9.0
		elif cam.fov < c.fov * 0.7: late = maxf(late, 1.1)
		if now or late > 1.7:
			if sides.is_empty(): sides = _sides(cam)
			_choose(c, eye, ahead, cam.fov, sides)
		elif late > most: most = late; worst = c
	if worst: _choose(worst, eye, ahead, cam.fov, _sides(cam))

func _sides(cam: Camera3D) -> Array[Plane]:
	var f := cam.get_frustum(); return [f[0], f[2], f[3], f[4], f[5]]

func _choose(c: Crowd, eye: Vector3, ahead: Vector3, fov: float, sides: Array[Plane]) -> void:
	c.eye = eye; c.ahead = ahead; c.fov = fov; c.due = 0.0; var lists: Array[PackedFloat32Array] = []; var bands := PackedVector2Array(); var slack := POLE * 0.71 + 6.0 + c.step * 2.0
	for i in _names.size(): lists.append(PackedFloat32Array()); var b := c.bands[i]; bands.append(Vector2(b.x * szczegol * 0.94 - slack, b.y * szczegol * 1.06 + slack) if b.y > 0.0 else Vector2(0, -1))
	var far := c.far * szczegol * 1.06 + slack; var near := c.near * szczegol * 0.94 - slack; const HALF := BLOCK * 0.71; var wide := HALF + 26.0 + (shadow if c.casts else 0.0); var box := AABB(); var none := true; var round_ := POLE * 0.71 + 6.0 + (shadow if c.casts else 0.0)
	var r := ceili((far + HALF) / BLOCK); var at := Vector2i(floori(eye.x / BLOCK), floori(eye.z / BLOCK))
	for j in range(-r, r + 1):
		for i in range(-r, r + 1):
			var k := at + Vector2i(i, j); var trees: Array = _blocks.get(k, []); var plants: Dictionary = _plants.get(k, {}) if c.level < 2 else {}
			if trees.is_empty() and plants.is_empty(): continue
			var first: Array = trees[0] if not trees.is_empty() else plants.values()[0]; var mid := Vector3((k.x + 0.5) * BLOCK, (first[0] as Vector3).y + 10.0, (k.y + 0.5) * BLOCK); var d := eye.distance_to(mid)
			if d - HALF - 10.0 > far or d + HALF + 10.0 < near: continue
			# a margin for what the camera turns until the next choice
			var seen := true
			for p in sides: if p.distance_to(mid) > wide + d * 0.13: seen = false; break
			if not seen: continue
			for e: Array in (trees if plants.is_empty() else trees + plants.values()):
				var o: Vector3 = e[0]; var a := eye.distance_to(o)
				if a > far or a < near: continue
				# near trees have thousands of leaves: none is drawn in vain
				if c.level < 2:
					var out := false; var top := o + Vector3(0, 9, 0)
					for p in sides: if p.distance_to(top) > round_ + a * 0.13: out = true; break
					if out: continue
				if none: none = false; box = AABB(o, Vector3.ZERO)
				else: box = box.expand(o)
				var kinds: PackedInt32Array = e[1]
				for q in kinds.size(): var n := kinds[q]; var b := bands[n]; if a < b.y and a > b.x: lists[n].append_array(e[2][q])
	box = box.grow(POLE * 0.5 + 6.0).expand(box.position + Vector3(0, box.size.y + 45.0, 0))
	for i in c.nodes.size():
		var n := c.nodes[i]
		if not n: continue
		var list := lists[i]; var many := list.size() / NUM; n.visible = many > 0
		if many == 0: continue
		var m := n.multimesh; n.custom_aabb = box
		if many > m.instance_count or many * 4 + 64 < m.instance_count: m.instance_count = many + many / 3 + 8; m.custom_aabb = AABB(Vector3.ONE * -5000, Vector3.ONE * 10000)
		list.resize(m.instance_count * NUM); m.buffer = list; m.visible_instance_count = many

# Makes the undergrowth before the camera comes, a few milliseconds a frame, and drops what is left behind.
func _grow(eye: Vector3, above: float, now: bool) -> void:
	if eye.distance_squared_to(_plants_at) < 64.0: return
	var from := Time.get_ticks_usec(); var s := Vector2(eye.x, eye.z) / POLE; var half := Vector2(0.5, 0.5); var far := PLANTS * 1.06 * szczegol + POLE * 0.71 + 40.0; var r := sqrt(maxf(0.0, far * far - above * above)) / POLE; var none: Array[Vector2i] = []
	for j in range(floori(s.y - r), floori(s.y + r) + 1):
		for i in range(floori(s.x - r), floori(s.x + r) + 1): var k := Vector2i(i, j); if not _made.has(k) and (Vector2(k) + half).distance_to(s) <= r: none.append(k)
	if none.size() > 1: none.sort_custom(func(a: Vector2i, b: Vector2i) -> bool: return (Vector2(a) + half).distance_squared_to(s) < (Vector2(b) + half).distance_squared_to(s))
	for k: Vector2i in _made.keys():
		if (Vector2(k) + half).distance_to(s) <= r + 200.0 / POLE: continue
		_made.erase(k); var b := Vector2i(floori(k.x * POLE / BLOCK), floori(k.y * POLE / BLOCK))
		if _plants.has(b): _plants[b].erase(k); if _plants[b].is_empty(): _plants.erase(b)
	for k in none:
		if not now and Time.get_ticks_usec() - from > 3000: return
		_undergrowth(k); _made[k] = true
	_plants_at = eye
	# the last of them are to be seen, too
	if _grew:
		_grew = false
		for c in _crowds: if c.level < 2: c.due = 1.2
var _made := {}
var _grew := false

func _undergrowth(k: Vector2i) -> void:
	var mid := (Vector2(k) + Vector2(0.5, 0.5)) * POLE; var some := false
	for d: Vector2 in [Vector2.ZERO, Vector2(12, 12), Vector2(-12, 12), Vector2(12, -12), Vector2(-12, -12)]: some = some or wood(mid.x + d.x, mid.y + d.y) > 0.1
	if not some: return
	var r := RandomNumberGenerator.new(); r.seed = k.x * 73856093 ^ k.y * 19349663; var found := {}; var n := int(POLE / STEP)
	for j in n:
		for i in n:
			var x := k.x * POLE + (i + r.randf()) * STEP; var z := k.y * POLE + (j + r.randf()) * STEP; var m := wood(x, z); var a := r.randf(); var w := r.randf(); var s := r.randf_range(0.75, 1.3); var turn := r.randf() * TAU; var nr := r.randi() % 4
			if m < 0.12: continue
			var what := ""; var deep := 0.03
			if m < 0.75:
				if a < 0.16: what = "siewka_%d" % nr
				elif a < 0.45: what = "paproc_%d" % nr
			elif w < 0.25 + smoothstep(-0.25, 0.2, _tufts.get_noise_2d(x, z)) * 0.6: what = "paproc_%d" % nr
			elif a < 0.06: what = "siewka_%d" % nr
			elif a < 0.065: what = "pniak_0"; s *= 0.7
			elif a < 0.072: what = "kloda_0"; s *= 1.6
			elif a < 0.074: what = "glaz_0"; deep = 0.25 * s
			if what == "": continue
			var y: float = ground.call(x, z)
			if y < 0.4: continue
			var c := 0.85 + w * 0.27
			_put(found, k, what, Transform3D(Basis(Vector3.UP, turn).scaled(Vector3.ONE * s), Vector3(x, y - deep, z)), Color(c, c, c * 0.95))
	if not found.is_empty(): _entry(k, found[k], _plants); _grew = true

# How far the detailed trees reach: the same number as lod_g in the shaders.
func detail(x: float) -> void:
	if x == szczegol: return
	szczegol = x; _plants_at = Vector3(1e9, 0, 0)
	for c in _crowds: c.eye = Vector3(1e9, 0, 0)
