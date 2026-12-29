class_name Weather extends Node3D
## The light and the sky of a battle: sun or moon, clouds, haze, rain with thunder, and at night the light
## that fires and flares throw. What the weather does to the fighting is decided by the rules
## (src/rts/sim/weatherRules.ts); names and hints come from there too.

## sun: direction, colour, energy; sky: horizon, zenith; clouds: lit, dark, where they begin (less is more), size;
## fog: colour, density, height over which it thins (0 everywhere the same); cover: how much of the sky the clouds
## with a body fill, shade: how dark their shadows, mist: how thick on the ground, how high (m), how much everywhere
const LOOK := {
	"fair": {"cover": 0.6, "shade": 0.75, "mist": [0.0002, 16.0, 0.00004], "sun": [Vector3(-0.52, 0.62, 0.38), Color(1.0, 0.93, 0.82), 2.4], "sky": [Color(0.60, 0.70, 0.80), Color(0.13, 0.27, 0.56)], "clouds": [Color(1.0, 0.97, 0.92), Color(0.50, 0.55, 0.63), 0.5, 1.4], "fog": [Color(0.62, 0.7, 0.8), 0.00005, 0.0]},
	"storm": {"cover": 0.9, "shade": 0.35, "mist": [0.0016, 22.0, 0.0002], "sun": [Vector3(-0.52, 0.56, 0.38), Color(1.0, 0.94, 0.86), 1.9], "sky": [Color(0.44, 0.50, 0.55), Color(0.13, 0.18, 0.24)], "clouds": [Color(0.55, 0.57, 0.58), Color(0.16, 0.19, 0.22), 0.33, 1.0], "fog": [Color(0.45, 0.51, 0.56), 0.00009, 0.0], "wet": 0.6, "ambient": 1.25, "thunder": true},
	"dusk": {"cover": 0.62, "shade": 0.55, "mist": [0.003, 14.0, 0.00025], "sun": [Vector3(-0.72, 0.25, 0.62), Color(1.0, 0.77, 0.56), 2.2], "sky": [Color(0.72, 0.47, 0.32), Color(0.12, 0.17, 0.32)], "clouds": [Color(0.95, 0.62, 0.42), Color(0.30, 0.27, 0.36), 0.44, 1.2], "fog": [Color(0.62, 0.47, 0.40), 0.00008, 0.0], "ambient": 1.35},
	"rain": {"cover": 1.15, "shade": 0.0, "mist": [0.0022, 26.0, 0.0005], "sun": [Vector3(-0.45, 0.72, 0.38), Color(0.82, 0.87, 0.92), 0.5], "sky": [Color(0.42, 0.47, 0.51), Color(0.26, 0.30, 0.33)], "clouds": [Color(0.44, 0.48, 0.51), Color(0.27, 0.31, 0.34), 0.05, 1.1], "fog": [Color(0.40, 0.45, 0.49), 0.0004, 0.0], "wet": 1.0, "ambient": 1.6, "rain": true, "thunder": true},
	"fog": {"cover": 0.95, "shade": 0.0, "mist": [0.0022, 24.0, 0.0001], "sun": [Vector3(-0.52, 0.62, 0.38), Color(1.0, 0.95, 0.88), 0.9], "sky": [Color(0.62, 0.66, 0.68), Color(0.46, 0.52, 0.56)], "clouds": [Color(0.68, 0.71, 0.72), Color(0.52, 0.56, 0.58), 0.25, 1.4], "fog": [Color(0.60, 0.64, 0.66), 0.0030, 160.0], "wet": 0.4, "ambient": 1.3},
	"night": {"cover": 0.55, "shade": 0.0, "mist": [0.0022, 12.0, 0.0001], "sun": [Vector3(-0.52, 0.62, 0.38), Color(0.62, 0.74, 1.0), 0.9], "sky": [Color(0.030, 0.046, 0.078), Color(0.010, 0.017, 0.038)], "clouds": [Color(0.07, 0.095, 0.145), Color(0.02, 0.03, 0.05), 0.5, 1.3], "fog": [Color(0.04, 0.06, 0.10), 0.00007, 0.0], "ambient": 3.6, "night": true},
}
## fires that throw light at one time, and flares
const LAMPS := 14
const FLARES := 4
const FOG_NEAR := 450.0

