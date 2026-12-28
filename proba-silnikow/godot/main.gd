extends Node3D
# Engine trial: one village of the game and a recorded battle, drawn by Godot.
# Controls: WSAD/arrows move, wheel zoom, Q/E or right button turn, Space pause, R restart, C camera film, 1/2/3 quality, F1 help.

const KLUCZ := {"k2": "mbt_k2", "t90m": "mbt_east", "t72b3m": "mbt_east", "bmp3": "ifv_bmp3", "borsuk": "ifv_borsuk", "msta": "art_msta", "krab": "art_krab"}
const DWIE_RECE := ["idle", "walk", "run", "sprint", "crouch_run", "crouch_idle", "turn"]
var mapa: Dictionary
var bitwa: Dictionary
var wysokosci: PackedFloat32Array
var wys_tex: ImageTexture
var czesci := {}
var jedn: Array[Dictionary] = []
var czas := 0.0
var pauza := false
var nr_zd := 0
var kam: Camera3D
var srodowisko: Environment
var slonce: DirectionalLight3D
var cel := Vector3.ZERO
var odl := 260.0
var kat := 0.75
var film := false
var trawa_mat: ShaderMaterial
var napis: Label
var pociski: Array = []
var smuga_mesh: BoxMesh
var smuga_mat: StandardMaterial3D
var dym_tex: Texture2D
var ogien_tex: Texture2D
var dzwieki := {}
var args := {}
var rng := RandomNumberGenerator.new()

func _ready() -> void:
	for a in OS.get_cmdline_user_args():
		var p := a.trim_prefix("--").split("=")
		args[p[0]] = p[1] if p.size() > 1 else "1"
	var t0 := Time.get_ticks_msec()
	mapa = JSON.parse_string(FileAccess.get_file_as_string("res://dane/mapa.json"))
	bitwa = JSON.parse_string(FileAccess.get_file_as_string("res://dane/bitwa.json"))
	wysokosci = FileAccess.get_file_as_bytes("res://dane/wysokosci.f32").to_float32_array()
	wys_tex = ImageTexture.create_from_image(Image.create_from_data(1025, 1025, false, Image.FORMAT_RF, wysokosci.to_byte_array()))
	cel = Vector3(mapa.srodek[0], 0, mapa.srodek[1])
	_swiatlo(); _teren(); _czesci(); _drzewa(); _trawa(); _efekty_przygotuj(); _wojsko(); _hud()
	kam = Camera3D.new(); kam.fov = 42; kam.near = 0.5; kam.far = 9000; add_child(kam); kam.make_current()
	jakosc(int(args.get("jakosc", "3")))
	print("wczytane ms ", Time.get_ticks_msec() - t0)
	if args.has("czas"): _przewin(float(args.czas))
	if args.has("widok"):
		var v: PackedStringArray = args.widok.split(",")
		cel = Vector3(float(v[0]), 0, float(v[1])); odl = float(v[2]); kat = float(v[3])
	_kamera(0)
	if args.has("zdjecie"): _zdjecie()

func _zdjecie() -> void:
	for i in int(args.get("klatki", "24")): await get_tree().process_frame
	await RenderingServer.frame_post_draw
	get_viewport().get_texture().get_image().save_png(args.zdjecie)
	print("zdjecie ", args.zdjecie, " rysowan ", RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_DRAW_CALLS_IN_FRAME), " trojkatow ", RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_PRIMITIVES_IN_FRAME))
	get_tree().quit()

func ziemia(x: float, z: float) -> float:
	var gx := clampf((x + 4096.0) / 8.0, 0, 1023.999); var gz := clampf((z + 4096.0) / 8.0, 0, 1023.999)
	var i := int(gx); var j := int(gz); var fx := gx - i; var fz := gz - j; var o := j * 1025 + i
	return lerpf(lerpf(wysokosci[o], wysokosci[o + 1], fx), lerpf(wysokosci[o + 1025], wysokosci[o + 1026], fx), fz)

# ---------------------------------------------------------------- world
func _swiatlo() -> void:
	slonce = DirectionalLight3D.new(); add_child(slonce)
	var k := Vector3(mapa.sun[0], mapa.sun[1] * 0.62, mapa.sun[2]).normalized()
	slonce.look_at_from_position(k, Vector3.ZERO); slonce.light_color = Color(1.0, 0.93, 0.82); slonce.light_energy = 2.4
	slonce.shadow_enabled = true; slonce.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
	slonce.directional_shadow_max_distance = 900; slonce.directional_shadow_split_1 = 0.06; slonce.directional_shadow_split_2 = 0.18; slonce.directional_shadow_split_3 = 0.45
	slonce.directional_shadow_blend_splits = true; slonce.light_angular_distance = 0.5; slonce.shadow_normal_bias = 1.4
	srodowisko = Environment.new(); var we := WorldEnvironment.new(); we.environment = srodowisko; add_child(we)
	var m := ShaderMaterial.new(); m.shader = load("res://niebo.gdshader"); var niebo := Sky.new(); niebo.sky_material = m; niebo.radiance_size = Sky.RADIANCE_SIZE_256
	srodowisko.background_mode = Environment.BG_SKY; srodowisko.sky = niebo; srodowisko.ambient_light_source = Environment.AMBIENT_SOURCE_SKY; srodowisko.ambient_light_sky_contribution = 1.0; srodowisko.ambient_light_energy = 1.35
	srodowisko.tonemap_mode = Environment.TONE_MAPPER_AGX; srodowisko.tonemap_exposure = 1.15
	srodowisko.fog_enabled = true; srodowisko.fog_density = 0.00011; srodowisko.fog_light_color = Color(0.62, 0.7, 0.8); srodowisko.fog_aerial_perspective = 0.55; srodowisko.fog_sun_scatter = 0.15; srodowisko.fog_sky_affect = 0.0
	srodowisko.adjustment_enabled = true; srodowisko.adjustment_contrast = 1.06; srodowisko.adjustment_saturation = 1.12

