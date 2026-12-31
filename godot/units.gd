class_name Units extends Node3D
## Everything on the field that belongs to the armies: vehicles.gd and men.gd draw the units, here are the
## drones and the jets of air strikes.

var battle: Battle
var land: Land
var effects: Effects
## what the west fights as: "pl" or "nato", and optional second western army
var west := "pl"
var ally := ""
var vehicles := Vehicles.new()
var men := Men.new()
var _drones := {}
var _jets := {}

func build(clips: Array) -> void:
	vehicles.battle = battle; vehicles.land = land; vehicles.effects = effects; men.battle = battle; men.land = land
	add_child(vehicles); add_child(men); men.build(west, clips, ally)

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
