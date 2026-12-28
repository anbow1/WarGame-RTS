extends Node3D
# Forest made of the baked Poly Haven models: trees, bushes, undergrowth and the picture of where the forest is.

const DRZEWA := {"swierk1": ["swierk_a", "sosna_a", "swierk_b"], "swierk2": ["swierk_a", "sosna_b", "swierk_b"], "brzoza": ["lisc_a", "lisc_b", "lisc_a"]}
const BOK := 512          # forest picture: 512 x 512 cells of 4 m around the village
const KROK := 4.0
var g: Node3D
var c: Vector2
var opis := {}
var siatki := {}          # name -> Array of [mesh, from, to, cell]
var zbior := {}           # name -> [transforms, colours]
var gestosc := PackedFloat32Array()
var maska: ImageTexture
var szum := FastNoiseLite.new()
const POLE := 32.0        # the trees are kept in cells of 32 m and turned into models only round the camera
# side of a cell in POLE, farthest detail level it holds: small cells, because a whole cell goes to the card for one near tree
const PIETRA := [[1, 0.0, 260.0], [2, 260.0, 620.0]]
var pola := {}            # cell -> name -> [transforms, colours]
var gotowe := [{}, {}]    # for each of PIETRA: cell -> its node
var ostatnio := Vector3(1e9, 0, 0)
var szczegol := 1.0
var maska_dal: ImageTexture

func _json(p: String) -> Dictionary: return JSON.parse_string(FileAccess.get_file_as_string("res://las/%s.json" % p))
func _f(p: String) -> PackedFloat32Array: return FileAccess.get_file_as_bytes("res://las/%s.f32" % p).to_float32_array()

func _mat(sh: String, k: String, n: String, par: Dictionary) -> ShaderMaterial:
	var m := ShaderMaterial.new(); m.shader = load("res://%s.gdshader" % sh); m.set_shader_parameter("tex_k", load("res://las/%s" % k)); m.set_shader_parameter("tex_n", load("res://las/%s" % n))
	for p in par: m.set_shader_parameter(p, par[p])
	return m

func _dodaj(mesh: ArrayMesh, plik: String, mat: Material, ile: int) -> void:
	# 5 numbers a corner: place, picture; 9 numbers: place, normal, picture, light
	var v := _f(plik + "_v"); var idx := FileAccess.get_file_as_bytes("res://las/%s_i.f32" % plik).to_int32_array()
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
	var o := _json(n); opis[n] = o; var poz := []
	for l in 3:
		var m := ArrayMesh.new(); var od: float = zas[l - 1] if l > 0 else 0.0; var lim := {"od": od, "do_": zas[l], "wiatr": wiatr}; var pl := lim.duplicate(); pl.przeswit = przesw
		_dodaj(m, "%s_l%d" % [n, l], _mat("las", "%s_l%d_k.webp" % [n, l], "%s_l%d_n.webp" % [n, l], pl), 5)
		for p in o.pnie:
			if int(p.lod) == l: _dodaj(m, p.plik, _mat("las_pien", "%s_%s_k.webp" % [n, p.rodz], "%s_%s_n.webp" % [n, p.rodz], lim), 9)
		poz.append([m, od, zas[l], 64.0 if l < 2 else 128.0])
	var q := QuadMesh.new(); q.size = Vector2(2, 2); var d: Dictionary = o.dal
	q.material = _mat("las_dal", n + "_dal_k.webp", n + "_dal_n.webp", {"od": zas[2], "r": d.r, "h": Vector2(d.h[0], d.h[1]), "wys": o.wys}); poz.append([q, zas[2], 1e9, 256.0]); siatki[n] = poz; zbior[n] = [[], []]

