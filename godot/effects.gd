class_name Effects extends Node3D
## Flashes, smoke, explosions, craters, shells in the air and sounds, from the events of the rules.

const SEEN := 2600.0
const MOST_SOUNDS := 28
var battle: Battle
var land: Land
var units: Units
var eye := Vector3.ZERO
var quiet := false
var last_shot := Vector3.ZERO
var _puff: ImageTexture
var _fire: ImageTexture
var _streak: BoxMesh
var _shells: MultiMeshInstance3D
var _sounds := {}
var _playing := 0
var _craters: Array[Decal] = []

func _ready() -> void:
	_puff = _cloud(3, 0.9); _fire = _cloud(9, 1.5)
	_streak = BoxMesh.new(); _streak.size = Vector3(0.12, 0.12, 1)
	var m := StandardMaterial3D.new(); m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED; m.emission_enabled = true; m.albedo_color = Color(1, 0.7, 0.35); m.emission = Color(1, 0.55, 0.2); m.emission_energy_multiplier = 9; _streak.material = m
	var mm := MultiMesh.new(); mm.transform_format = MultiMesh.TRANSFORM_3D; mm.mesh = _streak; mm.instance_count = 512; mm.visible_instance_count = 0
	_shells = MultiMeshInstance3D.new(); _shells.multimesh = mm; _shells.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_shells.custom_aabb = AABB(Vector3(-5000, -100, -5000), Vector3(10000, 6000, 10000)); add_child(_shells)
	for n in ["cannon1", "cannon2", "cannon3", "blast1", "blast2", "blast3", "gun1", "gun2", "gun3", "mg1", "mg2", "mg3", "rifle1", "rifle2", "rifle3", "howitzer1", "howitzer2", "mortar1", "mortar2", "rocket1", "rocket2", "wreck1", "wreck2", "clang1", "clang2", "bomb1", "collapse1"]: _sounds[n] = load("res://sounds/%s.mp3" % n)

# A soft, ragged puff: noise inside a round mask.
func _cloud(seed_: int, power: float) -> ImageTexture:
	var s := FastNoiseLite.new(); s.seed = seed_; s.frequency = 0.026; s.fractal_octaves = 5; var im := Image.create(128, 128, true, Image.FORMAT_RGBA8)
	for y in 128:
		for x in 128:
			var r := Vector2(x - 64, y - 64).length() / 64.0; var n := s.get_noise_2d(x, y) * 0.5 + 0.5; var a := clampf((1.0 - r) * 1.7 - (1.0 - n) * power * 0.9 + 0.12, 0, 1); a = a * a * (3 - 2 * a) * clampf((1 - r) * 6, 0, 1)
			var w := clampf(0.72 + n * 0.5, 0, 1); im.set_pixel(x, y, Color(w, w, w, a))
	im.generate_mipmaps(); return ImageTexture.create_from_image(im)

