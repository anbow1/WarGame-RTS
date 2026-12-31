class_name Models extends RefCounted
## The downloaded models (docs/HANDOFF.md) made ready to draw: scaled, turned to face +z, moving parts in
## place, wheels and belts given their shader. models.json and the sidecars are the browser version's.

class Craft:
	var node: Node3D
	var turret: Node3D
	var gun: Node3D
	var gun_at := Vector3.ZERO
	var muzzle := Vector3.ZERO
	var mast: Node3D
	## [node, axis, share of the main rotor's speed]
	var rotors: Array = []
	var meshes: Array[MeshInstance3D] = []
	## meshes with wheels, belts or a ramp
	var moving: Array[MeshInstance3D] = []
	var scroll := 0.25
	## metres in one unit of the hull mesh
	var unit := 1.0

## painted by the shader: their pictures are too coarse for a pattern. Where the Polish squares are:
## along the hull and height (metres), half their size, how far from the middle the side is
const NOWHERE := Vector4(0, 0, 0.001, 99)
const PAINTED := {"aa_narew": Vector4(-3.6, 1.85, 0.14, 0.8), "aa_poprad": Vector4(-0.5, 1.3, 0.14, 1.2), "apc_rosomak": Vector4(-1.5, 1.65, 0.14, 1.2), "art_krab": Vector4(-1.4, 1.25, 0.14, 1.5),
	"ifv_borsuk": Vector4(-1.0, 1.55, 0.14, 1.5), "mbt_k2": Vector4(-0.7, 1.3, 0.14, 1.8), "mlrs_homar": Vector4(-2.1, 1.6, 0.14, 0.95), "mortar_rak": Vector4(-1.5, 1.65, 0.14, 1.2),
	"truck_jelcz": Vector4(-2.6, 1.6, 0.14, 1.15), "apc_stryker": NOWHERE, "mortar_stryker": NOWHERE, "mlrs_himars": NOWHERE}
## these came out paler than the rest
const TONE := {"mbt_west": 0.86, "mbt_east": 0.88, "mbt_t72": 0.38, "ifv_west": 0.84, "ifv_east": 0.9, "heli_hind": 0.8, "truck_kamaz": 0.9}

static var _list := {}
static var _sidecars := {}
static var _made := {}
static var _shaders := {}
static var _burnt: ShaderMaterial

static func burnt() -> ShaderMaterial:
	if not _burnt: _burnt = ShaderMaterial.new(); _burnt.shader = load("res://wreck.gdshader")
	return _burnt

static func entry(key: String) -> Dictionary:
	if _list.is_empty(): _list = JSON.parse_string(FileAccess.get_file_as_string("res://models/models.json"))
	return _list.get(key, {})

static func vec(a: Array) -> Vector3: return Vector3(a[0], a[1], a[2])

static func _sidecar(file: String) -> Dictionary:
	if not _sidecars.has(file):
		var path := "res://models/%s.json" % file
		_sidecars[file] = JSON.parse_string(FileAccess.get_file_as_string(path)) if FileAccess.file_exists(path) else {}
	return _sidecars[file]

## The downloaded textures are dark: a brighter copy of a material, made once. Field paint is dull,
## smoother armour mirrors the sun and turns white.
static func brighter(m: Material, k: float) -> Material:
	if not m is BaseMaterial3D: return m
	var id := "%d %.3f" % [m.get_instance_id(), k]
	if not _made.has(id):
		var c: BaseMaterial3D = m.duplicate()
		if c.albedo_texture: c.roughness = maxf(c.roughness, 1.0 if c.roughness_texture else 0.65); c.metallic = minf(c.metallic, 0.1)
		c.albedo_color = Color(m.albedo_color.r * k, m.albedo_color.g * k, m.albedo_color.b * k, m.albedo_color.a); _made[id] = c
	return _made[id]

static func paint(q: MeshInstance3D, k: float) -> void:
	for i in q.mesh.get_surface_count(): q.set_surface_override_material(i, brighter(q.mesh.surface_get_material(i), k))

# The shader for moving parts, with only the steps this material needs.
static func _shader(cut: bool, relief: bool, thin := true, worn := false, bump := false) -> Shader:
	var id := "%s%s%s%s%s" % [cut, relief, thin, worn, bump]
	if not _shaders.has(id):
		var s := Shader.new(); s.code = (load("res://vehicle.gdshader") as Shader).code
		if cut: s.code = s.code.replace("/*CUT*/", "if (c.a < 0.5) discard;")
		if relief: s.code = s.code.replace("/*RELIEF*/", "NORMAL_MAP = texture(relief, UV).rgb;")
		if not thin: s.code = s.code.replace("/*SIDES*/cull_disabled", "cull_back")
		if worn: s.code = s.code.replace("shader_type spatial;", "shader_type spatial;\n#define WORN")
		if bump: s.code = s.code.replace("shader_type spatial;", "shader_type spatial;\n#define BUMP")
		_shaders[id] = s
	return _shaders[id]

static func _moves(mesh: Mesh, surface: int) -> bool:
	var id := "%d %d moves" % [mesh.get_instance_id(), surface]
	if not _made.has(id):
		var parts: Variant = mesh.surface_get_arrays(surface)[Mesh.ARRAY_TEX_UV2]
		_made[id] = parts != null and Array(parts).any(func(p: Vector2) -> bool: return p.x > 0.5)
	return _made[id]