func jakosc(q: int) -> void:
	srodowisko.ssao_enabled = q >= 2; srodowisko.ssao_radius = 2.2; srodowisko.ssao_intensity = 2.0
	srodowisko.ssil_enabled = q >= 3
	srodowisko.sdfgi_enabled = q >= 3; srodowisko.sdfgi_use_occlusion = true; srodowisko.sdfgi_min_cell_size = 0.8; srodowisko.sdfgi_energy = 1.2
	srodowisko.glow_enabled = q >= 2; srodowisko.glow_intensity = 0.55; srodowisko.glow_bloom = 0.03; srodowisko.glow_hdr_threshold = 1.3
	srodowisko.volumetric_fog_enabled = q >= 3; srodowisko.volumetric_fog_density = 0.0002; srodowisko.volumetric_fog_length = 700; srodowisko.volumetric_fog_anisotropy = 0.6; srodowisko.volumetric_fog_sky_affect = 0.0
	get_viewport().scaling_3d_scale = [0.67, 1.0, 1.0][q - 1]
	if napis: napis.set_meta("q", q)

func _teren() -> void:
	var m := ShaderMaterial.new(); m.shader = load("res://teren.gdshader")
	m.set_shader_parameter("wys", wys_tex); m.set_shader_parameter("kolor", load("res://dane/kolor_calosc.jpg"))
	for i in 4: m.set_shader_parameter("z%d" % i, load("res://dane/ziemia_%d.jpg" % i))
	m.set_shader_parameter("trawa_k", load("res://ziemia/meadow_col.jpg")); m.set_shader_parameter("trawa_n", load("res://ziemia/meadow_nrm.jpg"))
	m.set_shader_parameter("gleba_k", load("res://ziemia/mud_col.jpg")); m.set_shader_parameter("gleba_n", load("res://ziemia/mud_nrm.jpg"))
	m.set_shader_parameter("srodek", Vector2(mapa.srodek[0], mapa.srodek[1])); m.set_shader_parameter("pol", mapa.pol)
	var siatka := PlaneMesh.new(); siatka.size = Vector2(1024, 1024); siatka.subdivide_width = 127; siatka.subdivide_depth = 127; siatka.material = m
	for j in 8:
		for i in 8:
			var k := MeshInstance3D.new(); k.mesh = siatka; k.position = Vector3(-4096 + 512 + i * 1024, 0, -4096 + 512 + j * 1024)
			k.custom_aabb = AABB(Vector3(-512, -40, -512), Vector3(1024, 260, 1024)); k.gi_mode = GeometryInstance3D.GI_MODE_STATIC; add_child(k)
	var w := MeshInstance3D.new(); var wp := PlaneMesh.new(); wp.size = Vector2(8192, 8192); w.mesh = wp
	var wm := ShaderMaterial.new(); wm.shader = load("res://woda.gdshader"); var nt := NoiseTexture2D.new(); nt.seamless = true; nt.as_normal_map = true; nt.width = 512; nt.height = 512; nt.noise = FastNoiseLite.new(); (nt.noise as FastNoiseLite).frequency = 0.02
	wm.set_shader_parameter("szum", nt); wp.material = wm; w.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; add_child(w)

func _mm(mesh: Mesh, tr: Array, kol: Array) -> MultiMeshInstance3D:
	var mm := MultiMesh.new(); mm.transform_format = MultiMesh.TRANSFORM_3D; mm.use_colors = kol.size() > 0; mm.mesh = mesh; mm.instance_count = tr.size()
	for i in tr.size():
		mm.set_instance_transform(i, tr[i])
		if kol.size() > 0: mm.set_instance_color(i, kol[i])
	var n := MultiMeshInstance3D.new(); n.multimesh = mm; return n

func _lisc_mat(src: BaseMaterial3D, wiatr: float, przesw: float, prog := 0.42) -> ShaderMaterial:
	var m := ShaderMaterial.new(); m.shader = load("res://lisc.gdshader"); m.set_shader_parameter("tex", src.albedo_texture)
	m.set_shader_parameter("wiatr", wiatr); m.set_shader_parameter("przeswit", przesw); m.set_shader_parameter("prog", prog); return m