var id := "fair"
var look := {}
var sun := DirectionalLight3D.new()
var sky := Environment.new()
var effects: Effects
var camera: RtsCamera
var sounds: Sounds
## what the rules call it
var name_now := ""
var land: Land
var _paint := ShaderMaterial.new()
var _mist: ShaderMaterial
var _drift := Vector2.ZERO
var _air := 0
static var _noise: ImageTexture3D
static var _deep: Shader
var _rain: MultiMeshInstance3D
var _wet_look: ShaderMaterial
var _clock := 0.0
var _lamps: Array[OmniLight3D] = []
var _flares: Array[OmniLight3D] = []
var _thunder := 0.0
var _flash := 0.0
var _sun_power := 1.0
## a thermal sight sees neither sun nor sky nor mist, only how warm things are
var thermal := false
var _plain: Environment

func setup(list: Array, which: String) -> void:
	id = which if LOOK.has(which) else "fair"; look = LOOK[id]
	for w: Dictionary in list: if w.id == id: name_now = w.name
	var s: Array = look.sun; add_child(sun); sun.look_at_from_position(s[0], Vector3.ZERO); sun.light_color = s[1]; sun.light_energy = s[2]; _sun_power = s[2]
	sun.shadow_enabled = true; sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS; sun.directional_shadow_max_distance = 900; sun.light_angular_distance = 0.5 if id not in ["rain", "fog"] else 6.0; sun.shadow_normal_bias = 1.4
	sun.directional_shadow_split_1 = 0.06; sun.directional_shadow_split_2 = 0.18; sun.directional_shadow_split_3 = 0.45; sun.directional_shadow_blend_splits = true; sun.shadow_opacity = {"rain": 0.5, "fog": 0.6}.get(id, 1.0)
	var we := WorldEnvironment.new(); we.environment = sky; add_child(we); noise(); _paint.shader = load("res://sky.gdshader"); var k := Sky.new(); k.sky_material = _paint; k.radiance_size = Sky.RADIANCE_SIZE_256
	var c: Array = look.clouds; _colour("horizon", look.sky[0]); _colour("zenith", look.sky[1]); _colour("cloud_lit", c[0]); _colour("cloud_dark", c[1]); _paint.set_shader_parameter("clear", c[2]); _paint.set_shader_parameter("scale", c[3])
	var dim := {"storm": 0.4, "rain": 0.0, "fog": 0.25, "night": 0.05}.get(id, 1.0) as float; _colour("glow", Color(s[1].r, s[1].g * 0.85, s[1].b * 0.6) * dim); _colour("disc", (s[1] as Color) * (20.0 if id != "night" else 1.6) * (dim if id != "night" else 1.0)); _paint.set_shader_parameter("stars", 0.5 if night() else 0.0)
	sky.background_mode = Environment.BG_SKY; sky.sky = k; sky.ambient_light_source = Environment.AMBIENT_SOURCE_SKY; sky.tonemap_mode = Environment.TONE_MAPPER_ACES
	var f: Array = look.fog; sky.fog_enabled = true; sky.fog_density = f[1]; sky.fog_light_color = f[0]; sky.fog_aerial_perspective = 0.3; sky.fog_sun_scatter = 0.15 if id != "night" else 0.0; sky.fog_sky_affect = 0.0
	sky.adjustment_enabled = true; sky.adjustment_contrast = 1.05; sky.adjustment_saturation = {"storm": 0.95, "dusk": 0.92, "rain": 0.92, "fog": 0.95, "night": 0.85}.get(id, 1.08)
	RenderingServer.global_shader_parameter_set("wet_g", look.get("wet", 0.0))
	if look.get("rain", false): _make_rain()
	_thunder = randf_range(12, 42)
	if night():
		for i in LAMPS + FLARES: var l := OmniLight3D.new(); l.visible = false; add_child(l); (_lamps if i < LAMPS else _flares).append(l); if i >= LAMPS: l.light_color = Color(1.0, 0.92, 0.76); l.omni_range = 520; l.omni_attenuation = 0.6

## Turns the picture for a thermal sight on and off (crew.gd); what is warm the shaders of units and fire tell.
func heat(on: bool) -> void:
	if on == thermal: return
	thermal = on; RenderingServer.global_shader_parameter_set("heat_g", 1.0 if on else 0.0); sun.visible = not on
	if _rain: _rain.visible = not on
	if not _plain:
		_plain = Environment.new(); _plain.background_mode = Environment.BG_COLOR; _plain.background_color = Color(0.012, 0.012, 0.012); _plain.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR; _plain.ambient_light_color = Color.WHITE; _plain.ambient_light_energy = 0.85; _plain.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	if camera: camera.environment = _plain if on else null
	_breathe()

func night() -> bool: return look.get("night", false)
func _colour(name_: String, c: Color) -> void: _paint.set_shader_parameter(name_, Vector3(c.r, c.g, c.b))

