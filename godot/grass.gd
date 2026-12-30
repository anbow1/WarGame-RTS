class_name Grass extends Node3D
## Tufts of photographed grass round the camera. Squares of one shared handful of tufts are moved along
## with it; the shader sets each tuft on the ground and gives it the height and colour of the field.

const TILE := 24.0
## how far the grass reaches (m) and tufts in a square, by picture quality
const REACH := [45.0, 80.0, 120.0, 170.0]
const TUFTS := [3000, 6900, 9200, 10500]

var land: Land
var _tiles: Array = []
var _multi: MultiMesh
## the same tufts, fewer of them, for squares far off
var _few: MultiMesh
var _thin := 1e9
var _look: ShaderMaterial
var _reach := 80.0

func build(land_: Land, terrain: ShaderMaterial) -> void:
	land = land_; _look = ShaderMaterial.new(); _look.shader = load("res://grass.gdshader"); _look.set_shader_parameter("tufts", load("res://forest/trawa_k.webp"))
	for p in ["heights", "ground", "aux", "woods", "map_seed"]: _look.set_shader_parameter(p, terrain.get_shader_parameter(p))
	# a tuft: three crossed pictures
	var v := PackedVector3Array(); var u := PackedVector2Array(); var idx := PackedInt32Array(); var up := PackedVector3Array()
	for i in 3:
		var a := i * PI / 3 + 0.2; var x := Vector3(cos(a), 0, sin(a)) * 0.5; var o := Vector3(-sin(a), 0, cos(a)) * 0.06 * (i - 1); var n := v.size()
		for w: Array in [[-1, 0], [1, 0], [1, 1], [-1, 1]]: v.append(x * w[0] + Vector3(0, w[1], 0) + o); u.append(Vector2(w[0] * 0.5 + 0.5, 1 - w[1])); up.append(Vector3.UP)
		idx.append_array([n, n + 1, n + 2, n, n + 2, n + 3])
	var arrays := []; arrays.resize(Mesh.ARRAY_MAX); arrays[Mesh.ARRAY_VERTEX] = v; arrays[Mesh.ARRAY_NORMAL] = up; arrays[Mesh.ARRAY_TEX_UV] = u; arrays[Mesh.ARRAY_INDEX] = idx
	var mesh := ArrayMesh.new(); mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays); mesh.surface_set_material(0, _look)
	var r := RandomNumberGenerator.new(); r.seed = 5; var places := PackedFloat32Array()
	for i in TUFTS[3]: places.append_array(PackedFloat32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, r.randf(), r.randf(), r.randf(), r.randf()]))
	_multi = _squares(mesh, places); _few = _squares(mesh, places)

func _squares(mesh: Mesh, places: PackedFloat32Array) -> MultiMesh:
	var m := MultiMesh.new(); m.transform_format = MultiMesh.TRANSFORM_3D; m.use_custom_data = true; m.mesh = mesh; m.instance_count = TUFTS[3]; m.buffer = places; return m

func show_trodden(picture: Texture2DArray) -> void: _look.set_shader_parameter("trodden", picture)

## 0 for none, else 1 to 4
func detail(q: int) -> void:
	for t: Node in _tiles: t.queue_free()
	_tiles.clear(); _last = Vector3(1e9, 0, 0)
	if q <= 0: return
	_reach = REACH[q - 1]; _multi.visible_instance_count = TUFTS[q - 1]; _look.set_shader_parameter("reach", _reach); var many := q >= 3; _thin = _reach * 0.5 if many else 1e9; _few.visible_instance_count = int(TUFTS[q - 1] * 0.45)
	_look.set_shader_parameter("few", _few.visible_instance_count if many else 1000000); _look.set_shader_parameter("thin", Vector2(_thin * 0.6, _thin))
	var n := ceili(_reach / TILE) * 2 + 1
	for i in n * n:
		var t := MultiMeshInstance3D.new(); t.multimesh = _multi; t.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; t.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
		t.custom_aabb = AABB(Vector3(0, -12, 0), Vector3(TILE, 26, TILE)); add_child(t); _tiles.append(t)

var _last := Vector3(1e9, 0, 0)
func follow(eye: Vector3) -> void:
	if eye.distance_squared_to(_last) < 1.0: return
	_last = eye
	var n := int(sqrt(_tiles.size())); var c := Vector2i(floori(eye.x / TILE), floori(eye.z / TILE))
	var low := eye.y - land.height(eye.x, eye.z) < _reach
	for i in _tiles.size():
		var t: MultiMeshInstance3D = _tiles[i]; var k := c + Vector2i(i % n - n / 2, i / n - n / 2); var at := Vector2(k) * TILE; var mid := at + Vector2.ONE * TILE / 2
		var d := Vector3(mid.x, land.height(mid.x, mid.y), mid.y).distance_to(eye); t.multimesh = _few if d - TILE * 0.71 - 6.0 > _thin else _multi
		t.visible = low and mid.distance_to(Vector2(eye.x, eye.z)) < _reach + TILE * 0.71
		if t.visible: t.position = Vector3(at.x, land.height(mid.x, mid.y), at.y)