func _czesci() -> void:
	var s: Node = (load("res://dane/czesci.glb") as PackedScene).instantiate(); var uklad: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://dane/uklad.json"))
	for c in s.find_children("*", "MeshInstance3D", true, false): czesci[String(c.name)] = c.mesh
	for nazwa: String in uklad:
		var mesh: Mesh = czesci.get(nazwa)
		if mesh == null: push_warning("brak czesci " + nazwa); continue
		var g: String = uklad[nazwa].grupa
		if g.begins_with("drzewo"): continue
		var m: Array = uklad[nazwa].m; var c: Array = uklad[nazwa].c; var tr := []; var kol := []
		for i in m.size() / 16:
			var o := i * 16
			tr.append(Transform3D(Vector3(m[o], m[o + 1], m[o + 2]), Vector3(m[o + 4], m[o + 5], m[o + 6]), Vector3(m[o + 8], m[o + 9], m[o + 10]), Vector3(m[o + 12], m[o + 13], m[o + 14])))
			if c.size() > 0: kol.append(Color(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]))
		var mat: BaseMaterial3D = mesh.surface_get_material(0)
		if g.begins_with("krzak"):
			mesh.surface_set_material(0, _lisc_mat(mat, 1.2, 0.5))
			# bushes in cells, so that the detail levels switch by distance
			var kom := {}
			for i in tr.size():
				var k := Vector2i(floori(tr[i].origin.x / 96.0), floori(tr[i].origin.z / 96.0))
				if not kom.has(k): kom[k] = [[], []]
				kom[k][0].append(tr[i]); kom[k][1].append(kol[i])
			for k in kom:
				var q := _mm(mesh, kom[k][0], kom[k][1]); q.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
				if g.ends_with("full"): q.visibility_range_end = 260
				else: q.visibility_range_begin = 260; q.visibility_range_end = 2200
				add_child(q)
		else:
			if mat: mat.vertex_color_use_as_albedo = true
			var n := _mm(mesh, tr, kol); n.gi_mode = GeometryInstance3D.GI_MODE_STATIC if g == "dom" else GeometryInstance3D.GI_MODE_DISABLED; add_child(n)
	s.free()

func _drzewa() -> void:
	var c := Vector2(mapa.srodek[0], mapa.srodek[1])
	for nazwa in ["swierk1", "swierk2", "brzoza"]:
		var d := FileAccess.get_file_as_bytes("res://dane/drzewa_%s.f32" % nazwa).to_float32_array()
		var blisko := {}; var daleko := {}
		for i in d.size() / 9:
			var o := i * 9; var p := Vector3(d[o], d[o + 1], d[o + 2])
			var b := Basis(Vector3.UP, d[o + 3]).scaled_local(Vector3(d[o + 4], d[o + 5], d[o + 4])); var t := Transform3D(b, p); var k := Color(d[o + 6], d[o + 7], d[o + 8])
			if maxf(absf(p.x - c.x), absf(p.z - c.y)) < 1100:
				var kb := Vector2i(floori(p.x / 128.0), floori(p.z / 128.0))
				if not blisko.has(kb): blisko[kb] = [[], []]
				blisko[kb][0].append(t); blisko[kb][1].append(k)
			var kd := Vector2i(floori(p.x / 512.0), floori(p.z / 512.0))
			if maxf(absf(p.x - c.x), absf(p.z - c.y)) < 1100: kd = Vector2i(1000 + floori(p.x / 128.0), 1000 + floori(p.z / 128.0))
			if not daleko.has(kd): daleko[kd] = [[], []]
			daleko[kd][0].append(t); daleko[kd][1].append(k)
		var cz := {}
		for n: String in czesci:
			for r in ["full_korona", "full_pien", "lite_korona", "lite_pien", "daleko"]:
				if n.begins_with("drzewo_%s_%s" % [nazwa, r]): cz[r] = czesci[n]
		var iglaste: bool = nazwa != "brzoza"
		for r in ["full_korona", "lite_korona", "daleko"]:
			cz[r].surface_set_material(0, _lisc_mat(cz[r].surface_get_material(0), 0.35, 0.3 if iglaste else 0.55, 0.38 if r == "daleko" else 0.42))
		for r in ["full_pien", "lite_pien"]: (cz[r].surface_get_material(0) as BaseMaterial3D).vertex_color_use_as_albedo = true
		for kb in blisko:
			for r in ["full_korona", "full_pien", "lite_korona", "lite_pien"]:
				var q := _mm(cz[r], blisko[kb][0], blisko[kb][1]); q.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
				if r.begins_with("full"): q.visibility_range_end = 230
				else: q.visibility_range_begin = 230; q.visibility_range_end = 700
				add_child(q)
		for kd in daleko:
			var q := _mm(cz["daleko"], daleko[kd][0], daleko[kd][1]); q.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
			if kd.x > 500: q.visibility_range_begin = 700
			else: q.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			add_child(q)

func _trawa() -> void:
	var st := SurfaceTool.new(); st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for i in 6:
		var a := i * 1.05; var r := 0.16 + 0.08 * (i % 3); var p := Vector3(cos(a) * r, 0, sin(a) * r); var s := Vector3(-sin(a), 0, cos(a)) * 0.03; var g := p * 1.9 + Vector3(0, 0.36 + 0.12 * (i % 2), 0)
		st.add_vertex(p - s); st.add_vertex(p + s); st.add_vertex(g)
	var mesh := st.commit(); trawa_mat = ShaderMaterial.new(); trawa_mat.shader = load("res://trawa.gdshader"); mesh.surface_set_material(0, trawa_mat)
	trawa_mat.set_shader_parameter("wys", wys_tex); trawa_mat.set_shader_parameter("srodek", Vector2(mapa.srodek[0], mapa.srodek[1])); trawa_mat.set_shader_parameter("pol", mapa.pol)
	for i in 4: trawa_mat.set_shader_parameter("z%d" % i, load("res://dane/ziemia_%d.jpg" % i))
	var mm := MultiMesh.new(); mm.transform_format = MultiMesh.TRANSFORM_3D; mm.use_custom_data = true; mm.mesh = mesh; mm.instance_count = 160000
	rng.seed = 5
	for i in mm.instance_count: mm.set_instance_transform(i, Transform3D.IDENTITY); mm.set_instance_custom_data(i, Color(rng.randf(), rng.randf(), rng.randf(), rng.randf()))
	var n := MultiMeshInstance3D.new(); n.multimesh = mm; n.custom_aabb = AABB(Vector3(-4096, -50, -4096), Vector3(8192, 400, 8192)); n.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; n.gi_mode = GeometryInstance3D.GI_MODE_DISABLED; n.name = "Trawa"; add_child(n)