func _particles(tex: Texture2D, count: int, life: float, from: float, to: float, c0: Color, c1: Color, rise: float, glows: bool) -> GPUParticles3D:
	var p := GPUParticles3D.new(); p.amount = count; p.lifetime = life; p.emitting = false; p.visibility_aabb = AABB(Vector3(-60, -10, -60), Vector3(120, 140, 120)); p.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var m := ParticleProcessMaterial.new(); m.direction = Vector3.UP; m.spread = 22; m.initial_velocity_min = rise * 0.6; m.initial_velocity_max = rise * 1.3; m.gravity = Vector3(0.6, 1.2, 0.2) if glows else Vector3(1.1, 0.1, 0.4); m.damping_min = 0.1; m.damping_max = 0.3
	m.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE; m.emission_sphere_radius = from * 0.4; m.angle_max = 360; m.angular_velocity_min = -14; m.angular_velocity_max = 14
	var c := Curve.new(); c.add_point(Vector2(0, from / to)); c.add_point(Vector2(1, 1)); var ct := CurveTexture.new(); ct.curve = c; m.scale_curve = ct; m.scale_min = to * 0.75; m.scale_max = to * 1.2
	var g := Gradient.new(); g.set_color(0, c0); g.set_color(1, Color(c1, 0.0)); g.add_point(0.35, Color(c0.lerp(c1, 0.35), c0.a)); var gt := GradientTexture1D.new(); gt.gradient = g; gt.use_hdr = true; m.color_ramp = gt; p.process_material = m
	var q := QuadMesh.new(); var s := StandardMaterial3D.new(); s.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA; s.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES; s.billboard_keep_scale = true; s.vertex_color_use_as_albedo = true; s.albedo_texture = tex; s.cull_mode = BaseMaterial3D.CULL_DISABLED; s.proximity_fade_enabled = true; s.proximity_fade_distance = 1.5
	if glows: s.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED; s.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	else: s.shading_mode = BaseMaterial3D.SHADING_MODE_PER_VERTEX; s.roughness = 1.0; s.specular_mode = BaseMaterial3D.SPECULAR_DISABLED; s.backlight_enabled = true; s.backlight = Color(0.25, 0.25, 0.25)
	q.material = s; p.draw_pass_1 = q; return p

func dust(n: Node3D) -> GPUParticles3D:
	var k := _particles(_puff, 28, 3.0, 1.0, 5.5, Color(0.5, 0.42, 0.31, 0.26), Color(0.55, 0.48, 0.38, 0), 0.9, false); k.position = Vector3(0, 0.4, -3.2); n.add_child(k); return k

## Fire and a pillar of smoke that stay with a wreck.
func burn(n: Node3D) -> void:
	var o := _particles(_fire, 30, 1.1, 1.6, 3.2, Color(5.0, 2.0, 0.6), Color(1.2, 0.18, 0.02), 1.7, true); o.position = Vector3(0, 1.6, 0); n.add_child(o); o.emitting = true
	var d := _particles(_puff, 90, 13.0, 3.0, 17.0, Color(0.035, 0.032, 0.03, 0.85), Color(0.12, 0.12, 0.12, 0.0), 4.2, false); d.position = Vector3(0, 2.6, 0); n.add_child(d); d.emitting = true
	# a wreck burns out after two minutes
	get_tree().create_timer(120.0).timeout.connect(func() -> void:
		if is_instance_valid(o): o.emitting = false
		if is_instance_valid(d): d.emitting = false)

func _once(p: GPUParticles3D, x: Vector3, burst := 1.0) -> void:
	p.one_shot = true; p.explosiveness = burst; p.position = x; add_child(p); p.emitting = true
	get_tree().create_timer(p.lifetime + 0.5).timeout.connect(p.queue_free)

func _flash(x: Vector3, power: float, reach: float) -> void:
	var l := OmniLight3D.new(); l.position = x; l.light_color = Color(1, 0.66, 0.32); l.light_energy = power; l.omni_range = reach; add_child(l)
	var t := create_tween(); t.tween_property(l, "light_energy", 0.0, 0.22); t.tween_callback(l.queue_free)

func _towards(p: GPUParticles3D, dir: Vector3) -> GPUParticles3D: (p.process_material as ParticleProcessMaterial).direction = dir; return p

func explosion(x: Vector3, r: float) -> void:
	_flash(x + Vector3(0, r * 0.4, 0), 14 * r, 12 * r)
	_once(_particles(_fire, 16, 0.45, r * 0.5, r * 2.2, Color(9, 4.2, 1.5), Color(2, 0.35, 0.05), r * 2.2, true), x + Vector3(0, r * 0.3, 0))
	var z := _particles(_puff, 30, 3.4, r * 0.7, r * 3.4, Color(0.16, 0.12, 0.085, 0.9), Color(0.3, 0.26, 0.21, 0), r * 3.6, false); var m: ParticleProcessMaterial = z.process_material
	m.gravity = Vector3(0.8, -1.6, 0.3); m.spread = 34; m.damping_max = r * 1.2; _once(z, x, 0.95)

