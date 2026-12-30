class_name Vehicles extends Node3D
## Vehicles and helicopters on the field: they lean with the ground, rock on their springs, roll their wheels
## and belts, raise guns, launchers, ramps and antennas, fall burning from the sky and stand as wrecks.
## The sums are those of the browser version (stance.ts, vehicleMotion.ts, unitView.ts).

const MOVES := 900.0
const IDLE := 0.3
## what a shot does to the shooter: gun slide (m) and the hull's nose going up (rad/s)
const KICK := {"gun": [0.35, 0.22], "howitzer": [0.35, 0.3], "autocannon": [0.15, 0.0], "aagun": [0.15, 0.0], "mortar": [0.15, 0.08]}

class Ride:
	var craft: Models.Craft
	var flies := false
	var width := 3.0
	var length := 7.0
	var hull := 2.0
	var lean := Vector2.ZERO    # pitch and roll of the ground, smoothed
	var spring := Vector4.ZERO  # pitch and roll of the springs, and how fast they move
	var rolled := 0.0
	var belts := Vector2.ZERO
	var at := Vector3.INF
	var yaw := 0.0
	var speed := 0.0
	var turning := 0.0
	var push := 0.0             # acceleration, smoothed
	var spin := IDLE
	var shot := 9.0             # seconds since the last shot that kicks
	var slide := 0.0
	var wrecked := false
	var falling := false
	var drop := 0.0
	var dust := 0.0             # seconds since the last puff of dust
	var soil := 0.0             # how dirty it is, 0..1, and what the picture was last told
	var shown := -1.0

var battle: Battle
var land: Land
var effects: Effects
var rides := {}

## the two helicopters nearest to the eye that blow on the ground: x, z, how high, how hard (0..1)
var wash: Array[Vector4] = []

func update(dt: float, eye: Camera3D) -> void:
	wash.clear(); var sides := eye.get_frustum(); var from := eye.global_position
	for id: int in battle.unit_ids():
		if not battle.cards.has(id) or battle.cards[id].cls == "infantry": continue
		var r: Ride = rides.get(id)
		if r == null: r = _new(id)
		var p := battle.unit_pos(id); var near := from.distance_squared_to(p) < MOVES * MOVES
		for s: Plane in sides: if s.distance_to(p) > 14.0: near = false; break
		if not battle.unit_flag(id, Battle.Flag.ALIVE) and not battle.unit_flag(id, Battle.Flag.SURRENDERED): _lost(id, r, p, dt * battle.speed)
		elif r.flies: _fly(id, r, p, dt * battle.speed, near)
		else: _drive(id, r, p, dt * battle.speed, near)
	for id: int in rides.keys():
		if not battle.has_unit(id): rides[id].craft.node.queue_free(); rides.erase(id)
	wash.sort_custom(func(a: Vector4, b: Vector4) -> bool: return Vector2(a.x - from.x, a.y - from.z).length_squared() < Vector2(b.x - from.x, b.y - from.z).length_squared())
	for i in 2: RenderingServer.global_shader_parameter_set(["wash_g", "wash2_g"][i], wash[i] if i < wash.size() else Vector4.ZERO)

func _new(id: int) -> Ride:
	var card: Dictionary = battle.cards[id]; var r := Ride.new(); r.craft = Models.make(card.key); add_child(r.craft.node)
	r.flies = card.cls == "heli"; r.length = card.size[0]; r.width = card.size[1]; r.hull = card.size[2]
	if r.flies and battle.unit_flag(id, Battle.Flag.AIRBORNE): r.spin = 1.0
	r.soil = 0.12 if r.flies else 0.28 + 0.34 * fposmod(id * 0.618, 1.0); _soil(id, r)
	rides[id] = r; return r

func _soil(id: int, r: Ride) -> void:
	r.shown = r.soil
	for q in r.craft.meshes: q.set_instance_shader_parameter("soil", Vector2(r.soil, fposmod(id * 0.377, 1.0)))

# Speed, turn and push of this moment from where the unit was drawn before.
func _feel(id: int, r: Ride, yaw: float, dt: float) -> void:
	var v := battle.unit_speed(id)
	if dt > 0.0:
		var k := 1.0 - exp(-dt / 0.12)
		r.push += ((v - r.speed) / dt - r.push) * k; r.turning += (angle_difference(r.yaw, yaw) / dt - r.turning) * k
	r.speed = v; r.yaw = yaw