# ---------------------------------------------------------------- units
func _wojsko() -> void:
	var gotowe := {}
	for i in bitwa.units.size():
		var u: Dictionary = bitwa.units[i]; var j := {"i": i, "u": u, "zyje": true}
		if u.inf:
			var plik := "inf_pl" if u.side == 0 else "inf_ru"; j["ludzie"] = []
			for m in int(u.men):
				var z: Node3D = load("res://modele/%s.glb" % plik).instantiate(); add_child(z)
				for q in z.find_children("*", "MeshInstance3D", true, false):
					if q.name == "at" or q.name == "lod": q.queue_free()
					else: q.gi_mode = GeometryInstance3D.GI_MODE_DISABLED; q.extra_cull_margin = 2; _rozjasnij(q, 1.7)
				var ap: AnimationPlayer = z.find_children("*", "AnimationPlayer", true, false)[0]
				if not gotowe.has(plik): _chwyt(z, ap); gotowe[plik] = true
				ap.playback_default_blend_time = 0.2; j.ludzie.append({"n": z, "ap": ap, "klip": ""})
		else:
			var plik: String = KLUCZ[u.key]; var n := Node3D.new(); add_child(n); j["n"] = n
			var g: Node3D = load("res://modele/%s.glb" % plik).instantiate(); g.rotation.y = PI; n.add_child(g)
			var s: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://modele/%s.json" % plik)); var w := {}
			for q in g.find_children("*", "MeshInstance3D", true, false): w[String(q.name)] = q; q.gi_mode = GeometryInstance3D.GI_MODE_DYNAMIC
			for q in w.values(): _rozjasnij(q, clampf(0.15 / maxf(0.02, float(s.get("albedo", 0.12))), 1.0, 2.6))
			w.turret.position = _v(s.turretPivot); w.gun.reparent(w.turret, false); w.gun.position = _v(s.gunPivot)
			j["wieza"] = w.turret; j["lufa"] = w.gun; j["wylot"] = _v(s.muzzle); j["odrzut"] = 0.0; j["baza"] = w.gun.position; j["kurz"] = _kurz(n); j["siatki"] = w.values(); j["norm"] = Vector3.UP
		jedn.append(j)

# The downloaded textures are dark; the game brightens them the same way.
func _rozjasnij(q: MeshInstance3D, k: float) -> void:
	for i in q.mesh.get_surface_count():
		var m: Material = q.mesh.surface_get_material(i)
		if m is BaseMaterial3D and not m.has_meta("jasny"): m.set_meta("jasny", true); m.albedo_color = Color(m.albedo_color.r * k, m.albedo_color.g * k, m.albedo_color.b * k, m.albedo_color.a)

func _v(a: Array) -> Vector3: return Vector3(a[0], a[1], a[2])

# Lays the rifle through both palms in the resting and moving clips (as the game does).
func _chwyt(z: Node3D, ap: AnimationPlayer) -> void:
	var sk: Skeleton3D = z.find_children("*", "Skeleton3D", true, false)[0]
	var nr := func(n: String) -> int:
		for i in sk.get_bone_count():
			if sk.get_bone_name(i).ends_with(n): return i
		return -1
	var rf: int = nr.call("Rifle"); var pr: int = nr.call("RightHand"); var le: int = nr.call("LeftHand")
	if rf < 0 or pr < 0 or le < 0: return
	var dlon := func(b: int) -> Vector3:
		var p := sk.get_bone_global_pose(b).origin; var e := sk.get_bone_global_pose(sk.get_bone_parent(b)).origin; return p + (p - e).normalized() * 0.08 / sk.global_basis.get_scale().x
	ap.play("aim"); ap.seek(ap.get_animation("aim").length * 0.4, true)
	var inv := sk.get_bone_global_pose(rf).affine_inverse(); var uchwyt: Vector3 = inv * (dlon.call(pr) as Vector3); var loze: Vector3 = inv * (dlon.call(le) as Vector3)
	for k: String in DWIE_RECE:
		if not ap.has_animation(k): continue
		var an := ap.get_animation(k); var tp := -1; var to := -1
		for t in an.get_track_count():
			if String(an.track_get_path(t)).ends_with("Rifle"):
				if an.track_get_type(t) == Animation.TYPE_POSITION_3D: tp = t
				elif an.track_get_type(t) == Animation.TYPE_ROTATION_3D: to = t
		var klucze := []; var n := int(an.length * 15) + 1; ap.play(k)
		for i in n:
			var t := minf(i / 15.0, an.length); ap.seek(t, true)
			var r := sk.get_bone_global_pose(rf); var p: Vector3 = dlon.call(pr); var l: Vector3 = dlon.call(le); var g := r * uchwyt
			var q := Quaternion((r * loze - g).normalized(), (l - p).normalized()); var nowy := Transform3D(Basis(q), p) * Transform3D(Basis(), -g) * r
			var lok := sk.get_bone_global_pose(sk.get_bone_parent(rf)).affine_inverse() * nowy; klucze.append([t, lok.origin, lok.basis.get_rotation_quaternion()])
		for t in [tp, to]:
			if t < 0: continue
			for i in range(an.track_get_key_count(t) - 1, -1, -1): an.track_remove_key(t, i)
		for q in klucze:
			if tp >= 0: an.position_track_insert_key(tp, q[0], q[1])
			if to >= 0: an.rotation_track_insert_key(to, q[0], q[2])
	ap.stop()