## The noise clouds, mist and wet spots are cut from (tools/godot/chmury.py).
static func noise() -> ImageTexture3D:
	if not _noise:
		const N := 96
		var raw := FileAccess.get_file_as_bytes("res://clouds.bin").decompress(N * N * N * 2, FileAccess.COMPRESSION_GZIP); var slices: Array[Image] = []
		for i in N: slices.append(Image.create_from_data(N, N, false, Image.FORMAT_RG8, raw.slice(i * N * N * 2, (i + 1) * N * N * 2)))
		_noise = ImageTexture3D.new(); _noise.create(Image.FORMAT_RG8, N, N, N, false, slices)
	RenderingServer.global_shader_parameter_set("cloud_g", _noise); return _noise

# Clouds with a body, their shadows, mist and the haze of distance.
func _set_air(air: int) -> void:
	_air = air; noise()
	if air > 0 and not _deep: _deep = Shader.new(); _deep.code = (load("res://sky.gdshader") as Shader).code.replace("/*DEEP*/", "#define DEEP")
	_paint.shader = _deep if air > 0 and id != "fog" else load("res://sky.gdshader") # fog hides what the clouds are like
	_paint.set_shader_parameter("cover", look.cover); _paint.set_shader_parameter("steps", [0, 24, 32, 48][air])
	sky.fog_aerial_perspective = 0.3 if air == 0 else 0.55
	if air >= 2 and not _mist and land:
		_mist = ShaderMaterial.new(); _mist.shader = load("res://mist.gdshader"); var m: Array = look.mist; var c: Color = look.fog[0]; var f := FogVolume.new(); f.shape = RenderingServer.FOG_VOLUME_SHAPE_WORLD; f.material = _mist; add_child(f)
		_mist.set_shader_parameter("heights", land.ground_look("heights")); _mist.set_shader_parameter("woods", land.ground_look("woods")); _mist.set_shader_parameter("water", land.water_level())
		_mist.set_shader_parameter("thick", m[0]); _mist.set_shader_parameter("high", m[1]); _mist.set_shader_parameter("even", m[2]); c = c.lerp(Color.WHITE, 0.45); _mist.set_shader_parameter("colour", Vector3(c.r, c.g, c.b))
	sky.volumetric_fog_density = 0.0; sky.volumetric_fog_anisotropy = 0.55; sky.volumetric_fog_ambient_inject = 0.7; sky.volumetric_fog_gi_inject = 0.0; sky.volumetric_fog_sky_affect = 0.0; sky.volumetric_fog_detail_spread = 2.4
	if air >= 2: RenderingServer.environment_set_volumetric_fog_volume_size(64 if air == 2 else 128, 64 if air == 2 else 96)
	# low sun draws shafts between the trees
	sun.light_volumetric_fog_energy = {"dusk": 3.2, "fair": 1.6, "night": 1.6}.get(id, 1.0)
	_breathe()

# The clouds drift; the mist is drawn only where it can be seen.
func _breathe() -> void:
	var s: Vector3 = (look.sun[0] as Vector3).normalized(); _paint.set_shader_parameter("drift", _drift)
	var way := Vector2(s.x, s.z) / s.y * 1900.0; RenderingServer.global_shader_parameter_set("shade_g", Vector4(_drift.x + way.x, _drift.y + way.y, look.cover, look.shade if _air > 0 and not thermal else 0.0))
	var far := camera.distance if camera else 0.0; sky.volumetric_fog_enabled = _air >= 2 and _mist != null and far < 700.0; sky.volumetric_fog_length = clampf(far * 3.0, 320.0, 1100.0)
	if _mist: _mist.set_shader_parameter("drift", _drift * 0.25)

## `light`, `fx` and `air` as in Settings.OPTIONS; with the full reflected light the picture is brighter by itself.
func quality(light: int, fx: int, air := 0) -> void:
	_set_air(air); Village.soak(look.get("wet", 0.0))
	var i := mini(light, 2) if light < 2 else (1 if light == 2 else 2); sky.tonemap_exposure = [0.72, 0.75, 0.62][i] * {"night": 1.7, "rain": 1.1}.get(id, 1.0); sky.ambient_light_energy = [1.2, 1.2, 1.15][i] * look.get("ambient", 1.0)
	if _rain: _rain.multimesh.visible_instance_count = [2500, 5000, 9000][fx - 1]