func _drive(id: int, r: Ride, p: Vector3, dt: float, near: bool) -> void:
	var c := r.craft; var yaw := battle.unit_heading(id); var turret := battle.unit_turret(id); var v := battle.unit_speed(id)
	var fresh := not r.at.is_finite() or r.at.distance_squared_to(p) > 400.0
	if near and v > 3.0: _dust(id, r, p, yaw, v, dt)
	# three kilometres of driving, half of that in the wet, make a clean vehicle as dirty as it gets
	r.soil = minf(1.0, r.soil + absf(v) * dt * (0.00066 if effects.wet > 0.5 else 0.00033))
	if absf(r.soil - r.shown) > 0.02: _soil(id, r)
	if not near and not fresh:
		# only where it is; it is put right when it comes into view
		c.node.position = p; c.node.rotation.y = yaw; r.at = Vector3.INF; return
	if fresh: r.at = p; r.yaw = yaw; r.speed = v; r.push = 0; r.turning = 0; r.spring = Vector4.ZERO
	var f := Vector3(sin(yaw), 0, cos(yaw)); var left := Vector3(f.z, 0, -f.x)
	var gone := (p - r.at).dot(f); var turned := angle_difference(r.yaw, yaw); r.at = p
	_feel(id, r, yaw, dt)
	var goal := Vector2.ZERO
	# on a bridge the deck is level
	if p.y < land.height(p.x, p.z) + 0.8:
		var a := f * r.length * 0.4; var b := left * r.width * 0.4
		goal = Vector2(-atan2(_ground(p + a, r) - _ground(p - a, r), r.length * 0.8), atan2(_ground(p + b, r) - _ground(p - b, r), r.width * 0.8))
	r.lean = goal if fresh else r.lean + (goal - r.lean) * (1.0 - exp(-dt / 0.15))
	_rock(r, Vector2(clampf(-r.push * 0.012, -0.06, 0.06), clampf(r.turning * v * 0.004, -0.04, 0.04)), dt)
	r.rolled += gone; r.belts += Vector2(gone - turned * r.width * 0.4, gone + turned * r.width * 0.4)
	p.y += (0.03 if battle.cards[id].tracked else 0.015) * sin(r.rolled * 2.3) * minf(1.0, absf(v) / 5.0)
	c.node.transform = Transform3D(Basis.from_euler(Vector3(r.lean.x + r.spring.x, yaw, r.lean.y + r.spring.y)), p)
	var part := battle.unit_part(id); var up := battle.unit_elevation(id)
	if c.moving.size() > 0:
		var m := Vector4(r.rolled / c.unit, fposmod(r.belts.x * c.scroll, 1.0), fposmod(r.belts.y * c.scroll, 1.0), 0.0 if c.mast else part)
		for q in c.moving: q.set_instance_shader_parameter("motion", m)
	if c.mast: c.mast.scale.y = 1.0 - (1.0 - part) * 0.74
	if c.gun:
		r.shot += dt; var s := _slide(r.shot, r.slide)
		c.gun.rotation.x = up; c.gun.position = c.gun_at + Vector3(0, -sin(up), cos(up)) * s
	# a launcher box without a gun of its own rises as a whole
	if c.turret: c.turret.basis = Basis(Vector3.UP, turret) * Basis(Vector3.RIGHT, up if not c.gun and battle.cards[id].cls == "artillery" else 0.0)

## Dust behind the vehicle on earth, none on paving, in water or under trees.
func _dust(id: int, r: Ride, p: Vector3, yaw: float, v: float, dt: float) -> void:
	r.dust += dt
	if r.dust < 0.22: return
	r.dust = 0.0; var road := land.road_kind(p.x, p.z)
	if road == 2 or p.y < land.water_level() + 0.5 or p.y > land.height(p.x, p.z) + 0.8 or land.forest.wood(p.x, p.z) > 0.5: return
	var back := Vector3(-sin(yaw), 0, -cos(yaw)); effects.dust(p + back * r.length * 0.5, back, v, r.width, road == 1)

func _ground(p: Vector3, r: Ride) -> float:
	var h := land.height(p.x, p.z)
	return maxf(h, land.water_level() - r.hull * 0.55)

# A damped spring towards `goal`, in small steps so that a slow frame cannot shake it apart.
func _rock(r: Ride, goal: Vector2, dt: float) -> void:
	var n := maxi(1, ceili(dt / 0.02)); var h := dt / n; var s := r.spring
	for i in n:
		s.z += ((goal.x - s.x) * 42.25 - s.z * 10.14) * h; s.w += ((goal.y - s.y) * 42.25 - s.w * 10.14) * h
		s.x += s.z * h; s.y += s.w * h
	r.spring = s

func _slide(t: float, far: float) -> float:
	if t >= 0.29: return 0.0
	if t < 0.04: return far * t / 0.04
	return far * (1.0 - smoothstep(0.04, 0.29, t))