func _ustaw(t: float, dt: float) -> void:
	var f := clampf(t * bitwa.hz, 0, bitwa.frames.size() - 1.001); var a := int(f); var k := f - a
	for j in jedn:
		var p: Array = bitwa.frames[a][j.i]; var q: Array = bitwa.frames[a + 1][j.i]
		var poz := Vector3(lerpf(p[0], q[0], k), lerpf(p[1], q[1], k), lerpf(p[2], q[2], k)); var kier := lerp_angle(p[3], q[3], k)
		if j.u.inf:
			var b := Basis(Vector3.UP, kier)
			for m in j.ludzie.size():
				var o = 7 + m * 4; var c: Dictionary = j.ludzie[m]; var x := poz + b * Vector3(p[o], 0, p[o + 1]); x.y = ziemia(x.x, x.z)
				c.n.position = x; c.n.rotation.y = kier + (p[4] if absf(p[6]) < 0.6 else 0.0); c.n.visible = p[o + 3] == 0
				var kl: String = bitwa.clips[p[o + 2]]
				if kl != c.klip:
					c.klip = kl; var an: Animation = c.ap.get_animation(kl); an.loop_mode = Animation.LOOP_NONE if kl == "die" else Animation.LOOP_LINEAR
					c.ap.play(kl); if kl != "die": c.ap.seek(fmod(m * 0.37, an.length))
				c.ap.speed_scale = 0.0 if pauza else 1.0
		else:
			var n: Node3D = j.n; var fx := Vector3(sin(kier), 0, cos(kier)); var bok := Vector3(cos(kier), 0, -sin(kier))
			var no := Vector3(ziemia(poz.x - 3, poz.z) - ziemia(poz.x + 3, poz.z), 6, ziemia(poz.x, poz.z - 3) - ziemia(poz.x, poz.z + 3)).normalized(); j.norm = (j.norm as Vector3).lerp(no, 1.0 if dt <= 0 else minf(1, dt * 6)).normalized()
			var gx := bok.slide(j.norm).normalized(); n.transform = Transform3D(Basis(gx, j.norm, gx.cross(j.norm)), poz)
			if j.zyje: j.wieza.rotation.y = lerp_angle(p[4], q[4], k)
			j.odrzut = maxf(0, j.odrzut - dt * 1.6); j.lufa.position = j.baza + Vector3(0, 0, 0.45 * j.odrzut)
			j.kurz.emitting = j.zyje and absf(p[6]) > 2.5 and not pauza
			if j.zyje and p[5] == 0: _zniszcz(j)

func _zniszcz(j: Dictionary) -> void:
	j.zyje = false; var m := StandardMaterial3D.new(); m.albedo_color = Color(0.045, 0.04, 0.035); m.roughness = 0.95; m.metallic = 0.2
	for s in j.siatki: s.material_override = m
	j.wieza.rotation += Vector3(0.05, 0.5, 0.08); j.wieza.position += Vector3(0.25, 0.08, 0.1)
	var o := _czastki(ogien_tex, 40, 1.1, 1.6, 3.2, Color(5.0, 2.0, 0.6), Color(1.2, 0.18, 0.02), 1.7, true); o.position = Vector3(0, 1.6, 0); j.n.add_child(o); o.emitting = true
	var d := _czastki(dym_tex, 150, 13.0, 3.0, 17.0, Color(0.035, 0.032, 0.03, 0.85), Color(0.12, 0.12, 0.12, 0.0), 4.2, false); d.position = Vector3(0, 2.6, 0); j.n.add_child(d); d.preprocess = 10.0 if args.has("zdjecie") else 0.0; d.emitting = true
	var l := OmniLight3D.new(); l.light_color = Color(1, 0.5, 0.18); l.light_energy = 1.5; l.omni_range = 16; l.position = Vector3(0, 3.5, 0); l.set_meta("plomien", true); j.n.add_child(l); l.add_to_group("plomien")

# ---------------------------------------------------------------- effects
func _efekty_przygotuj() -> void:
	dym_tex = _klab(3, 0.9); ogien_tex = _klab(9, 1.5)
	smuga_mesh = BoxMesh.new(); smuga_mesh.size = Vector3(0.12, 0.12, 1); smuga_mat = StandardMaterial3D.new(); smuga_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED; smuga_mat.emission_enabled = true; smuga_mat.albedo_color = Color(1, 0.7, 0.35); smuga_mat.emission = Color(1, 0.55, 0.2); smuga_mat.emission_energy_multiplier = 9; smuga_mesh.material = smuga_mat
	for n in ["cannon1", "cannon2", "cannon3", "blast1", "blast2", "blast3", "gun1", "gun2", "mg1", "mg2", "mg3", "rifle1", "rifle2", "rifle3", "howitzer1", "rocket1", "wreck1"]: dzwieki[n] = load("res://dzwiek/%s.mp3" % n)
	var pt := AudioStreamPlayer.new(); pt.stream = load("res://dzwiek/birds.mp3"); pt.volume_db = -22; add_child(pt); pt.finished.connect(pt.play); pt.play()

