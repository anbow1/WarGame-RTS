class_name Land extends Node3D
## The battlefield drawn from the rules' map message: ground, water and roads here, woods in forest.gd,
## houses, bridges and small things in village.gd.

var half := 4096.0
var info := {}
var ground_picture: ImageTexture
var forest: Forest
var village: Village
var roadside: Roadside
var grass: Grass
var _material: ShaderMaterial
var _heights: PackedFloat32Array
var _grid := 1025
var _cell := 8.0
var _lane: PackedByteArray
var _aux: PackedByteArray
var _water := 0.0
var height_picture: ImageTexture

func build(header: Dictionary, data: PackedByteArray) -> void:
	info = header; half = header.size / 2.0; _grid = int(header.gridN); _cell = header.cell; _water = header.water
	_heights = part(data, "heights").to_float32_array()
	forest = Forest.new(); add_child(forest)
	var kinds := {}
	for k in ["spruce1", "spruce2", "broadleaf"]: kinds[k] = part(data, "trees_" + k).to_float32_array()
	_aux = part(data, "aux"); _lane = part(data, "lane"); forest.free = off_road; forest.ground = height; forest.build(kinds, part(data, "bushes").to_float32_array())
	_ground(data)
	grass = Grass.new(); add_child(grass); grass.build(self, _material)
	village = Village.new(); add_child(village); var props := part(data, "props").to_float32_array(); var names: Array = info.propModels.duplicate(); var first := names.size()
	roadside = Roadside.new(); add_child(roadside); var more := part(data, "roadside").to_float32_array()
	roadside.take(self, more.duplicate(), part(data, "wires").to_float32_array(), props.size() / 5)
	for i in range(0, more.size(), 5): more[i] += first
	props.append_array(more); names.append_array(roadside.models.map(func(n: String) -> String: return "road/" + n)); village.roadside = roadside; village.build(self, props, names); roadside.hang()

func part(data: PackedByteArray, name_: String) -> PackedByteArray:
	var p: Dictionary = info.parts[name_]
	return data.slice(int(p.at), int(p.at) + int(p.bytes))

func height(x: float, z: float) -> float:
	var gx := clampf((x + half) / _cell, 0, _grid - 1.001); var gz := clampf((z + half) / _cell, 0, _grid - 1.001)
	var i := int(gx); var j := int(gz); var fx := gx - i; var fz := gz - j; var o := j * _grid + i
	return lerpf(lerpf(_heights[o], _heights[o + 1], fx), lerpf(_heights[o + _grid], _heights[o + _grid + 1], fx), fz)

## The ground of a mission; what lies outside is darker.
func show_area(a: Rect2) -> void: _material.set_shader_parameter("area", Vector4(a.position.x, a.position.y, a.end.x, a.end.y))

func water_level() -> float: return _water
func ground_look(what: String) -> Variant: return _material.get_shader_parameter(what)
var _river: ShaderMaterial
static var _mirrors: Shader
## How well the water mirrors the banks, as "mirror" in Settings.OPTIONS.
func mirror(how: int) -> void:
	if how > 0 and not _mirrors: _mirrors = Shader.new(); _mirrors.code = (load("res://water.gdshader") as Shader).code.replace("/*MIRROR*/", "#define MIRROR")
	_river.shader = _mirrors if how > 0 else load("res://water.gdshader"); _river.set_shader_parameter("steps", [0, 18, 26, 34][how])

func normal(x: float, z: float, r := 3.0) -> Vector3: return Vector3(height(x - r, z) - height(x + r, z), 2 * r, height(x, z - r) - height(x, z + r)).normalized()

## 0 in the open, 1 on a dirt road, 2 on a street.
func road_kind(x: float, z: float) -> int:
	var n := int(info.groundN); var o := (clampi(int((z + half) / half / 2 * n), 0, n - 1) * n + clampi(int((x + half) / half / 2 * n), 0, n - 1))
	if _aux[o * 4] > 60: return 0
	return 2 if _aux[o * 4 + 1] > 128 else 1

