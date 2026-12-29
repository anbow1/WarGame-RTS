class_name Marks extends Node3D
## What the fight leaves on the ground: belt and tyre tracks, craters, scorched earth, and trodden grass.

## how far (m) a vehicle drives between two imprints when straight on, and when turning
const STEP := 4.5
const BEND := 1.2
## squares of the picture of trodden ground: 16 x 16 of 512 m, 2 m to a point
const TILES := 16
const POINTS := 256

class Ring:
	var multi: MultiMesh
	var next := 0
	func put(t: Transform3D, own: Color) -> void: multi.set_instance_transform(next, t); multi.set_instance_custom_data(next, own); next = (next + 1) % multi.instance_count

var land: Land
var battle: Battle
var tracks: Ring
var craters: Ring
var scorches: Ring
var trodden: Texture2DArray
var _pictures: Array[Image] = []
var _changed := {}
var _was := {}

func build() -> void:
	var plate := PlaneMesh.new(); plate.size = Vector2.ONE; plate.subdivide_depth = 1
	tracks = _ring(plate, 40000, 0); craters = _ring(_bowl(), 700, 1, "crater"); var wide := PlaneMesh.new(); wide.size = Vector2.ONE; wide.subdivide_depth = 5; wide.subdivide_width = 5; scorches = _ring(wide, 320, 2, "scorch")
	var none := Image.create_empty(POINTS, POINTS, false, Image.FORMAT_L8); var all: Array[Image] = []
	for i in TILES * TILES: all.append(none); _pictures.append(null)
	trodden = Texture2DArray.new(); trodden.create_from_images(all); land.grass.show_trodden(trodden)

func _ring(mesh: Mesh, most: int, kind: int, picture := "") -> Ring:
	var r := Ring.new(); var m := ShaderMaterial.new(); m.shader = load("res://mark.gdshader"); m.set_shader_parameter("heights", land.height_picture); m.set_shader_parameter("kind", kind); m.render_priority = kind - 5
	if picture != "":
		m.set_shader_parameter("picture", load("res://ground/%s.webp" % picture))
		if kind == 1: m.set_shader_parameter("relief", load("res://ground/crater_n.webp"))
	r.multi = MultiMesh.new(); r.multi.transform_format = MultiMesh.TRANSFORM_3D; r.multi.use_custom_data = true; r.multi.mesh = mesh; r.multi.instance_count = most
	var none := Transform3D(Basis.from_scale(Vector3.ZERO), Vector3(0, -50, 0))
	for i in most: r.multi.set_instance_transform(i, none)
	var n := MultiMeshInstance3D.new(); n.multimesh = r.multi; n.material_override = m; n.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; n.gi_mode = GeometryInstance3D.GI_MODE_DISABLED; n.custom_aabb = AABB(Vector3(-5000, -100, -5000), Vector3(10000, 600, 10000)); add_child(n); return r

# A disc with a raised, slightly uneven rim, one metre across (craterGeometry in src/rts/render/decals.ts).
func _bowl() -> ArrayMesh:
	const N := 28; var rings := [[0.0, 0.004], [0.1, 0.004], [0.16, 0.006], [0.215, 0.026], [0.255, 0.04], [0.31, 0.022], [0.4, 0.006], [0.5, 0.0]]
	var v := PackedVector3Array(); var u := PackedVector2Array(); var idx := PackedInt32Array()
	for k in rings.size():
		for i in N:
			var a := TAU * i / N; var r: float = rings[k][0]; var h: float = rings[k][1]; if h > 0.01: h *= 1.0 + 0.35 * sin(a * 3 + 1) + 0.2 * sin(a * 7)
			v.append(Vector3(cos(a) * r, h, sin(a) * r)); u.append(Vector2(0.5 + cos(a) * r, 0.5 + sin(a) * r))
			if k > 0: var j := (i + 1) % N; var c := (k - 1) * N; idx.append_array([c + i, c + j, c + N + i, c + j, c + N + j, c + N + i])
	var s := SurfaceTool.new(); s.begin(Mesh.PRIMITIVE_TRIANGLES)
	for i in v.size(): s.set_uv(u[i]); s.add_vertex(v[i])
	for i in idx: s.add_index(i)
	s.generate_normals(); s.generate_tangents(); return s.commit()

