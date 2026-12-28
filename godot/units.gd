class_name Units extends Node3D
## Everything on the field that belongs to the armies: vehicles.gd and men.gd draw the units, here are the
## drones, the jets of air strikes and the buildings of the bases.

const BASES := {
	"hq": [["base/pillbox", 3.5, -2.5, 0.0, 1.2], ["base/tent", -5.0, -3.0, PI / 2, 0.8], ["base/tower", 9.8, 5.2, PI, 1.0], ["base/tarp", -3.5, 5.2, 0.2, 1.0]],
	"supply": [["depot_ammo", 0.0, -1.0, 0.0, 0.95], ["base/tarp", 0.5, -5.2, PI / 2, 0.9]],
	"barracks": [["base/barrack", -4.3, 0.0, 0.0, 0.95], ["base/barrack", 4.3, 0.0, 0.0, 0.95]],
	"outpost": [["base/nest", 0.8, 0.5, 0.0, 1.0], ["base/tower", -4.6, -2.0, PI, 0.9]],
	"ammo": [["depot_ammo", 0.0, 0.0, 0.0, 1.0]], "fuel": [["depot_fuel", 0.0, 0.0, 0.0, 1.0]],
}

var battle: Battle
var land: Land
var effects: Effects
## what the west fights as: "pl" or "nato"
var west := "pl"
var vehicles := Vehicles.new()
var men := Men.new()
var _drones := {}
var _jets := {}
var _bases := {}

func build(clips: Array) -> void:
	vehicles.battle = battle; vehicles.land = land; vehicles.effects = effects; men.battle = battle; men.land = land
	add_child(vehicles); add_child(men); men.build(west, clips)

func update(dt: float, eye: Camera3D) -> void: vehicles.update(dt, eye); men.update(dt, eye); _fliers()

func _fliers() -> void:
	for id: int in battle.drone_ids():
		var info := battle.drone_info(id)
		if not _drones.has(id):
			var key: String = ["drone_fpv", "drone_fpv", "drone_orlan", "drone_lancet"][info.x]
			_drones[id] = Models.make(key); add_child(_drones[id].node)
		var n: Node3D = _drones[id].node; n.position = battle.drone_pos(id)
		n.rotation = Vector3(battle.clock * 5.5, battle.drone_heading(id), battle.clock * 7.2) if info.z == 1 else Vector3(0.1, battle.drone_heading(id), 0)
	_drop(_drones, battle.drone_ids())
	for id: int in battle.jet_ids():
		var info := battle.jet_info(id)
		if not _jets.has(id): _jets[id] = Models.make("jet_f35" if battle.jet_is_f35(id) else ("jet_west" if info.z == 0 else "jet_east")); add_child(_jets[id].node)
		_jets[id].node.position = battle.jet_pos(id); var hit := battle.jet_shot_down(id); _jets[id].node.rotation = Vector3(0.4 if hit else 0.0, atan2(info.x, info.y), 0.8 if hit else 0.0)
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
				for q: MeshInstance3D in g.find_children("*", "MeshInstance3D", true, false): Models.paint(q, 1.5); q.visible = not String(q.name).begins_with("destroyed")
		if d.destroyed and not _bases[id].down:
			_bases[id].down = true; effects.burn(_bases[id].root)
			var parts: Array = _bases[id].root.find_children("*", "MeshInstance3D", true, false)
			# models with a burnt version of their own show that one, the others are sooted
			for q: MeshInstance3D in parts:
				var own: Array = q.get_parent().get_children().filter(func(o: Node) -> bool: return String(o.name).begins_with("destroyed"))
				if own.is_empty(): q.material_override = Models.burnt()
				else: q.visible = q in own
