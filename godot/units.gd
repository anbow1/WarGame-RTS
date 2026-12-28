class_name Units extends Node3D
## Vehicles, soldiers, aircraft, drones and base buildings on the field, moved to where `battle` says they are.
## Only downloaded models (docs/HANDOFF.md); models.json and the sidecars are the browser version's.

const MEN_SEEN := 900.0
const MEN_MOVE := 420.0
const STILL := ["idle", "aim", "crouch_idle", "idle"]
const BASES := {
	"hq": [["base/pillbox", 3.5, -2.5, 0.0, 1.2], ["base/tent", -5.0, -3.0, PI / 2, 0.8], ["base/tower", 9.8, 5.2, PI, 1.0], ["base/tarp", -3.5, 5.2, 0.2, 1.0]],
	"supply": [["depot_ammo", 0.0, -1.0, 0.0, 0.95], ["base/tarp", 0.5, -5.2, PI / 2, 0.9]],
	"barracks": [["base/barrack", -4.3, 0.0, 0.0, 0.95], ["base/barrack", 4.3, 0.0, 0.0, 0.95]],
	"outpost": [["base/nest", 0.8, 0.5, 0.0, 1.0], ["base/tower", -4.6, -2.0, PI, 0.9]],
	"ammo": [["depot_ammo", 0.0, 0.0, 0.0, 1.0]], "fuel": [["depot_fuel", 0.0, 0.0, 0.0, 1.0]],
}

class Craft:
	var node: Node3D
	var turret: Node3D
	var gun: Node3D
	var gun_at := Vector3.ZERO
	var muzzle := Vector3.ZERO
	var rotors: Array = []   # [node, axis, turns a second]
	var meshes: Array = []
	var up := Vector3.UP
	var recoil := 0.0
	var wrecked := false
	var dust: GPUParticles3D

class Man:
	var node: Node3D
	var player: AnimationPlayer
	var clip := ""
	var fallen := Vector3.INF
	var pace := 1.0

var battle: Battle
var land: Land
var effects: Effects
## what the west fights as: "pl" or "nato"
var west := "pl"
var crafts := {}
var squads := {}
var _drones := {}
var _jets := {}
var _bases := {}
var _list: Dictionary
var _sidecars := {}
var _bright := {}
var _soot: StandardMaterial3D

func _ready() -> void:
	_list = JSON.parse_string(FileAccess.get_file_as_string("res://models/models.json"))
	_soot = StandardMaterial3D.new(); _soot.albedo_color = Color(0.045, 0.04, 0.035); _soot.roughness = 0.95; _soot.metallic = 0.2

static func vec(a: Array) -> Vector3: return Vector3(a[0], a[1], a[2])

func _sidecar(file: String) -> Dictionary:
	if not _sidecars.has(file):
		var path := "res://models/%s.json" % file
		_sidecars[file] = JSON.parse_string(FileAccess.get_file_as_string(path)) if FileAccess.file_exists(path) else {}
	return _sidecars[file]

# The downloaded textures are dark; the browser version brightens them the same way.
func _brighten(q: MeshInstance3D, k: float) -> void:
	for i in q.mesh.get_surface_count():
		var m: Material = q.mesh.surface_get_material(i)
		if m is BaseMaterial3D and not _bright.has(m) and m.albedo_texture:
			# field paint is dull: smoother armour mirrors the sun and turns white
			m.roughness = maxf(m.roughness, 1.0 if m.roughness_texture else 0.65); m.metallic = minf(m.metallic, 0.1)
		if m is BaseMaterial3D and not _bright.has(m): _bright[m] = true; m.albedo_color = Color(m.albedo_color.r * k, m.albedo_color.g * k, m.albedo_color.b * k, m.albedo_color.a)