# A soft, ragged puff: noise inside a round mask; the normal map lets the sun shade the smoke.
func _klab(ziarno: int, moc: float) -> ImageTexture:
	var s := FastNoiseLite.new(); s.seed = ziarno; s.frequency = 0.017; s.fractal_octaves = 5; var im := Image.create(192, 192, true, Image.FORMAT_RGBA8)
	for y in 192:
		for x in 192:
			var r := Vector2(x - 96, y - 96).length() / 96.0; var n := s.get_noise_2d(x, y) * 0.5 + 0.5; var a := clampf((1.0 - r) * 1.7 - (1.0 - n) * moc * 0.9 + 0.12, 0, 1); a = a * a * (3 - 2 * a) * clampf((1 - r) * 6, 0, 1)
			var w := clampf(0.72 + n * 0.5, 0, 1); im.set_pixel(x, y, Color(w, w, w, a))
	im.generate_mipmaps(); return ImageTexture.create_from_image(im)

func _czastki(tex: Texture2D, ile: int, zycie: float, od: float, do_: float, k0: Color, k1: Color, unos: float, swieci: bool) -> GPUParticles3D:
	var p := GPUParticles3D.new(); p.amount = ile; p.lifetime = zycie; p.emitting = false; p.visibility_aabb = AABB(Vector3(-60, -10, -60), Vector3(120, 140, 120)); p.gi_mode = GeometryInstance3D.GI_MODE_DISABLED; p.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var m := ParticleProcessMaterial.new(); m.direction = Vector3.UP; m.spread = 22; m.initial_velocity_min = unos * 0.6; m.initial_velocity_max = unos * 1.3; m.gravity = Vector3(1.1, 0.1, 0.4) if not swieci else Vector3(0.6, 1.2, 0.2); m.damping_min = 0.1; m.damping_max = 0.3
	m.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE; m.emission_sphere_radius = od * 0.4; m.angle_min = 0; m.angle_max = 360; m.angular_velocity_min = -14; m.angular_velocity_max = 14
	var c := Curve.new(); c.max_value = 1; c.add_point(Vector2(0, od / do_)); c.add_point(Vector2(1, 1)); var ct := CurveTexture.new(); ct.curve = c; m.scale_curve = ct; m.scale_min = do_ * 0.75; m.scale_max = do_ * 1.2
	var g := Gradient.new(); g.set_color(0, k0); g.set_color(1, Color(k1, 0.0)); g.add_point(0.35, Color(k0.lerp(k1, 0.35), k0.a)); var gt := GradientTexture1D.new(); gt.gradient = g; gt.use_hdr = true; m.color_ramp = gt; p.process_material = m
	var q := QuadMesh.new(); var s := StandardMaterial3D.new(); s.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA; s.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES; s.billboard_keep_scale = true; s.vertex_color_use_as_albedo = true; s.albedo_texture = tex; s.cull_mode = BaseMaterial3D.CULL_DISABLED; s.proximity_fade_enabled = true; s.proximity_fade_distance = 1.5
	if swieci: s.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED; s.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	else: s.shading_mode = BaseMaterial3D.SHADING_MODE_PER_VERTEX; s.roughness = 1.0; s.specular_mode = BaseMaterial3D.SPECULAR_DISABLED; s.backlight_enabled = true; s.backlight = Color(0.25, 0.25, 0.25)
	q.material = s; p.draw_pass_1 = q; return p

func _kurz(n: Node3D) -> GPUParticles3D:
	var k := _czastki(dym_tex, 36, 3.0, 1.0, 5.5, Color(0.5, 0.42, 0.31, 0.28), Color(0.55, 0.48, 0.38, 0), 0.9, false); k.position = Vector3(0, 0.4, -3.2); n.add_child(k); return k

func _raz(p: GPUParticles3D, x: Vector3, wybuchowo := 1.0) -> void:
	p.one_shot = true; p.explosiveness = wybuchowo; p.position = x; add_child(p); p.emitting = true
	get_tree().create_timer(p.lifetime + 0.5).timeout.connect(p.queue_free)

func _blysk(x: Vector3, moc: float, zasieg: float) -> void:
	var l := OmniLight3D.new(); l.position = x; l.light_color = Color(1, 0.66, 0.32); l.light_energy = moc; l.omni_range = zasieg; add_child(l); var t := create_tween(); t.tween_property(l, "light_energy", 0.0, 0.22); t.tween_callback(l.queue_free)

func _wybuch(x: Vector3, r: float) -> void:
	_blysk(x + Vector3(0, r * 0.4, 0), 14 * r, 12 * r)
	_raz(_czastki(ogien_tex, 16, 0.45, r * 0.5, r * 2.2, Color(9, 4.2, 1.5), Color(2, 0.35, 0.05), r * 2.2, true), x + Vector3(0, r * 0.3, 0))
	var z := _czastki(dym_tex, 34, 3.4, r * 0.7, r * 3.4, Color(0.16, 0.12, 0.085, 0.9), Color(0.3, 0.26, 0.21, 0), r * 3.6, false); (z.process_material as ParticleProcessMaterial).gravity = Vector3(0.8, -1.6, 0.3); (z.process_material as ParticleProcessMaterial).spread = 34; (z.process_material as ParticleProcessMaterial).damping_max = r * 1.2; _raz(z, x, 0.95)
	# clods of earth
	var g := GPUParticles3D.new(); g.amount = 40; g.lifetime = 2.2; g.visibility_aabb = AABB(Vector3(-40, -10, -40), Vector3(80, 60, 80)); var m := ParticleProcessMaterial.new(); m.direction = Vector3.UP; m.spread = 48; m.initial_velocity_min = 5 * sqrt(r); m.initial_velocity_max = 13 * sqrt(r); m.gravity = Vector3(0, -9.8, 0); m.scale_min = 0.08; m.scale_max = 0.35; m.angular_velocity_max = 400; g.process_material = m
	var b := BoxMesh.new(); b.size = Vector3(1, 0.7, 0.8); var bm := StandardMaterial3D.new(); bm.albedo_color = Color(0.13, 0.09, 0.055); b.material = bm; g.draw_pass_1 = b; _raz(g, x)
	var d := Decal.new(); d.texture_albedo = load("res://ziemia/crater.webp"); d.texture_normal = load("res://ziemia/crater_n.webp"); d.size = Vector3(r * 3, 6, r * 3); d.position = x; d.rotation.y = rng.randf() * TAU; d.normal_fade = 0.2; d.distance_fade_enabled = true; d.distance_fade_begin = 900; add_child(d)