func _rzecz(n: String, nr: int, zas: Array, sh: String) -> void:
	var poz := []
	for l in 2:
		var m := ArrayMesh.new(); var od: float = zas[0] if l else 0.0; _dodaj(m, "%s_%d_l%d" % [n, nr, l], _mat(sh, n + "_k.webp", n + "_n.webp", {"od": od, "do_": zas[l], "wiatr": 0.0 if sh == "las_pien" else 1.0}), 9); poz.append([m, od, zas[l], 48.0])
	siatki["%s_%d" % [n, nr]] = poz; zbior["%s_%d" % [n, nr]] = [[], []]

func postaw(n: String, t: Transform3D, k: Color) -> void: zbior[n][0].append(t); zbior[n][1].append(k)

func las(x: float, z: float) -> float:
	var i := int((x - c.x) / KROK + BOK / 2.0); var j := int((z - c.y) / KROK + BOK / 2.0)
	return 0.0 if i < 0 or j < 0 or i >= BOK or j >= BOK else gestosc[j * BOK + i]

func _maska(p: PackedVector2Array) -> void:
	gestosc.resize(BOK * BOK)
	for q in p:
		var x := (q.x - c.x) / KROK + BOK / 2.0; var y := (q.y - c.y) / KROK + BOK / 2.0
		for j in range(maxi(0, int(y) - 3), mini(BOK, int(y) + 4)):
			for i in range(maxi(0, int(x) - 3), mini(BOK, int(x) + 4)): gestosc[j * BOK + i] += maxf(0, 1.0 - Vector2(i + 0.5 - x, j + 0.5 - y).length() / 3.6)
	var b := PackedByteArray(); b.resize(BOK * BOK)
	for i in b.size(): gestosc[i] = smoothstep(0.7, 1.7, gestosc[i]); b[i] = int(gestosc[i] * 255)
	maska = ImageTexture.create_from_image(Image.create_from_data(BOK, BOK, false, Image.FORMAT_R8, b))

# The same picture for the whole map, 8 m a cell.
func _maska_dal(p: PackedVector2Array) -> void:
	var m := PackedFloat32Array(); m.resize(1024 * 1024); var b := PackedByteArray(); b.resize(1024 * 1024)
	for q in p:
		var x := (q.x + 4096.0) / 8.0; var y := (q.y + 4096.0) / 8.0; var i0 := int(x); var j0 := int(y)
		for j in range(maxi(0, j0 - 1), mini(1024, j0 + 2)):
			for i in range(maxi(0, i0 - 1), mini(1024, i0 + 2)): var ex := i + 0.5 - x; var ey := j + 0.5 - y; m[j * 1024 + i] += maxf(0.0, 1.0 - sqrt(ex * ex + ey * ey) / 1.8)
	for i in b.size():
		if m[i] > 0.7: b[i] = int(smoothstep(0.7, 1.7, m[i]) * 255)
	maska_dal = ImageTexture.create_from_image(Image.create_from_data(1024, 1024, false, Image.FORMAT_R8, b))