func _bounds(root: Node3D) -> AABB:
	var out := AABB(); var first := true
	for q: MeshInstance3D in root.find_children("*", "MeshInstance3D", true, false):
		var t := Transform3D.IDENTITY; var n: Node = q
		while n != root: t = (n as Node3D).transform * t; n = n.get_parent()
		var b := t * q.get_aabb()
		out = b if first else out.merge(b); first = false
	return out

## A model by its key in models.json, front to +z, moving parts in place.
func make(key: String) -> Craft:
	var c := Craft.new(); c.node = Node3D.new()
	if not _list.has(key): push_warning("no model for " + key); return c
	var entry: Dictionary = _list[key]; var file := String(entry.file).get_basename(); var side := _sidecar(file)
	var g: Node3D = (load("res://models/%s.glb" % file) as PackedScene).instantiate(); c.node.add_child(g)
	var names := {}
	for q: MeshInstance3D in g.find_children("*", "MeshInstance3D", true, false):
		names[String(q.name).to_lower()] = q; c.meshes.append(q); q.gi_mode = GeometryInstance3D.GI_MODE_DYNAMIC
		_brighten(q, entry.get("bright", clampf(0.15 / maxf(0.02, float(side.get("albedo", 0.12))), 1.0, 2.6)))
	if entry.has("length"):
		var b := _bounds(g); g.scale = Vector3.ONE * (float(entry.length) / maxf(b.size.x, b.size.z))
	else: g.scale = Vector3.ONE * float(entry.get("scale", 1))
	g.rotation.y = deg_to_rad(entry.get("rotY", 0))
	c.turret = names.get("turret"); c.gun = names.get("gun")
	if c.turret and side.has("turretPivot"): c.turret.position = vec(side.turretPivot)
	if c.gun and side.has("gunPivot"):
		if c.turret and c.gun.get_parent() != c.turret: c.gun.owner = null; c.gun.reparent(c.turret, false)
		c.gun.position = vec(side.gunPivot); c.gun_at = c.gun.position
	if side.has("muzzle"): c.muzzle = vec(side.muzzle)
	for n: String in names:
		var q: Node3D = names[n]; var tail := n.begins_with("tail")
		if n in ["rotor_blades", "rotor_hub"] and side.has("hub"): q.position = vec(side.hub)
		if n in ["tail_blades", "tail_hub"] and side.has("tailHub"): q.position = vec(side.tailHub)
		if n.contains("rotor") or n == "tail_blades": c.rotors.append([q, Vector3.RIGHT if tail else Vector3.UP, 9.0 if tail else 4.6])
		if key.begins_with("jet") and (n.contains("gear") or n.contains("wheel")): q.visible = false
	return c

func _soldier(side: int, nr: int) -> Man:
	var file := "inf_ru" if side == 1 else ("inf_us" if west == "nato" else "inf_pl")
	var m := Man.new(); m.node = (load("res://models/%s.glb" % file) as PackedScene).instantiate(); add_child(m.node)
	for q: MeshInstance3D in m.node.find_children("*", "MeshInstance3D", true, false):
		if q.name == "at" or q.name == "lod": q.queue_free()
		else: q.gi_mode = GeometryInstance3D.GI_MODE_DISABLED; q.extra_cull_margin = 2; _brighten(q, {"inf_ru": 0.85, "inf_pl": 1.7, "inf_us": 1.2}[file])
	m.player = m.node.find_children("*", "AnimationPlayer", true, false)[0]; m.player.playback_default_blend_time = 0.2
	var h := fposmod(nr * 0.618, 1.0)
	m.node.scale = Vector3.ONE * (0.96 + fposmod(nr * 0.382, 1.0) * 0.08); m.pace = 0.92 + h * 0.16
	return m

func update(dt: float, eye: Vector3) -> void:
	for id: int in battle.unit_ids():
		if not battle.cards.has(id): continue
		if battle.cards[id].cls == "infantry": _squad(id, dt, eye)
		else: _craft(id, dt, eye)
	for id: int in crafts.keys():
		if not battle.has_unit(id): crafts[id].node.queue_free(); crafts.erase(id)
	for id: int in squads.keys():
		if not battle.has_unit(id):
			for m: Man in squads[id]: m.node.queue_free()
			squads.erase(id)
	_fliers()