## At least 6 m from the middle of any road.
func off_road(x: float, z: float) -> bool:
	var n := int(info.groundN); var i := clampi(int((x + half) / half / 2 * n), 0, n - 1); var j := clampi(int((z + half) / half / 2 * n), 0, n - 1)
	return absi(_lane[(j * n + i) * 2] - 128) > 95

## Where a ray meets the ground or the water, or null.
func ray(from: Vector3, dir: Vector3) -> Variant:
	if dir.y > -0.001: return null
	var t := maxf(0.0, (from.y - 260.0) / -dir.y); var last := t
	for i in 600:
		var p := from + dir * t; var h := maxf(height(p.x, p.z), _water)
		if p.y <= h:
			for k in 12:
				var m := (last + t) / 2; var q := from + dir * m
				if q.y <= maxf(height(q.x, q.z), _water): t = m
				else: last = m
			return from + dir * t
		last = t; t += maxf(2.0, (p.y - h) * 0.5)
		if absf(p.x) > half * 3 or absf(p.z) > half * 3: return null
	return null

func _picture(bytes: PackedByteArray, n: int, mipmaps: bool) -> ImageTexture:
	var im := Image.create_from_data(n, n, false, Image.FORMAT_RGBA8, bytes)
	if mipmaps: im.generate_mipmaps()
	return ImageTexture.create_from_image(im)

func _ground(data: PackedByteArray) -> void:
	var m := ShaderMaterial.new(); m.shader = load("res://terrain.gdshader"); _material = m
	ground_picture = _picture(part(data, "ground"), int(info.groundN), true)
	height_picture = ImageTexture.create_from_image(Image.create_from_data(_grid, _grid, false, Image.FORMAT_RF, part(data, "heights"))); m.set_shader_parameter("heights", height_picture)
	m.set_shader_parameter("ground", ground_picture)
	m.set_shader_parameter("aux", _picture(part(data, "aux"), int(info.groundN), false))
	var n := int(info.groundN); m.set_shader_parameter("lane", ImageTexture.create_from_image(Image.create_from_data(n, n, false, Image.FORMAT_RG8, _lane)))
	m.set_shader_parameter("woods", forest.mask); m.set_shader_parameter("map_seed", int(info.seed))
	for t in [["grass", "ground/meadow"], ["soil", "ground/mud"], ["track", "ground/track"]]:
		m.set_shader_parameter(t[0] + "_c", load("res://%s_col.jpg" % t[1]))
		if t[0] != "track": m.set_shader_parameter(t[0] + "_n", load("res://%s_nrm.jpg" % t[1]))
	m.set_shader_parameter("moss_c", load("res://forest/forrest_ground_01_k.webp")); m.set_shader_parameter("needles_c", load("res://forest/forrest_ground_03_k.webp"))
	var plate := PlaneMesh.new(); plate.size = Vector2(1024, 1024); plate.subdivide_width = 127; plate.subdivide_depth = 127; plate.material = m
	for j in 8:
		for i in 8:
			var k := MeshInstance3D.new(); k.mesh = plate; k.position = Vector3(-half + 512 + i * 1024, 0, -half + 512 + j * 1024)
			k.custom_aabb = AABB(Vector3(-512, -60, -512), Vector3(1024, 360, 1024)); add_child(k)
	var w := MeshInstance3D.new(); var sheet := PlaneMesh.new(); sheet.size = Vector2(half * 2, half * 2); w.mesh = sheet; w.position.y = _water
	var wm := ShaderMaterial.new(); wm.shader = load("res://water.gdshader"); _river = wm
	var waves := NoiseTexture2D.new(); waves.seamless = true; waves.as_normal_map = true; waves.width = 512; waves.height = 512
	var noise := FastNoiseLite.new(); noise.frequency = 0.02; waves.noise = noise
	wm.set_shader_parameter("waves", waves); wm.set_shader_parameter("heights", m.get_shader_parameter("heights")); sheet.material = wm; w.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; add_child(w)