func zbuduj(main: Node3D) -> void:
	g = main; c = Vector2(g.mapa.srodek[0], g.mapa.srodek[1]); szum.seed = 11; szum.frequency = 0.006
	for n in ["swierk_a", "swierk_b", "sosna_a", "sosna_b"]: _drzewo(n, [80.0, 260.0, 620.0], 0.3, 0.3)
	for n in ["lisc_a", "lisc_b"]: _drzewo(n, [80.0, 260.0, 620.0], 0.35, 0.55)
	_drzewo("mlody", [35.0, 120.0, 260.0], 0.8, 0.35)
	for n in ["krzak_a", "krzak_b"]: _drzewo(n, [35.0, 110.0, 240.0], 1.0, 0.55)
	for i in 4: _rzecz("paproc", i, [22.0, 95.0], "las_lisc"); _rzecz("siewka", i, [30.0, 130.0], "las_lisc")
	_rzecz("pniak", 0, [35.0, 220.0], "las_pien"); _rzecz("kloda", 0, [35.0, 220.0], "las_pien"); _rzecz("glaz", 0, [35.0, 400.0], "las_pien")
	var wszystkie := PackedVector2Array(); var blisko := PackedVector2Array(); var lo := BOK * KROK / 2 + 12
	for nazwa: String in DRZEWA:
		var d := FileAccess.get_file_as_bytes("res://dane/drzewa_%s.f32" % nazwa).to_float32_array()
		for i in d.size() / 9:
			var o := i * 9; var p := Vector3(d[o], d[o + 1], d[o + 2]); var h := fposmod(p.x * 12.9898 + p.z * 78.233, 1.0); var sz := szum.get_noise_2d(p.x, p.z) + (h - 0.5) * 0.35
			var w: String = DRZEWA[nazwa][1 if sz > 0.08 else (0 if h < 0.6 else 2)]
			var t := Transform3D(Basis(Vector3.UP, d[o + 3]).scaled_local(Vector3(d[o + 4], d[o + 5], d[o + 4])), p)
			if nazwa != "brzoza" and fposmod(h * 7.0, 1.0) < 0.3: w = "mlody"; t = t.scaled_local(Vector3.ONE * (1.7 + h * 0.6)) # spruces with branches down to the ground
			var j := 0.86 + h * 0.28; postaw(w, t, Color(j * d[o + 6] / 1.38, j * d[o + 7] / 1.36, j * d[o + 8] / 1.1))
			wszystkie.append(Vector2(p.x, p.z))
			if absf(p.x - c.x) < lo and absf(p.z - c.y) < lo: blisko.append(Vector2(p.x, p.z))
	_maska(blisko); _maska_dal(wszystkie); _runo()

func _runo() -> void:
	var r := RandomNumberGenerator.new(); r.seed = 21; var pol: float = g.mapa.pol; var kepy := FastNoiseLite.new(); kepy.seed = 4; kepy.frequency = 0.035
	var n := int(pol * 2 / 2.4)
	for j in n:
		for i in n:
			var x := c.x - pol + (i + r.randf()) * 2.4; var z := c.y - pol + (j + r.randf()) * 2.4; var m := las(x, z); var a := r.randf(); var w := r.randf()
			if m < 0.12: continue
			var co := ""; var s := r.randf_range(0.75, 1.3); var zag := 0.0
			if m < 0.75: # edge of the forest: thicket
				if a < 0.05: co = ["krzak_a", "krzak_b"][r.randi() % 2]; s *= 0.8; zag = 1.0
				elif a < 0.075: co = "mlody"; s *= 0.55
				elif a < 0.17: co = "siewka_%d" % (r.randi() % 4)
				elif a < 0.3: co = "paproc_%d" % (r.randi() % 4)
			elif w < 0.12 + smoothstep(-0.2, 0.25, kepy.get_noise_2d(x, z)) * 0.65: co = "paproc_%d" % (r.randi() % 4)
			elif a < 0.012: co = "mlody"; s *= 0.7
			elif a < 0.07: co = "siewka_%d" % (r.randi() % 4)
			elif a < 0.075: co = "pniak_0"; s *= 0.7
			elif a < 0.082: co = "kloda_0"; s *= 1.6
			elif a < 0.084: co = "glaz_0"; s *= 0.9; zag = 0.25
			if co == "": continue
			var k := r.randf_range(0.85, 1.12)
			postaw(co, Transform3D(Basis(Vector3.UP, r.randf() * TAU).scaled(Vector3.ONE * s), Vector3(x, g.ziemia(x, z) - 0.03 - zag * s, z)), Color(k, k, k * 0.95))

