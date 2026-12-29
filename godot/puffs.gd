class_name Puffs extends MultiMeshInstance3D
## A store of smoke puffs or flames, all drawn at once; the shader moves them (puffs.gdshaderinc).

enum { PUFF, CLOD, STREAK, SPARK }
var clock := 0.0
var _look := ShaderMaterial.new()
var _ends := PackedFloat32Array()
var _next := 0
var _most := 0

func setup(shader: String, most: int, noise: Texture2D, heights: Texture2D) -> void:
	_most = most; _ends.resize(most)
	_look.shader = load("res://%s.gdshader" % shader); _look.set_shader_parameter("noise", noise); _look.set_shader_parameter("heights", heights)
	var q := QuadMesh.new(); q.size = Vector2(2, 2); q.material = _look
	multimesh = MultiMesh.new(); multimesh.transform_format = MultiMesh.TRANSFORM_3D; multimesh.use_colors = true; multimesh.use_custom_data = true; multimesh.mesh = q; multimesh.instance_count = most
	var none := Transform3D(Basis(Vector3.ZERO, Vector3(-10, 1, 0), Vector3.ZERO), Vector3.ZERO)
	for i in most: multimesh.set_instance_transform(i, none)
	cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; gi_mode = GeometryInstance3D.GI_MODE_DISABLED; custom_aabb = AABB(Vector3(-5000, -100, -5000), Vector3(10000, 6000, 10000))

func light(to_sun: Vector3, sun: Color, sky: Color) -> void:
	_look.set_shader_parameter("to_sun", to_sun); _look.set_shader_parameter("sun_light", Vector3(sun.r, sun.g, sun.b)); _look.set_shader_parameter("sky_light", Vector3(sky.r, sky.g, sky.b))

func update(dt: float) -> void: clock += dt; _look.set_shader_parameter("clock", clock)

## When the store is full the next one would push out a puff still in the air.
func full() -> bool: return _ends[(_next + _most / 5) % _most] > clock

func put(at: Vector3, speed: Vector3, life: float, size: float, grow: float, tone: Color, rise := 0.0, wind := 0.0, pale := 0.0, kind := PUFF, stretch := 0.0, wait := 0.0) -> void:
	var i := _next; _next = (i + 1) % _most; _ends[i] = clock + wait + life
	multimesh.set_instance_transform(i, Transform3D(Basis(speed, Vector3(clock + wait, life, rise), Vector3(size, grow, stretch)), at))
	multimesh.set_instance_color(i, tone); multimesh.set_instance_custom_data(i, Color(randf(), wind, pale, kind))
