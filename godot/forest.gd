class_name Forest extends Node3D
## Woods of any map from the baked Poly Haven models (proba-silnikow/narzedzia). Trees stand where the
## rules put them, because they hide units. Three detail levels near the camera, a picture turned to it far away.

const KINDS := {"spruce1": ["swierk_a", "sosna_a", "swierk_b"], "spruce2": ["swierk_a", "sosna_b", "swierk_b"], "broadleaf": ["lisc_a", "lisc_b", "lisc_a"]}
const POLE := 32.0        # the trees are kept in cells of 32 m and turned into models only round the camera
# side of a cell in POLE, nearest and farthest detail level it holds: small cells, because a whole cell goes to the card for one near tree
const PIETRA := [[1, 0.0, 260.0], [2, 260.0, 620.0], [1, 0.0, 130.0]]
const RUNO := 2           # the last of them: ferns, seedlings, stumps and logs, made up on the spot from the place alone
const STEP := 2.0         # one possible plant of the undergrowth every so many metres
const BUSH_FAR := 1300.0  # bushes are not drawn farther than this
const DALEKO := 512.0     # cells of the far pictures
var siatki := {}          # name -> Array of [mesh, from, to]
var pola := {}            # cell -> name -> [transforms, colours]
var gotowe := [{}, {}, {}]    # for each of PIETRA: cell -> its node
var ostatnio := Vector3(1e9, 0, 0)
var szczegol := 1.0
## where the woods are: the whole map, 8 m a cell
var mask: ImageTexture
var _dense := PackedByteArray()
var _tufts := FastNoiseLite.new()
var _far: Array = []
## where the ground is, set by Land
var ground := Callable()
## whether a bush may stand at a place: not on a road, set by Land
var free := Callable()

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
			var q := _mm(siatki[n][3][0], far[k][n][0], far[k][n][1]); q.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; q.extra_cull_margin = 16.0
			var reach: float = siatki[n][3][1] * 0.45 - DALEKO * 0.75
			if reach > 0: q.visibility_range_begin = reach
			if n.begins_with("krzak"): q.visibility_range_end = BUSH_FAR
			add_child(q)

func _stand(far: Dictionary, model: String, t: Transform3D, c: Color) -> void:
	var p := t.origin; _put(pola, Vector2i(floori(p.x / POLE), floori(p.z / POLE)), model, t, c); _put(far, Vector2i(floori(p.x / DALEKO), floori(p.z / DALEKO)), model, t, c)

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
	if not cells[k].has(n): cells[k][n] = [[], []]
	cells[k][n][0].append(t); cells[k][n][1].append(c)

func _mm(mesh: Mesh, tr: Array, kol: Array) -> MultiMeshInstance3D:
	var mm := MultiMesh.new(); mm.transform_format = MultiMesh.TRANSFORM_3D; mm.use_colors = true; mm.mesh = mesh; mm.instance_count = tr.size()
	for i in tr.size(): mm.set_instance_transform(i, tr[i]); mm.set_instance_color(i, kol[i])
	var n := MultiMeshInstance3D.new(); n.multimesh = mm; n.gi_mode = GeometryInstance3D.GI_MODE_DISABLED; return n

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
		var m := ArrayMesh.new(); var od: float = zas[l - 1] if l > 0 else 0.0; var lim := {"od": od, "do_": zas[l], "wiatr": wiatr}; var pl := lim.duplicate(); pl.przeswit = przesw
		_dodaj(m, "%s_l%d" % [n, l], _mat("forest_leaves", "%s_l%d_k.webp" % [n, l], "%s_l%d_n.webp" % [n, l], pl), 5)
		for p in o.pnie:
			if int(p.lod) == l: _dodaj(m, p.plik, _mat("forest_trunk", "%s_%s_k.webp" % [n, p.rodz], "%s_%s_n.webp" % [n, p.rodz], lim), 9)
		poz.append([m, od, zas[l]])
	var q := QuadMesh.new(); q.size = Vector2(2, 2); var d: Dictionary = o.dal
	q.material = _mat("forest_far", n + "_dal_k.webp", n + "_dal_n.webp", {"od": zas[2], "r": d.r, "h": Vector2(d.h[0], d.h[1]), "wys": o.wys}); poz.append([q, zas[2], 1e9]); siatki[n] = poz