func _crater(x: Vector3, r: float) -> void:
	var d := Decal.new(); d.texture_albedo = load("res://ground/crater.webp"); d.texture_normal = load("res://ground/crater_n.webp"); d.size = Vector3(r * 3, 6, r * 3); d.position = x; d.rotation.y = randf() * TAU; d.normal_fade = 0.2; d.distance_fade_enabled = true; d.distance_fade_begin = 900; add_child(d)
	_craters.append(d)
	if _craters.size() > 160: _craters.pop_front().queue_free()

func _sound(n: String, x: Vector3, db: float) -> void:
	if quiet or _playing >= MOST_SOUNDS: return
	var a := AudioStreamPlayer3D.new(); a.stream = _sounds[n]; a.position = x; a.volume_db = db; a.unit_size = 60; a.max_distance = 3500; a.pitch_scale = randf_range(0.93, 1.07); add_child(a); a.play(); _playing += 1
	a.finished.connect(func() -> void: _playing -= 1; a.queue_free())

func _tracer(a: Vector3, b: Vector3) -> void:
	var d := a.distance_to(b)
	if d < 1: return
	var m := MeshInstance3D.new(); m.mesh = _streak; m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; add_child(m)
	m.look_at_from_position(a, b, Vector3.UP if absf((b - a).normalized().y) < 0.98 else Vector3.RIGHT); m.scale = Vector3(0.8, 0.8, minf(d, 13.0))
	var t := create_tween(); t.tween_property(m, "position", b, d / 650.0); t.tween_callback(m.queue_free)

## Shells and rockets now in the air.
func update() -> void:
	var mm := _shells.multimesh; var n := 0
	for id: int in battle.shell_ids():
		if n >= mm.instance_count: break
		var v := battle.shell_velocity(id); var l := v.length()
		if l < 1: continue
		var z := v / l; var x := (Vector3.UP if absf(z.y) < 0.98 else Vector3.RIGHT).cross(z).normalized()
		mm.set_instance_transform(n, Transform3D(Basis(x * 1.4, z.cross(x) * 1.4, z * clampf(l * 0.02, 2.0, 16.0)), battle.shell_pos(id))); n += 1
	mm.visible_instance_count = n

func event(e: Dictionary) -> void:
	var x := Vector3(e.get("x", 0), e.get("y", 0), e.get("z", 0)); var near := eye.distance_to(x) < SEEN
	match e.t:
		"shot": last_shot = x; _shot(e, x, near)
		"tracer":
			if near: get_tree().create_timer(maxf(0.01, e.get("delay", 0.0))).timeout.connect(_tracer.bind(x, Vector3(e.tx, e.ty, e.tz)))
		"impact", "bomb":
			var r := clampf(float(e.get("size", 5.0)), 0.4, 6.0)
			if not e.get("water", false) and (e.t == "bomb" or float(e.size) >= 0.8): land.village.blast(x.x, x.z, 18.0 if e.t == "bomb" else 2.0 + float(e.size) * 2.0)
			if r >= 0.9: _sound("bomb1" if e.t == "bomb" else "blast%d" % randi_range(1, 3), x, 5)
			if near and r < 0.9: _once(_particles(_puff, 6, 1.1, 0.3, 1.8, Color(0.36, 0.29, 0.21, 0.5), Color(0.4, 0.34, 0.27, 0), 1.6, false), x)
			elif near: explosion(x, clampf(r * 0.8, 1.2, 4.0))
			if r >= 0.9 and not e.get("water", false) and x.y < land.height(x.x, x.z) + 1.5: _crater(x, clampf(r * 0.8, 1.2, 4.0))
		"hit":
			if near: _flash(x, 16, 14); _once(_particles(_fire, 12, 0.3, 0.4, 1.9, Color(11, 6, 2.4), Color(3, 0.7, 0.1), 6, true), x); _sound("clang%d" % randi_range(1, 2), x, 0)
		"aps":
			if near: explosion(x, 1.2)
		"smoke":
			var d := _particles(_puff, 46, 16, 3, 15 if e.big else 9, Color(0.82, 0.83, 0.85, 0.75), Color(0.85, 0.86, 0.88, 0), 1.0, false); (d.process_material as ParticleProcessMaterial).spread = 80; x.y = land.height(x.x, x.z) + 1; _once(d, x, 0.4)
		"death":
			var card: Dictionary = battle.cards.get(int(e.unitId), {})
			if card.get("cls", "") == "heli": _sound("wreck1", x, 6) # vehicles.gd lets it fall
			elif card.get("cls", "") != "infantry": x.y = land.height(x.x, x.z) + 1; explosion(x, 3.2); _sound("wreck%d" % randi_range(1, 2), x, 6)
		"houseDown": land.village.collapse(e); _fall(x, near, e.height)
		"bridgeDamaged": land.village.bridge_state(int(e.index), "damaged")
		"depotDestroyed", "bridgeDestroyed":
			if e.t == "bridgeDestroyed": land.village.bridge_state(int(e.index), "destroyed")
			x.y = land.height(x.x, x.z) + 1; explosion(x, 4.0); _sound("collapse1", x, 6)