func _craft(id: int, dt: float, _eye: Vector3) -> void:
	var fresh := not crafts.has(id); var flies: bool = battle.cards[id].cls == "heli"
	if fresh:
		crafts[id] = make(battle.cards[id].key); add_child(crafts[id].node)
		if not flies: crafts[id].dust = effects.dust(crafts[id].node)
	var c: Craft = crafts[id]; var p := battle.unit_pos(id); var yaw := battle.unit_heading(id); var alive := battle.unit_flag(id, Battle.Flag.ALIVE)
	var up := Vector3.UP
	if not flies and p.y < land.height(p.x, p.z) + 0.8: up = land.normal(p.x, p.z)
	c.up = up if fresh else c.up.lerp(up, minf(1.0, dt * 6.0)).normalized()
	var right := Vector3(cos(yaw), 0, -sin(yaw)).slide(c.up).normalized()
	c.node.transform = Transform3D(Basis(right, c.up, right.cross(c.up)), p)
	if alive:
		if c.turret: c.turret.rotation.y = battle.unit_turret(id)
		for r: Array in c.rotors: (r[0] as Node3D).rotate_object_local(r[1], r[2] * TAU * dt * minf(1.0, battle.speed))
	c.recoil = maxf(0.0, c.recoil - dt * 1.6)
	if c.gun: c.gun.position = c.gun_at + Vector3(0, 0, 0.45 * c.recoil)
	if c.dust: c.dust.emitting = alive and absf(battle.unit_speed(id)) > 2.5 and battle.speed > 0
	if not alive and not c.wrecked:
		c.wrecked = true
		for q: MeshInstance3D in c.meshes: q.material_override = _soot
		if c.turret: c.turret.rotation += Vector3(0.05, 0.5, 0.08); c.turret.position += Vector3(0.25, 0.08, 0.1)
		effects.burn(c.node)

func _squad(id: int, dt: float, eye: Vector3) -> void:
	var men := battle.men(id); var side := int(battle.cards[id].side)
	if not squads.has(id): squads[id] = []
	var list: Array = squads[id]
	while list.size() < men.size(): list.append(_soldier(side, id * 8 + list.size()))
	var p := battle.unit_pos(id); var yaw := battle.unit_heading(id); var turn := Basis(Vector3.UP, yaw); var v := absf(battle.unit_speed(id))
	var d := eye.distance_to(p); var inside := men.is_empty(); var lift := maxf(0.0, p.y - land.height(p.x, p.z))
	var firing := battle.unit_flag(id, Battle.Flag.FIRING); var low := battle.unit_flag(id, Battle.Flag.SUPPRESSED) or battle.unit_flag(id, Battle.Flag.DUG_IN)
	for i in list.size():
		var m: Man = list[i]
		m.node.visible = not inside and d < MEN_SEEN
		if inside or i >= men.size(): m.node.visible = false; continue
		var at := p + turn * Vector3(men[i].x, 0, men[i].z); var alive := men[i].y > 0.5
		if not alive:
			if not m.fallen.is_finite(): m.fallen = at
			at = m.fallen
		at.y = land.height(at.x, at.z) + (lift if lift > 0.8 else 0.0); m.node.position = at
		if not m.node.visible: continue
		if alive or m.clip == "":
			var look := yaw + (battle.unit_turret(id) if v < 0.6 else 0.0) + (sin(i * 2.4) * 0.5 if v < 0.6 and not firing else 0.0)
			m.node.rotation.y = look if m.clip == "" else lerp_angle(m.node.rotation.y, look, minf(1.0, dt * 4.0))
		_clip(m, _pick(i, alive, v, firing, low), i, v)
		m.player.active = d < MEN_MOVE or not alive