func _small(n: String, nr: int, zas: Array, sh: String) -> void:
	var poz := []
	for l in 2:
		var m := ArrayMesh.new(); var od: float = zas[0] if l else 0.0
		_dodaj(m, "%s_%d_l%d" % [n, nr, l], _mat(sh, n + "_k.webp", n + "_n.webp", {"od": od, "do_": zas[l], "wiatr": 0.0 if sh == "forest_trunk" else 1.0}), 9); poz.append([m, od, zas[l]])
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

# Makes the near trees before the camera comes, a few milliseconds a frame, and drops those left behind.
func follow(oko: Vector3, nad: float, wszystko := false) -> void:
	if oko.distance_squared_to(ostatnio) < 64.0: return
	var od := Time.get_ticks_usec(); var pelne := true
	for w in PIETRA.size():
		var bok: float = POLE * PIETRA[w][0]; var s := Vector2(oko.x, oko.z) / bok; var pol := Vector2(0.5, 0.5); var mam: Dictionary = gotowe[w]
		var zas: float = PIETRA[w][2] * 1.06 * szczegol + bok * 0.71 + 40.0; var r := sqrt(maxf(0.0, zas * zas - nad * nad)) / bok; var brak: Array[Vector2i] = []
		for j in range(floori(s.y - r), floori(s.y + r) + 1):
			for i in range(floori(s.x - r), floori(s.x + r) + 1):
				var k := Vector2i(i, j)
				if not mam.has(k) and (Vector2(k) + pol).distance_to(s) <= r: brak.append(k)
		if brak.size() > 1: brak.sort_custom(func(a: Vector2i, b: Vector2i) -> bool: return (Vector2(a) + pol).distance_squared_to(s) < (Vector2(b) + pol).distance_squared_to(s))
		for k in brak:
			if not wszystko and Time.get_ticks_usec() - od > 3000: pelne = false; break
			if w == RUNO: _undergrowth(k)
			else: _pole(w, k)
		for k: Vector2i in mam.keys():
			if (Vector2(k) + pol).distance_to(s) > r + 200.0 / bok:
				if mam[k]: mam[k].queue_free()
				mam.erase(k)
	if pelne: ostatnio = oko

func _pole(w: int, k: Vector2i) -> void:
	var ile: int = PIETRA[w][0]; var bok := POLE * ile; var razem := {}; gotowe[w][k] = null
	for j in ile:
		for i in ile:
			var q := k * ile + Vector2i(i, j)
			if not pola.has(q): continue
			for n: String in pola[q]:
				if not razem.has(n): razem[n] = [[], []]
				razem[n][0].append_array(pola[q][n][0]); razem[n][1].append_array(pola[q][n][1])
	if razem.is_empty(): return
	var wezel := Node3D.new(); gotowe[w][k] = wezel
	for n: String in razem:
		for p: Array in siatki[n]:
			if p[2] <= PIETRA[w][1] or p[2] > PIETRA[w][2]: continue
			var q: MultiMeshInstance3D = _mm(p[0], razem[n][0], razem[n][1])
			q.set_meta("zas", Vector3(p[1], p[2], bok * 0.71 + 12.0)); _zasieg(q); wezel.add_child(q)
	add_child(wezel)

func _undergrowth(k: Vector2i) -> void:
	gotowe[RUNO][k] = null; var mid := (Vector2(k) + Vector2(0.5, 0.5)) * POLE; var some := false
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
			if not found.has(what): found[what] = [[], []]
			found[what][0].append(Transform3D(Basis(Vector3.UP, turn).scaled(Vector3.ONE * s), Vector3(x, y - deep, z))); found[what][1].append(Color(c, c, c * 0.95))
	if found.is_empty(): return
	var wezel := Node3D.new(); gotowe[RUNO][k] = wezel
	for what: String in found:
		for p: Array in siatki[what]:
			var q := _mm(p[0], found[what][0], found[what][1]); q.set_meta("zas", Vector3(p[1], p[2], POLE * 0.71 + 6.0)); _zasieg(q)
			if what.begins_with("paproc") or p[1] > 0: q.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			wezel.add_child(q)
	add_child(wezel)

func _zasieg(q: MultiMeshInstance3D) -> void:
	var z: Vector3 = q.get_meta("zas"); q.visibility_range_begin = maxf(0.0, z.x * 0.94 * szczegol - z.z); q.visibility_range_end = z.y * 1.06 * szczegol + z.z

# How far the detailed trees reach: the same number as lod_g in the shaders.
func detail(x: float) -> void:
	szczegol = x; ostatnio = Vector3(1e9, 0, 0)
	for w in PIETRA.size():
		for k: Vector2i in gotowe[w]:
			if gotowe[w][k]:
				for q in gotowe[w][k].get_children(): _zasieg(q)