## The dust of a falling house.
func _fall(x: Vector3, near: bool, height: float) -> void:
	_sound("collapse1", x, 6)
	if not near: return
	var d := _particles(_puff, 40, 7.0, 3.0, 9.0 + height * 0.4, Color(0.42, 0.38, 0.32, 0.42), Color(0.5, 0.46, 0.4, 0), 3, false); var m := d.process_material as ParticleProcessMaterial
	m.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX; m.emission_box_extents = Vector3(6, height * 0.4, 6); _once(d, x + Vector3(0, height * 0.4, 0))

func _shot(e: Dictionary, x: Vector3, near: bool) -> void:
	var kind: String = e.kind; var small := kind == "smallarms"; var big := kind in ["gun", "howitzer", "mlrs", "mortar"]
	var foot: bool = battle.cards.get(int(e.unitId), {}).get("cls", "") == "infantry"
	match kind:
		"smallarms": _sound(("rifle%d" if foot else "mg%d") % randi_range(1, 3), x, -6)
		"gun": _sound("cannon%d" % randi_range(1, 3), x, 6)
		"howitzer": _sound("howitzer%d" % randi_range(1, 2), x, 6)
		"mortar": _sound("mortar%d" % randi_range(1, 2), x, 4)
		"atgm", "rocket", "sam", "mlrs": _sound("rocket%d" % randi_range(1, 2), x, 2)
		_: _sound("gun%d" % randi_range(1, 3), x, 0)
	if not near: return
	units.vehicles.kick(int(e.unitId), kind)
	# a light right on the armour would turn the whole vehicle white
	if small: _flash(x + Vector3(0, 1.2, 0), 0.7, 6); return
	var dir := Vector3.UP; var m: Variant = null if foot else units.vehicles.muzzle(int(e.unitId))
	if m != null: x = m[0]; dir = m[1]
	_flash(x, 40 if big else 12, 34 if big else 16)
	_once(_towards(_particles(_fire, 9, 0.16, 0.7, 2.8 if big else 1.1, Color(12, 6.5, 2.5), Color(3, 0.7, 0.1), 5, true), dir), x)
	if not big: return
	var d := _towards(_particles(_puff, 24, 2.8, 1.4, 6.5, Color(0.55, 0.52, 0.47, 0.5), Color(0.6, 0.58, 0.55, 0), 6, false), dir); (d.process_material as ParticleProcessMaterial).damping_max = 5; _once(d, x + dir * 2)