func _pick(i: int, alive: bool, v: float, firing: bool, low: bool) -> String:
	if not alive: return "die"
	if v > 4.3: return "sprint"
	if v > 2.0: return "run"
	if v > 0.4: return "crouch_run" if low else "walk"
	if firing: return "fire_prone" if low else ["fire_kneel", "fire", "aim", "fire_kneel", "reload"][(i + int(battle.clock / 3.0 + i * 0.7)) % 5]
	return "prone_idle" if low else STILL[i % STILL.size()]

func _clip(m: Man, clip: String, i: int, v: float) -> void:
	if clip != m.clip and m.player.has_animation(clip):
		var a := m.player.get_animation(clip); a.loop_mode = Animation.LOOP_NONE if clip == "die" else Animation.LOOP_LINEAR
		m.player.play(clip, 0.25)
		if clip != "die": m.player.seek(fmod(i * 0.37 + m.pace, a.length))
		m.clip = clip
	var natural: float = {"walk": 1.3, "run": 3.2, "sprint": 5.5, "crouch_run": 2.6}.get(clip, 0.0)
	m.player.speed_scale = minf(battle.speed, 2.0) * (clampf(v / natural, 0.5, 1.6) if natural > 0 else m.pace)

func _fliers() -> void:
	for id: int in battle.drone_ids():
		var info := battle.drone_info(id)
		if not _drones.has(id):
			var key: String = ["drone_fpv", "drone_fpv", "drone_orlan", "drone_lancet"][info.x]
			_drones[id] = make(key); add_child(_drones[id].node)
		var n: Node3D = _drones[id].node; n.position = battle.drone_pos(id)
		n.rotation = Vector3(battle.clock * 5.5, battle.drone_heading(id), battle.clock * 7.2) if info.z == 1 else Vector3(0.1, battle.drone_heading(id), 0)
	_drop(_drones, battle.drone_ids())
	for id: int in battle.jet_ids():
		var info := battle.jet_info(id)
		if not _jets.has(id): _jets[id] = make("jet_west" if info.z == 0 else "jet_east"); add_child(_jets[id].node)
		_jets[id].node.position = battle.jet_pos(id); _jets[id].node.rotation.y = atan2(info.x, info.y)
	_drop(_jets, battle.jet_ids())

func _drop(have: Dictionary, now: Array) -> void:
	for id: int in have.keys():
		if not now.has(id): have[id].node.queue_free(); have.erase(id)

## Buildings of the bases, from the panel message.
func show_bases(list: Array) -> void:
	for d: Dictionary in list:
		var id: String = d.id
		if not _bases.has(id):
			var root := Node3D.new(); root.position = Vector3(d.x, land.height(d.x, d.z), d.z); root.rotation.y = d.rotation; add_child(root); _bases[id] = {"root": root, "down": false}
			for part: Array in BASES.get(d.kind, BASES.supply):
				var g: Node3D = (load("res://models/%s.glb" % part[0]) as PackedScene).instantiate(); root.add_child(g)
				g.position = Vector3(part[1], 0, part[2]); g.rotation.y = part[3]; g.scale = Vector3.ONE * float(part[4])
				g.position.y = land.height((root.transform * g.position).x, (root.transform * g.position).z) - root.position.y
				for q: MeshInstance3D in g.find_children("*", "MeshInstance3D", true, false): _brighten(q, 1.5); q.visible = not String(q.name).begins_with("destroyed")
		if d.destroyed and not _bases[id].down:
			_bases[id].down = true; effects.burn(_bases[id].root)
			for q: MeshInstance3D in _bases[id].root.find_children("*", "MeshInstance3D", true, false): q.material_override = _soot

## Where a shot leaves the gun of a unit, and its direction; false when the unit is not drawn.
func muzzle(id: int) -> Variant:
	if not crafts.has(id) or not crafts[id].gun: return null
	var c: Craft = crafts[id]; c.recoil = 1.0
	return [c.gun.global_transform * c.muzzle, -c.gun.global_basis.z.normalized()]