func _dzwiek(n: String, x: Vector3, db: float) -> void:
	if args.has("zdjecie") or args.has("cicho"): return
	var a := AudioStreamPlayer3D.new(); a.stream = dzwieki[n]; a.position = x; a.volume_db = db; a.unit_size = 60; a.max_distance = 3000; a.pitch_scale = rng.randf_range(0.93, 1.07); add_child(a); a.play(); a.finished.connect(a.queue_free)

func _pocisk(a: Vector3, b: Vector3, v: float, gr: float) -> void:
	var m := MeshInstance3D.new(); m.mesh = smuga_mesh; m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; add_child(m)
	var d := a.distance_to(b)
	if d < 1: m.queue_free(); return
	m.look_at_from_position(a, b, Vector3.UP if absf((b - a).normalized().y) < 0.98 else Vector3.RIGHT); m.scale = Vector3(gr, gr, minf(d, v * 0.02)); var t := create_tween(); t.tween_property(m, "position", b, d / v); t.tween_callback(m.queue_free)

func _wg_id(id: int) -> Dictionary:
	for j in jedn: if int(j.u.id) == id: return j
	return {}

func _zdarzenie(e: Dictionary) -> void:
	var x := Vector3(e.get("x", 0), e.get("y", 0), e.get("z", 0))
	match e.t:
		"shot":
			var j := _wg_id(int(e.unitId)); var k: String = e.kind
			if j.is_empty(): return
			if not j.u.inf and k != "smallarms" and k != "mg":
				x = j.lufa.global_transform * (j.wylot as Vector3); j.odrzut = 1.0; var duzy: bool = k in ["cannon", "tank", "apfsds", "heat", "gun", "howitzer"] and not j.u.key in ["bmp3", "borsuk"]
				_blysk(x, 40 if duzy else 12, 34 if duzy else 16)
				var pr: Vector3 = -j.lufa.global_basis.z.normalized(); var o := _czastki(ogien_tex, 9, 0.16, 0.7, 2.8 if duzy else 1.1, Color(12, 6.5, 2.5), Color(3, 0.7, 0.1), 5, true); (o.process_material as ParticleProcessMaterial).direction = pr; _raz(o, x)
				if duzy:
					var d := _czastki(dym_tex, 26, 2.8, 1.4, 6.5, Color(0.55, 0.52, 0.47, 0.5), Color(0.6, 0.58, 0.55, 0), 6, false); (d.process_material as ParticleProcessMaterial).direction = pr; (d.process_material as ParticleProcessMaterial).damping_max = 5; _raz(d, x + pr * 2)
					var kz := _czastki(dym_tex, 22, 2.6, 2, 8, Color(0.5, 0.42, 0.31, 0.4), Color(0.55, 0.48, 0.38, 0), 1.6, false); (kz.process_material as ParticleProcessMaterial).spread = 85; _raz(kz, Vector3(x.x, ziemia(x.x, x.z) + 0.4, x.z))
					_dzwiek("howitzer1" if k == "howitzer" else "cannon%d" % rng.randi_range(1, 3), x, 6)
				else: _dzwiek("rocket1" if k == "atgm" else "gun%d" % rng.randi_range(1, 2), x, 0)
			else:
				_blysk(x + Vector3(0, 0.2, 0), 3, 7); _dzwiek(("rifle%d" if j.u.inf else "mg%d") % rng.randi_range(1, 3), x, -6)
		"tracer":
			var a := x; var b := Vector3(e.tx, e.ty, e.tz); get_tree().create_timer(maxf(0.01, e.get("delay", 0.0))).timeout.connect(_pocisk.bind(a, b, 650.0, 0.8))
		"impact", "bomb":
			x.y = ziemia(x.x, x.z); var r := clampf(float(e.get("size", 2.0)), 0.4, 6.0)
			if r < 0.9: _raz(_czastki(dym_tex, 6, 1.1, 0.3, 1.8, Color(0.36, 0.29, 0.21, 0.5), Color(0.4, 0.34, 0.27, 0), 1.6, false), x)
			else: _wybuch(x, clampf(r * 0.8, 1.2, 4.0)); _dzwiek("blast%d" % rng.randi_range(1, 3), x, 5)
		"hit": _blysk(x, 16, 14); _raz(_czastki(ogien_tex, 12, 0.3, 0.4, 1.9, Color(11, 6, 2.4), Color(3, 0.7, 0.1), 6, true), x)
		"aps": _wybuch(x, 1.2)
		"smoke":
			var d := _czastki(dym_tex, 46, 16, 3, 15 if e.big else 9, Color(0.82, 0.83, 0.85, 0.75), Color(0.85, 0.86, 0.88, 0), 1.0, false); (d.process_material as ParticleProcessMaterial).spread = 80; x.y = ziemia(x.x, x.z) + 1; _raz(d, x, 0.4)
		"death": _wybuch(Vector3(x.x, ziemia(x.x, x.z) + 1, x.z), 3.2) if not _wg_id(int(e.unitId)).u.inf else null; _dzwiek("wreck1", x, 6)

