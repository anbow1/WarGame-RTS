class_name Battle extends Node
## The battle as last told by the rules, smoothed for drawing: the rules move things 30 times a
## second, the screen shows a moment slightly in the past, always between two known states.

const HEAD := 9
const UNIT := 11
const MAN := 5
const SHELL := 11
const DRONE := 8
const JET := 9
enum Flag { ALIVE = 1, INSIDE = 2, HOLD_FIRE = 4, SUPPRESSED = 8, FIRING = 16, BURNING = 32, DUG_IN = 64, AIRBORNE = 128, BLOWN = 256, SURRENDERED = 512 }
## how far behind the newest state the picture is, in states
const BEHIND := 1.6

class Shot:
	var time: float
	var data: PackedFloat32Array
	## id -> place in data
	var units := {}
	var squads := {}
	var shells := {}
	var drones := {}
	var jets := {}

## id -> what does not change about a unit
var cards := {}
var panel := {}
## what the panel shows of the chosen units (Chosen in protocol.ts)
var chosen := {}
var _own := {}
var speed := 1.0
var winner := -1
var last_command := 0
var step := 1.0 / 30.0
## game time shown now
var clock := 0.0
var _shots: Array[Shot] = []
var _a: Shot
var _b: Shot
var _k := 0.0
## the unit the player steers by hand (crew.gd), -1 none. Its hull, turret and gun follow the mouse through the rules,
## in steps of uneven size; against a camera that turns with every picture that shows, so here they turn evenly.
var hand := -1:
	set(id): hand = id; _even.clear()
## heading, direction of the turret on the field, height of the gun: where they are and how fast they turn
var _even := []
## how quickly they follow what the rules say (1/s)
const FOLLOW := [26.0, 26.0, 14.0]

func add_cards(list: Array) -> void:
	for c: Dictionary in list: cards[int(c.id)] = c

func add_panel(p: Dictionary) -> void:
	panel = p; _own.clear()
	for u: Dictionary in p.own: _own[int(u.id)] = u
## An own unit as the panel tells of it; empty for others.
func own(id: int) -> Dictionary: return _own.get(id, {})

func add_state(d: PackedFloat32Array) -> void:
	var s := Shot.new()
	s.time = d[0]; s.data = d
	last_command = int(d[1]); winner = int(d[2]); speed = d[3]
	var o := HEAD
	for i in int(d[4]): s.units[int(d[o])] = o; o += UNIT
	for i in int(d[5]): s.squads[int(d[o])] = o; o += 2 + int(d[o + 1]) * MAN
	for i in int(d[6]): s.shells[int(d[o])] = o; o += SHELL
	for i in int(d[7]): s.drones[int(d[o])] = o; o += DRONE
	for i in int(d[8]): s.jets[int(d[o])] = o; o += JET
	# a paused battle sends the same moment again
	if not _shots.is_empty() and s.time <= _shots[-1].time: _shots[-1] = s
	else: _shots.append(s)
	if _shots.size() == 1: clock = s.time; _a = s; _b = s

func ready_to_draw() -> bool: return _b != null
func newest() -> Shot: return _shots[-1] if not _shots.is_empty() else null

func advance(dt: float) -> void:
	if _shots.is_empty(): return
	var goal := _shots[-1].time - BEHIND * step * maxf(1.0, speed)
	if speed == 0.0: goal = _shots[-1].time
	else: clock += dt * speed
	# drift back onto the goal; jump only when far off
	if absf(goal - clock) > 0.6: clock = goal
	else: clock += (goal - clock) * minf(1.0, dt * 4.0)
	clock = clampf(clock, _shots[0].time, _shots[-1].time)
	while _shots.size() > 2 and _shots[1].time <= clock: _shots.pop_front()
	_a = _shots[0]; _b = _shots[1] if _shots.size() > 1 else _shots[0]
	_k = clampf((clock - _a.time) / (_b.time - _a.time), 0.0, 1.0) if _b.time > _a.time else 1.0
	_turn_evenly(dt * speed)

func _turn_evenly(dt: float) -> void:
	if hand < 0: return
	if not has_unit(hand): _even.clear(); return
	var yaw := _angle(hand, _a.units, _b.units, 4); var goal := [yaw, yaw + _angle(hand, _a.units, _b.units, 5), _num(hand, _a.units, _b.units, 9)]
	if _even.is_empty(): _even = goal.map(func(v: float) -> Vector2: return Vector2(v, 0)); return
	for i in 3:
		# a spring that comes to rest without swinging over, the same at any number of pictures
		var w: float = FOLLOW[i]; var s: Vector2 = _even[i]; var off := -angle_difference(s.x, goal[i]); var t := (s.y + w * off) * dt; var e := exp(-w * dt)
		_even[i] = Vector2(goal[i] + (off + t) * e, (s.y - w * t) * e)