## All of a vehicle but its glass and lights has this shader: wheels roll, belts run, rain makes it shine.
static func _rolling(m: BaseMaterial3D, mesh: Mesh, surface: int, side: Dictionary, e: Dictionary) -> Material:
	var rolls: bool = side.get("anim", {}).has("groups") and _moves(mesh, surface)
	if not rolls and (m.transparency == BaseMaterial3D.TRANSPARENCY_ALPHA or m.emission_enabled or m.shading_mode == BaseMaterial3D.SHADING_MODE_UNSHADED): return m
	var id := "%d roll %s %s" % [m.get_instance_id(), e.file, rolls]
	if _made.has(id): return _made[id]
	var file := String(e.file).get_basename(); var own := PAINTED.has(file) and m.albedo_texture != null and not String(m.resource_name).contains("track"); var relief := m.normal_enabled and m.normal_texture != null
	var s := ShaderMaterial.new(); s.shader = _shader(m.transparency != BaseMaterial3D.TRANSPARENCY_DISABLED, relief, rolls or m.cull_mode == BaseMaterial3D.CULL_DISABLED, mesh.surface_get_format(surface) & Mesh.ARRAY_FORMAT_CUSTOM1 != 0, not relief and not own and m.albedo_texture != null)
	s.set_shader_parameter("earth", load("res://ground/mud_col.jpg"))
	if own: s.set_shader_parameter("camo", 1.0); s.set_shader_parameter("badge", PAINTED[file])
	s.set_shader_parameter("rubber", 0.87 if side.get("anim", {}).get("tracks", false) else 0.64)
	s.set_shader_parameter("tint", m.albedo_color); s.set_shader_parameter("roughness", m.roughness); s.set_shader_parameter("metal", m.metallic)
	s.set_shader_parameter("painted", 1.0 if m.vertex_color_use_as_albedo else 0.0)
	if m.albedo_texture: s.set_shader_parameter("picture", m.albedo_texture)
	if m.roughness_texture: s.set_shader_parameter("dull", m.roughness_texture)
	if m.normal_texture: s.set_shader_parameter("relief", m.normal_texture)
	if not rolls: _made[id] = s; return s
	var g := PackedVector3Array(); g.resize(64); g.fill(Vector3(0, 0, 1)); var given: Array = side.anim.groups
	for i in mini(64, given.size()): g[i] = vec(given[i])
	s.set_shader_parameter("groups", g); s.set_shader_parameter("belt", Vector2(1, 0) if e.get("trackAxis", "v") == "u" else Vector2(0, 1))
	_made[id] = s; return s

static func bounds(root: Node3D) -> AABB:
	var out := AABB(); var first := true
	for q: MeshInstance3D in root.find_children("*", "MeshInstance3D", true, false):
		var t := Transform3D.IDENTITY; var n: Node = q
		while n != root: t = (n as Node3D).transform * t; n = n.get_parent()
		var b := t * q.get_aabb()
		out = b if first else out.merge(b); first = false
	return out

## A model by its key in models.json, front to +z, moving parts in place.
static func make(key: String) -> Craft:
	var c := Craft.new(); c.node = Node3D.new(); var e := entry(key)
	if e.is_empty(): push_warning("no model for " + key); return c
	var file := String(e.file).get_basename(); var side := _sidecar(file)
	var g: Node3D = (load("res://models/%s.glb" % file) as PackedScene).instantiate(); c.node.add_child(g)
	var names := {}; c.scroll = e.get("trackScroll", 0.25); c.unit = side.get("anim", {}).get("unit", 1.0)
	for q: MeshInstance3D in g.find_children("*", "MeshInstance3D", true, false):
		names[String(q.name).to_lower()] = q; c.meshes.append(q); q.gi_mode = GeometryInstance3D.GI_MODE_DYNAMIC
		paint(q, e.get("bright", clampf(0.15 / maxf(0.02, float(side.get("albedo", 0.12))), 1.0, 2.6)) * TONE.get(file, 1.0))
		for i in q.mesh.get_surface_count():
			var m := _rolling(q.get_surface_override_material(i), q.mesh, i, side, e)
			if m is ShaderMaterial: q.set_surface_override_material(i, m)
			if m is ShaderMaterial and side.get("anim", {}).has("groups") and _moves(q.mesh, i) and not c.moving.has(q): c.moving.append(q)
	if e.has("length"):
		var b := bounds(g); g.scale = Vector3.ONE * (float(e.length) / maxf(b.size.x, b.size.z))
	else: g.scale = Vector3.ONE * float(e.get("scale", 1))
	g.rotation.y = deg_to_rad(e.get("rotY", 0))
	c.turret = names.get("turret"); c.gun = names.get("gun"); c.mast = g.find_child("mast", true, false)
	if c.turret and side.has("turretPivot"): c.turret.position = vec(side.turretPivot)
	if c.gun and side.has("gunPivot"):
		if c.turret and c.gun.get_parent() != c.turret: c.gun.owner = null; c.gun.reparent(c.turret, false)
		c.gun.position = vec(side.gunPivot); c.gun_at = c.gun.position
	if side.has("muzzle"): c.muzzle = vec(side.muzzle)
	for n: String in names:
		var q: Node3D = names[n]; var tail := n.begins_with("tail")
		if n in ["rotor_blades", "rotor_hub"] and side.has("hub"): q.position = vec(side.hub)
		if n in ["tail_blades", "tail_hub"] and side.has("tailHub"): q.position = vec(side.tailHub)
		if n.contains("rotor") or n == "tail_blades": c.rotors.append([q, Vector3.RIGHT if tail else Vector3.UP, 40.0 / 28.0 if tail else (-1.0 if n == "rotor_lower" else 1.0)])
		if key.begins_with("jet") and (n.contains("gear") or n.contains("wheel")): q.visible = false
	return c