func _przewin(t: float) -> void:
	# skip ahead: events of the last seconds are played, older ones only leave their craters and wrecks
	czas = maxf(0, t - 0.05)
	while nr_zd < bitwa.events.size() and bitwa.events[nr_zd].at < czas - 2.0:
		var e: Dictionary = bitwa.events[nr_zd]; nr_zd += 1
		if e.t == "impact" and e.size >= 0.9:
			var d := Decal.new(); d.texture_albedo = load("res://ziemia/crater.webp"); d.texture_normal = load("res://ziemia/crater_n.webp"); var r := clampf(float(e.size) * 0.8, 1.2, 4.0) * 3; d.size = Vector3(r, 6, r); d.position = Vector3(e.x, ziemia(e.x, e.z), e.z); d.rotation.y = rng.randf() * TAU; add_child(d)

# ---------------------------------------------------------------- frame
func _process(dt: float) -> void:
	if args.has("zdjecie"): dt = 1.0 / 30.0
	if not pauza: czas += dt
	if czas >= bitwa.frames.size() / float(bitwa.hz) - 0.2: get_tree().reload_current_scene(); return
	while nr_zd < bitwa.events.size() and bitwa.events[nr_zd].at <= czas: _zdarzenie(bitwa.events[nr_zd]); nr_zd += 1
	_ustaw(czas, 0.0 if pauza else dt)
	for l in get_tree().get_nodes_in_group("plomien"): l.light_energy = 1.3 + 0.8 * sin(czas * 17 + l.get_instance_id() % 7) * sin(czas * 7.3)
	_kamera(dt)
	if napis: napis.text = "Godot  %d kl/s   %s   %02d:%02d   jakość %d (1/2/3)\nWSAD ruch, kółko zbliżenie, Q/E obrót, C film, spacja pauza, R od nowa, Esc koniec" % [Engine.get_frames_per_second(), get_window().size, int(czas) / 60, int(czas) % 60, napis.get_meta("q", 3)]

func _kamera(dt: float) -> void:
	if film:
		var t := czas * 0.05; kat = 0.75 + sin(t) * 0.8; odl = 130 + 90 * sin(t * 1.7); cel = cel.lerp(Vector3(mapa.srodek[0], 0, mapa.srodek[1]) + Vector3(sin(t * 1.3) * 90, 0, cos(t) * 90), minf(1, dt))
	else:
		var r := Vector2(Input.get_axis("ui_left", "ui_right") + float(Input.is_key_pressed(KEY_D)) - float(Input.is_key_pressed(KEY_A)), Input.get_axis("ui_up", "ui_down") + float(Input.is_key_pressed(KEY_S)) - float(Input.is_key_pressed(KEY_W)))
		kat += (float(Input.is_key_pressed(KEY_E)) - float(Input.is_key_pressed(KEY_Q))) * dt * 1.4
		cel += Basis(Vector3.UP, kat) * Vector3(r.x, 0, r.y) * dt * odl * 0.9
	var y := ziemia(cel.x, cel.z); var poch := lerpf(0.16, 1.0, smoothstep(12.0, 420.0, odl))
	var p := Vector3(cel.x, y + 1.5, cel.z) + Basis(Vector3.UP, kat) * Vector3(0, sin(poch), cos(poch)) * odl; p.y = maxf(p.y, ziemia(p.x, p.z) + 1.6)
	var patrz := Vector3(cel.x, y + 1.5, cel.z)
	if args.has("kamera"):
		var k: PackedFloat64Array = args.kamera.split_floats(","); p = Vector3(k[0], k[1], k[2]); patrz = Vector3(k[3], k[4], k[5]); kam.fov = k[6]
	kam.look_at_from_position(p, patrz); trawa_mat.set_shader_parameter("oko", p)

func _hud() -> void:
	var c := CanvasLayer.new(); add_child(c); napis = Label.new(); napis.position = Vector2(14, 10); napis.add_theme_font_size_override("font_size", 17); napis.add_theme_constant_override("outline_size", 5); napis.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.8)); c.add_child(napis); c.visible = not args.has("zdjecie")

func _unhandled_input(e: InputEvent) -> void:
	if e is InputEventMouseButton and e.pressed:
		if e.button_index == MOUSE_BUTTON_WHEEL_UP: odl = maxf(12, odl * 0.88)
		elif e.button_index == MOUSE_BUTTON_WHEEL_DOWN: odl = minf(1800, odl / 0.88)
	elif e is InputEventMouseMotion:
		if e.button_mask & MOUSE_BUTTON_MASK_RIGHT: kat -= e.relative.x * 0.005
		elif e.button_mask & (MOUSE_BUTTON_MASK_LEFT | MOUSE_BUTTON_MASK_MIDDLE): cel -= Basis(Vector3.UP, kat) * Vector3(e.relative.x, 0, e.relative.y) * odl * 0.0011
	elif e is InputEventKey and e.pressed and not e.echo:
		match e.keycode:
			KEY_SPACE: pauza = not pauza
			KEY_R: get_tree().reload_current_scene()
			KEY_C: film = not film
			KEY_1: jakosc(1)
			KEY_2: jakosc(2)
			KEY_3: jakosc(3)
			KEY_ESCAPE: get_tree().quit()