func rysuj() -> void:
	# cells of trees; each cell is drawn only while some of its trees can need that detail level
	for n: String in siatki:
		var tr0: Array = zbior[n][0]; var kol0: Array = zbior[n][1]
		var drzewo: bool = siatki[n].size() == 4
		if drzewo:
			for i in tr0.size():
				var o: Vector3 = tr0[i].origin; var k := Vector2i(floori(o.x / POLE), floori(o.z / POLE))
				if not pola.has(k): pola[k] = {}
				if not pola[k].has(n): pola[k][n] = [[], []]
				pola[k][n][0].append(tr0[i]); pola[k][n][1].append(kol0[i])
		for p: Array in siatki[n]:
			var kom := {}; var tr: Array = zbior[n][0]; var kol: Array = zbior[n][1]; var bok: float = p[3]; var dal: bool = p[2] > 1e8
			if drzewo and not dal: continue
			for i in tr.size():
				var o: Vector3 = tr[i].origin; var bl := maxf(absf(o.x - c.x), absf(o.z - c.y)) < 1024
				if not bl and not dal: continue
				var b := bok if bl else 1024.0; var k := Vector3i(floori(o.x / b), floori(o.z / b), int(bl))
				if not kom.has(k): kom[k] = [[], []]
				kom[k][0].append(tr[i]); kom[k][1].append(kol[i])
			for k: Vector3i in kom:
				var q: MultiMeshInstance3D = g._mm(p[0], kom[k][0], kom[k][1]); q.gi_mode = GeometryInstance3D.GI_MODE_DISABLED; var zapas := bok * 0.75 + 6.0
				if k.z == 1:
					if p[1] > zapas: q.visibility_range_begin = p[1] * 0.45 - zapas if p[1] * 0.45 > zapas else 0.0
					if not dal: q.visibility_range_end = p[2] * 1.1 + zapas
				else: q.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
				if dal: q.extra_cull_margin = 16.0
				if p[2] < 100.0 and n.begins_with("paproc"): q.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
				add_child(q)

# Makes the near trees before the camera comes, a few milliseconds a frame, and drops those left behind.
func doczytaj(oko: Vector3, wszystko := false) -> void:
	if oko.distance_squared_to(ostatnio) < 64.0: return
	var od := Time.get_ticks_usec(); var nad := oko.y - float(g.ziemia(oko.x, oko.z)); var pelne := true
	for w in 2:
		var bok: float = POLE * PIETRA[w][0]; var s := Vector2(oko.x, oko.z) / bok; var pol := Vector2(0.5, 0.5); var mam: Dictionary = gotowe[w]
		var zas: float = PIETRA[w][2] * 1.06 * szczegol + bok * 0.71 + 40.0; var r := sqrt(maxf(0.0, zas * zas - nad * nad)) / bok; var brak: Array[Vector2i] = []
		for j in range(floori(s.y - r), floori(s.y + r) + 1):
			for i in range(floori(s.x - r), floori(s.x + r) + 1):
				var k := Vector2i(i, j)
				if not mam.has(k) and (Vector2(k) + pol).distance_to(s) <= r: brak.append(k)
		if brak.size() > 1: brak.sort_custom(func(a: Vector2i, b: Vector2i) -> bool: return (Vector2(a) + pol).distance_squared_to(s) < (Vector2(b) + pol).distance_squared_to(s))
		for k in brak:
			if not wszystko and Time.get_ticks_usec() - od > 3000: pelne = false; break
			_pole(w, k)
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
			var q: MultiMeshInstance3D = g._mm(p[0], razem[n][0], razem[n][1]); q.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
			q.set_meta("zas", Vector3(p[1], p[2], bok * 0.71 + 12.0)); _zasieg(q); wezel.add_child(q)
	add_child(wezel)

func _zasieg(q: MultiMeshInstance3D) -> void:
	var z: Vector3 = q.get_meta("zas"); q.visibility_range_begin = maxf(0.0, z.x * 0.94 * szczegol - z.z); q.visibility_range_end = z.y * 1.06 * szczegol + z.z

# How far the detailed trees reach: the same number as lod_g in the shaders.
func dokladnosc(x: float) -> void:
	szczegol = x; ostatnio = Vector3(1e9, 0, 0)
	for w in 2:
		for k: Vector2i in gotowe[w]:
			if gotowe[w][k]:
				for q in gotowe[w][k].get_children(): _zasieg(q)
