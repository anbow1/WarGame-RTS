class_name Land extends Node3D
## The battlefield drawn from the rules' map message: ground, water, roads, houses, bridges and woods.
## Houses are plain blocks with roofs for now; the downloaded ones come in stage J2 (docs/PLAN-GODOT.md).

const ROOFS := [Color(0.42, 0.17, 0.12), Color(0.33, 0.14, 0.11), Color(0.25, 0.24, 0.24), Color(0.38, 0.25, 0.17)]
const WALLS := [Color(0.76, 0.72, 0.62), Color(0.7, 0.62, 0.5), Color(0.62, 0.63, 0.6), Color(0.58, 0.44, 0.36), Color(0.8, 0.78, 0.72)]

var half := 4096.0
var info := {}
var ground_picture: ImageTexture
var forest: Forest
var _heights: PackedFloat32Array
var _grid := 1025
var _cell := 8.0
var _water := 0.0
var _walls: MultiMeshInstance3D
var _roofs: MultiMeshInstance3D

func build(header: Dictionary, data: PackedByteArray) -> void:
	info = header; half = header.size / 2.0; _grid = int(header.gridN); _cell = header.cell; _water = header.water
	_heights = part(data, "heights").to_float32_array()
	forest = Forest.new(); add_child(forest)
	var kinds := {}
	for k in ["spruce1", "spruce2", "broadleaf"]: kinds[k] = part(data, "trees_" + k).to_float32_array()
	forest.build(kinds)
	_ground(data)
	_houses()
	_bridges()

func part(data: PackedByteArray, name_: String) -> PackedByteArray:
	var p: Dictionary = info.parts[name_]
	return data.slice(int(p.at), int(p.at) + int(p.bytes))

func height(x: float, z: float) -> float:
	var gx := clampf((x + half) / _cell, 0, _grid - 1.001); var gz := clampf((z + half) / _cell, 0, _grid - 1.001)
	var i := int(gx); var j := int(gz); var fx := gx - i; var fz := gz - j; var o := j * _grid + i
	return lerpf(lerpf(_heights[o], _heights[o + 1], fx), lerpf(_heights[o + _grid], _heights[o + _grid + 1], fx), fz)

func normal(x: float, z: float, r := 3.0) -> Vector3: return Vector3(height(x - r, z) - height(x + r, z), 2 * r, height(x, z - r) - height(x, z + r)).normalized()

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
	var m := ShaderMaterial.new(); m.shader = load("res://terrain.gdshader")
	ground_picture = _picture(part(data, "ground"), int(info.groundN), true)
	m.set_shader_parameter("heights", ImageTexture.create_from_image(Image.create_from_data(_grid, _grid, false, Image.FORMAT_RF, part(data, "heights"))))
	m.set_shader_parameter("ground", ground_picture)
	m.set_shader_parameter("aux", _picture(part(data, "aux"), int(info.groundN), false))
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
	var wm := ShaderMaterial.new(); wm.shader = load("res://water.gdshader")
	var waves := NoiseTexture2D.new(); waves.seamless = true; waves.as_normal_map = true; waves.width = 512; waves.height = 512
	var noise := FastNoiseLite.new(); noise.frequency = 0.02; waves.noise = noise
	wm.set_shader_parameter("szum", waves); sheet.material = wm; w.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; add_child(w)

func _multi(mesh: Mesh, count: int) -> MultiMeshInstance3D:
	var mm := MultiMesh.new(); mm.transform_format = MultiMesh.TRANSFORM_3D; mm.use_colors = true; mm.mesh = mesh; mm.instance_count = count
	var n := MultiMeshInstance3D.new(); n.multimesh = mm; add_child(n); return n

func _plain(rough := 0.9) -> StandardMaterial3D:
	var m := StandardMaterial3D.new(); m.vertex_color_use_as_albedo = true; m.vertex_color_is_srgb = true; m.roughness = rough; return m

func _houses() -> void:
	var list: Array = info.buildings
	var box := BoxMesh.new(); box.size = Vector3.ONE; box.material = _plain()
	var roof := PrismMesh.new(); roof.size = Vector3.ONE; roof.material = _plain(0.8)
	_walls = _multi(box, list.size()); _roofs = _multi(roof, list.size())
	for i in list.size():
		var k := fposmod(sin(i * 12.9898) * 43758.5453, 1.0)
		_walls.multimesh.set_instance_color(i, WALLS[int(k * WALLS.size())]); _roofs.multimesh.set_instance_color(i, ROOFS[int(k * 7.0 * ROOFS.size()) % ROOFS.size()])
		_house(i, 1.0)

## Walls up to the eaves and a gable roof along the longer side; flat roofs on blocks, shops and halls.
func _house(i: int, tall: float) -> void:
	var b: Array = info.buildings[i]; var w: float = b[3]; var d: float = b[4]; var h: float = b[5] * tall; var kind := int(b[7])
	var flat := kind in [2, 3, 4, 6] or tall < 1.0
	var turn := Basis(Vector3.UP, b[6]); var base := Vector3(b[0], b[1] - 1.0, b[2])
	var eaves := h if flat else h * 0.62
	_walls.multimesh.set_instance_transform(i, Transform3D(turn * Basis.from_scale(Vector3(w, eaves + 1.0, d)), base + Vector3(0, (eaves + 1.0) / 2, 0)))
	var along := w >= d
	var size := Vector3(d * 1.08, h - eaves, w * 1.05) if along else Vector3(w * 1.08, h - eaves, d * 1.05)
	var b2 := turn * (Basis(Vector3.UP, PI / 2) if along else Basis.IDENTITY) * Basis.from_scale(size)
	_roofs.multimesh.set_instance_transform(i, Transform3D(Basis.from_scale(Vector3.ZERO) if flat else b2, base + Vector3(0, 1.0 + eaves + (h - eaves) / 2, 0)))

func _bridges() -> void:
	var box := BoxMesh.new(); box.size = Vector3.ONE; var m := _plain(); box.material = m
	var list: Array = info.bridges; var n := _multi(box, list.size())
	for i in list.size():
		var b: Dictionary = list[i]; var a := Vector3(b.ax, b.deckY, b.az); var c := Vector3(b.bx, b.deckY, b.bz); var dir := c - a
		n.multimesh.set_instance_transform(i, Transform3D(Basis(Vector3.UP, atan2(dir.x, dir.z)) * Basis.from_scale(Vector3(9, 0.8, dir.length())), (a + c) / 2 - Vector3(0, 0.4, 0)))
		n.multimesh.set_instance_color(i, Color(0.55, 0.54, 0.5))