func crater(x: Vector3, width: float) -> void:
	# burst on a roof, in the air or in the river
	if absf(x.y - land.height(x.x, x.z)) > 3.0 or x.y < land.water_level() + 0.3: return
	craters.put(Transform3D(Basis(Vector3.UP, randf() * TAU) * Basis.from_scale(Vector3.ONE * width), Vector3(x.x, 0, x.z)), Color(0, 0, 1, 0)); tread(x.x, x.z, width * 0.34, 255)

func scorch(x: Vector3, width: float) -> void:
	scorches.put(Transform3D(Basis(Vector3.UP, randf() * TAU) * Basis.from_scale(Vector3(width, 1, width)), Vector3(x.x, 0, x.z)), Color(0, 0, 1, 0)); tread(x.x, x.z, width * 0.32, 255)

## The grass within `r` metres is pressed down, 255 is bare earth.
func tread(x: float, z: float, r: float, deep: int) -> void:
	var n := TILES * POINTS; var px := (x + land.half) / land.half / 2 * n; var pz := (z + land.half) / land.half / 2 * n; var k := maxf(0.75, r / land.half / 2 * n)
	for j in range(maxi(0, floori(pz - k)), mini(n - 1, ceili(pz + k)) + 1):
		for i in range(maxi(0, floori(px - k)), mini(n - 1, ceili(px + k)) + 1):
			if Vector2(i + 0.5 - px, j + 0.5 - pz).length() > k: continue
			var t := (j / POINTS) * TILES + i / POINTS
			if _pictures[t] == null: _pictures[t] = Image.create_empty(POINTS, POINTS, false, Image.FORMAT_L8)
			var im := _pictures[t]; var a := i % POINTS; var b := j % POINTS
			if im.get_pixel(a, b).r8 < deep: im.set_pixel(a, b, Color8(deep, deep, deep)); _changed[t] = true

## Imprints behind everything that drives, seen or not: the camera may turn there later.
func update() -> void:
	for id: int in battle.unit_ids():
		if not battle.cards.has(id): continue
		var c: Dictionary = battle.cards[id]
		if c.cls == "infantry" or c.cls == "heli" or not battle.unit_flag(id, Battle.Flag.ALIVE): continue
		var p := battle.unit_pos(id); var at := Vector2(p.x, p.z); var was: Array = _was.get(id, [])
		if was.is_empty(): _was[id] = [at, battle.unit_heading(id)]; continue
		var way: Vector2 = at - was[0]; var d := way.length()
		if d < BEND: continue
		var yaw := battle.unit_heading(id)
		if d < STEP and absf(angle_difference(was[1], yaw)) < 0.07: continue
		_was[id] = [at, yaw]
		if d > 90.0: continue
		var road := land.road_kind(p.x, p.z)
		# no marks on a bridge, in the water or on paving
		if road == 2 or p.y > land.height(p.x, p.z) + 0.8 or p.y < land.water_level() + 0.4: continue
		var wide: float = c.size[1]; var belts: bool = c.tracked; var band := minf(0.62, wide * 0.18) if belts else 0.36
		# fast ones at a low frame rate leave several at once
		var n := ceili(d / (STEP * 1.2)); var long := d / n
		for i in n:
			var mid: Vector2 = was[0] + way * (i + 0.5) / n
			tracks.put(Transform3D(Basis(Vector3.UP, atan2(way.x, way.y)) * Basis.from_scale(Vector3(wide * 0.98, 1, long + 0.12)), Vector3(mid.x, 0, mid.y)), Color(band / wide, 1.0 if belts else 0.0, 0.42 if road == 1 else (0.8 if belts else 0.62), long))
			if road == 0: tread(mid.x, mid.y, wide * 0.5, 190 if belts else 150)
	var left := 3
	for t: int in _changed.keys():
		if left == 0: break
		left -= 1; trodden.update_layer(_pictures[t], t); _changed.erase(t)