func _fly(id: int, r: Ride, p: Vector3, dt: float, near: bool) -> void:
	var yaw := battle.unit_heading(id)
	if not r.at.is_finite(): r.yaw = yaw; r.speed = battle.unit_speed(id)
	r.at = p; _feel(id, r, yaw, dt)
	var goal := Vector2(clampf(minf(0.25, r.speed / 260.0) + r.push * 0.012, -0.2, 0.35), -clampf(atan(r.speed * r.turning / 9.81) * 1.5, -0.436, 0.436))
	r.lean += (goal - r.lean) * (1.0 - exp(-dt / 0.5))
	r.craft.node.transform = Transform3D(Basis.from_euler(Vector3(r.lean.x, yaw, r.lean.y)), p)
	r.spin = move_toward(r.spin, 1.0 if battle.unit_flag(id, Battle.Flag.AIRBORNE) else IDLE, dt * 0.175)
	if near: _rotors(r, dt)
	var floor_ := maxf(land.height(p.x, p.z), land.water_level()); var high := p.y - floor_; var k := Effects.blowing(high) * clampf((r.spin - 0.4) * 1.7, 0.0, 1.0)
	if k <= 0.0: return
	wash.append(Vector4(p.x, p.z, high, k))
	if near and dt > 0.0: r.dust += dt * k; effects.downwash(Vector3(p.x, floor_, p.z), k, r)

func _rotors(r: Ride, dt: float) -> void:
	for a: Array in r.craft.rotors: (a[0] as Node3D).rotate_object_local(a[1], a[2] * 28.0 * r.spin * dt)

# From the last blow to a wreck: a helicopter spins down first.
func _lost(id: int, r: Ride, p: Vector3, dt: float) -> void:
	if r.wrecked: return
	var n := r.craft.node; var floor_ := land.height(p.x, p.z)
	if r.flies:
		if not r.falling:
			# a wreck seen for the first time already lies there
			r.falling = r.at.is_finite() and r.at.y > floor_ + 4.0
			if r.falling: effects.core(r.at, 1.6); effects.debris(r.at, 20, 8, 10, true)
		if r.falling:
			r.drop += 9.8 * dt; r.at.y -= r.drop * dt; r.lean = r.lean.lerp(Vector2(0.35, 0.5), minf(1.0, dt)); r.yaw += minf(r.drop, 5.0) * dt
			effects.trailing(r.at, dt); r.at.x = p.x; r.at.z = p.z; r.spin = maxf(0.2, r.spin - dt * 0.25); _rotors(r, dt)
			n.transform = Transform3D(Basis.from_euler(Vector3(r.lean.x, r.yaw, r.lean.y)), r.at)
			if r.at.y > floor_ + 0.5: return
			effects.death(Vector3(p.x, floor_, p.z), true)
		# the legs have given way: it lies on its belly, the tail on the ground
		p.y = floor_ - 0.9
		n.transform = Transform3D(_stand(p, r.yaw if r.falling else battle.unit_heading(id)) * Basis.from_euler(Vector3(0.02, 0, 0.16)), p)
	else:
		if not r.at.is_finite(): r.lean = Vector2.ZERO
		n.transform = Transform3D(_stand(p, battle.unit_heading(id)), p)
	_wreck(id, r)

func _stand(p: Vector3, yaw: float) -> Basis:
	var up := land.normal(p.x, p.z) if p.y < land.height(p.x, p.z) + 0.8 else Vector3.UP
	var right := Vector3(cos(yaw), 0, -sin(yaw)).slide(up).normalized()
	return Basis(right, up, right.cross(up))

func _wreck(id: int, r: Ride) -> void:
	r.wrecked = true; var c := r.craft
	for q in c.meshes: q.material_override = Models.burnt()
	for a: Array in c.rotors: (a[0] as Node3D).visible = false
	if c.gun: c.gun.position = c.gun_at; c.gun.rotation.x = -0.07
	if c.turret:
		c.turret.basis = Basis(Vector3.UP, battle.unit_turret(id))
		# an ammunition fire lifts the turret off its ring
		if battle.unit_flag(id, Battle.Flag.BLOWN): c.turret.basis *= Basis.from_euler(Vector3(0.1, 0.5, 0.35)); c.turret.position += Vector3(0.5, 0.55, 0.3)

## The gun and the hull of a unit that has just fired.
func kick(id: int, kind: String) -> void:
	if not rides.has(id) or not KICK.has(kind): return
	var r: Ride = rides[id]; r.shot = 0.0; r.slide = KICK[kind][0]; r.spring.z -= KICK[kind][1]

## Where a shot leaves the gun of a unit, and its direction; null when it has none.
func muzzle(id: int) -> Variant:
	if not rides.has(id) or not rides[id].craft.gun: return null
	var c: Models.Craft = rides[id].craft
	return [c.gun.global_transform * c.muzzle, -c.gun.global_basis.z.normalized()]