func unit_ids() -> Array: return _b.units.keys()
func has_unit(id: int) -> bool: return _b != null and _b.units.has(id)

func _num(id: int, list_a: Dictionary, list_b: Dictionary, field: int) -> float:
	var v := _b.data[int(list_b[id]) + field]
	return lerpf(_a.data[int(list_a[id]) + field], v, _k) if list_a.has(id) else v

func _angle(id: int, list_a: Dictionary, list_b: Dictionary, field: int) -> float:
	var v := _b.data[int(list_b[id]) + field]
	return lerp_angle(_a.data[int(list_a[id]) + field], v, _k) if list_a.has(id) else v

func _place(id: int, a: Dictionary, b: Dictionary) -> Vector3: return Vector3(_num(id, a, b, 1), _num(id, a, b, 2), _num(id, a, b, 3))

func unit_pos(id: int) -> Vector3: return _place(id, _a.units, _b.units)
func unit_heading(id: int) -> float: return _angle(id, _a.units, _b.units, 4) if id != hand or _even.is_empty() else wrapf(_even[0].x, -PI, PI)
## against the hull
func unit_turret(id: int) -> float: return _angle(id, _a.units, _b.units, 5) if id != hand or _even.is_empty() else wrapf(_even[1].x - _even[0].x, -PI, PI)
func unit_speed(id: int) -> float: return _b.data[int(_b.units[id]) + 6]
func unit_strength(id: int) -> float: return _b.data[int(_b.units[id]) + 7]
func unit_flag(id: int, f: Flag) -> bool: return int(_b.data[int(_b.units[id]) + 8]) & f != 0
func is_mine(id: int, side: int) -> bool: return int(cards[id].side) == side

## how high the gun is raised (rad)
func unit_elevation(id: int) -> float: return _num(id, _a.units, _b.units, 9) if id != hand or _even.is_empty() else _even[2].x
## how far the ramp is open or the antenna is up, 0..1
func unit_part(id: int) -> float: return _num(id, _a.units, _b.units, 10)

func squad_ids() -> Array: return _b.squads.keys()
## A squad's men in the newer and the older of the two states shown: numbers, place in them (-1 for none), twice, and how far between them.
func squad(id: int) -> Array: return [_b.data, _b.squads[id], _a.data, _a.squads.get(id, -1), _k]

func shell_ids() -> Array: return _b.shells.keys()
func shell_pos(id: int) -> Vector3: return _place(id, _a.shells, _b.shells)
func shell_velocity(id: int) -> Vector3:
	var o: int = _b.shells[id]
	return Vector3(_b.data[o + 4], _b.data[o + 5], _b.data[o + 6])

func shell_is_rocket(id: int) -> bool: return _b.data[int(_b.shells[id]) + 7] > 0.0
## colour of its tracer
func shell_tone(id: int) -> Color: var o: int = _b.shells[id]; return Color(_b.data[o + 8], _b.data[o + 9], _b.data[o + 10])

func drone_ids() -> Array: return _b.drones.keys()
func drone_pos(id: int) -> Vector3: return _place(id, _a.drones, _b.drones)
func drone_heading(id: int) -> float: return _angle(id, _a.drones, _b.drones, 4)
## kind (0 recon, 1 strike, 2 fixed wing, 3 Lancet), side, shot down
func drone_info(id: int) -> Vector3i:
	var o: int = _b.drones[id]
	return Vector3i(int(_b.data[o + 5]), int(_b.data[o + 6]), int(_b.data[o + 7]))

func jet_ids() -> Array: return _b.jets.keys()
func jet_pos(id: int) -> Vector3: return _place(id, _a.jets, _b.jets)
## direction on the ground (x, z) and side
func jet_info(id: int) -> Vector3:
	var o: int = _b.jets[id]
	return Vector3(_b.data[o + 4], _b.data[o + 5], _b.data[o + 6])
func jet_is_f35(id: int) -> bool: return _b.data[int(_b.jets[id]) + 7] > 0.5
func jet_shot_down(id: int) -> bool: return _b.data[int(_b.jets[id]) + 8] > 0.5