## Drops are thin quads; none of them is moved by the processor.
func _make_rain() -> void:
	const MOST := 9000
	_wet_look = ShaderMaterial.new(); _wet_look.shader = load("res://rain.gdshader"); var q := QuadMesh.new(); q.material = _wet_look
	_rain = MultiMeshInstance3D.new(); var m := MultiMesh.new(); m.transform_format = MultiMesh.TRANSFORM_3D; m.use_custom_data = true; m.mesh = q; m.instance_count = MOST; var r := RandomNumberGenerator.new(); r.seed = 5
	for i in MOST: m.set_instance_transform(i, Transform3D.IDENTITY); m.set_instance_custom_data(i, Color(r.randf(), r.randf(), r.randf()))
	_rain.multimesh = m; _rain.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; _rain.custom_aabb = AABB(Vector3.ONE * -9000, Vector3.ONE * 18000); _rain.sorting_offset = 100; add_child(_rain)

## `speed` is how fast the battle goes, 0 while it stands.
func update(dt: float, speed: float) -> void:
	if effects and not _told: _light_smoke()
	if speed > 0.0: _clock = fmod(_clock + dt, 600.0); _drift += Vector2(5.5, 3.0) * dt
	if _air > 0: _breathe()
	if _wet_look: _wet_look.set_shader_parameter("clock", _clock)
	# from high above the haze thins, or the map could not be read
	var far := camera.distance if camera else 0.0
	sky.fog_density = look.fog[1] * (minf(1.0, FOG_NEAR / maxf(far, 1.0)) if look.fog[1] > 0.0002 else 1.0)
	if look.fog[2] > 0.0 and camera: sky.fog_height = maxf(0.0, camera.target.y) + look.fog[2]; sky.fog_height_density = 0.0
	if look.get("thunder", false) and speed > 0.0: _storm(dt)
	if night() and effects: _shine()

var _told := false
# smoke and dust are not lit by the lights of the scene
func _light_smoke() -> void:
	_told = true; effects.wet = look.get("wet", 0.0)
	if id == "fair": return
	var s: Color = look.sun[1] * (look.sun[2] / 2.4); var a: Color = (look.sky[0] as Color).lerp(look.sky[1], 0.4) * 0.8 * minf(1.5, look.get("ambient", 1.0))
	if night(): s *= 0.9; a *= 0.7
	effects.smoke.light(look.sun[0].normalized(), s, a)

func _storm(dt: float) -> void:
	_thunder -= dt; _flash = maxf(0.0, _flash - dt * 3.5)
	if _thunder <= 0.0:
		_thunder = randf_range(35, 105); _flash = 1.0; var wait := randf_range(1.5, 7.0)
		get_tree().create_timer(wait).timeout.connect(func() -> void: if is_instance_valid(sounds) and sounds: sounds.thunder(1.2 - wait * 0.1))
	# it flickers twice
	var k := _flash * (0.55 + 0.45 * sin(_flash * 21.0)); _paint.set_shader_parameter("flash", k * 0.5); sun.light_energy = _sun_power * (1.0 + k * 0.5)

# The nearest fires and the flares light what is round them.
func _shine() -> void:
	var here := camera.target if camera else Vector3.ZERO; var list := []
	for f: Effects.Fire in effects.fires: if not f.smoulder: list.append([f.at + Vector3(0, 3.0 * f.scale, 0), minf(2.0, f.scale) * (1.0 if f.big else 0.6) * minf(1.0, (f.until - effects.smoke.clock) / 25.0)])
	for u: int in effects.battle.unit_ids(): if effects.battle.unit_flag(u, Battle.Flag.BURNING) and effects.battle.unit_flag(u, Battle.Flag.ALIVE): list.append([effects.battle.unit_pos(u) + Vector3(0, 3, 0), 0.7])
	for s: int in effects.battle.shell_ids(): if effects.battle.shell_is_rocket(s): list.append([effects.battle.shell_pos(s), 0.5])
	if list.size() > LAMPS: list.sort_custom(func(a: Array, b: Array) -> bool: return here.distance_squared_to(a[0]) < here.distance_squared_to(b[0]))
	var t := Time.get_ticks_msec() * 0.001
	for i in LAMPS:
		var l := _lamps[i]; l.visible = i < list.size()
		if l.visible: var k: float = list[i][1]; l.position = list[i][0]; l.light_color = Color(1.0, 0.55, 0.22); l.omni_range = 26.0 + 30.0 * k; l.light_energy = 9.0 * k * (0.8 + 0.2 * sin(t * 11.0 + i * 2.1) * sin(t * 7.3 + i))
	for i in FLARES:
		var l := _flares[i]; l.visible = i < effects.flares.size()
		if l.visible: var f: Dictionary = effects.flares[i]; l.position = f.at; l.light_energy = 1.5 * minf(1.0, (f.until - effects.smoke.clock) / 4.0) * (0.93 + 0.07 * sin(t * 17.0 + i))
