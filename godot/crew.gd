class_name Crew extends Node
## The player at the controls of one tank, helicopter or drone (stage J8 of docs/PLAN-GODOT.md): the view
## from behind it or through its sight, the keys, and the way back to command. How it drives, flies and
## fires is worked out by the rules (src/rts/sim/hands.ts); the sight is drawn by sight.gd.

## Sat down or got up.
signal changed(on: bool)

## the views: from behind first (not for drones), then through the sight, each closer; how wide (degrees)
const VIEWS := {"tank": [58.0, 24.0, 9.0, 4.0], "heli": [62.0, 40.0, 12.0, 4.5], "recon": [64.0, 24.0, 8.0], "fpv": [82.0]}
## how far down and up one can look (rad)
const LEAN := {"tank": [-0.4, 0.5], "heli": [-1.2, 0.5], "recon": [-1.5, 0.35], "fpv": [-1.45, 1.1]}
## how far behind and how high over it the camera stands (m)
const BEHIND := {"tank": [10.5, 4.2], "heli": [24.0, 7.5]}
## the rules are told of the hands with every picture, but not more often than this
const SEND_S := 1.0 / 95.0

var game: Node3D
var sight := Sight.new()
var feel := Feel.new()
var on := false
## the unit or drone, and what its crew sees (Crew in protocol.ts)
var id := -1
var kind := ""
var data := {}
var yaw := 0.0
var pitch := 0.0
var view := 0
var weapon := 0
## thermal sight: 0 off, 1 warm is white, 2 warm is black; only through the sight or a drone's camera
var heat := 0
## how it ended, while the last picture still stands
var last_words := ""
var _firing := false
var _lasing := false
var _climb := [false, false]
var _sent := 0.0
var _told := []
var _place := Vector3.ZERO
var _back := {}
var _leaving := false
var _shake := 0.0
var _roll := 0.0
var _hidden: Node3D
var _still := 0.0
# where the gun looks: from, and which way, without the shaking
var _aim := [Vector3.ZERO, Vector3.FORWARD]

func setup(g: Node3D) -> void:
	game = g; sight.crew = self; sight.visible = false; add_child(feel); process_mode = Node.PROCESS_MODE_ALWAYS
	g.rules.crew_came.connect(_told_of)

## Asks for the controls of the first of the chosen units that has them.
func take(what: String) -> void:
	if on: return
	var c := {"k": "take", "ids": game.hand.ids()}
	if what != "take": c["drone"] = what.trim_prefix("take-")
	game.rules.send({"k": "pause", "on": false}); game.rules.send(c)

func leave() -> void:
	if not on or _still > 0.0: return
	_leaving = true; game.rules.send({"k": "release"})

func _told_of(c: Variant) -> void:
	if c != null:
		data = c
		if not on: _sit(c)
	elif on and _still <= 0.0:
		if _leaving or game.over or game.battle.winner >= 0: _get_up()
		else:
			# the last picture stands a moment, so that one sees what happened
			_still = 0.1 if Settings.testing else 1.8; _firing = false
			last_words = {"fpv": "KONIEC OBRAZU", "recon": "DRON WRACA SAM"}.get(kind, "MASZYNA STRACONA")

func _sit(c: Dictionary) -> void:
	on = true; id = int(c.id); kind = c.kind; view = 0; weapon = 0; heat = 0; last_words = ""; _leaving = false; _firing = false; _lasing = false; _told = []; _climb = [false, false]; _still = 0.0; _shake = 0.0; _roll = 0.0
	var b: Battle = game.battle; var cam: RtsCamera = game.camera; var from := id if flying() == false else int(c.squad)
	yaw = b.unit_heading(from) + (b.unit_turret(from) if kind == "tank" else 0.0) if b.has_unit(from) else cam.yaw + PI
	_place = b.unit_pos(from) if b.has_unit(from) else cam.target
	if b.drone_ids().has(id): yaw = b.drone_heading(id)
	pitch = {"tank": 0.0, "heli": -0.08, "recon": -0.35, "fpv": 0.0}[kind]
	_back = {"distance": clampf(cam.distance, 90.0, 700.0), "yaw": cam.yaw, "tilt": cam.tilt, "fov": cam.fov}
	b.hand = -1 if flying() else id
	game.hand.leave(); game.hand.clear(); sight.visible = true; sight.seated(); feel.seated(); _mouse(true); changed.emit(true)

func _get_up() -> void:
	on = false; id = -1; data = {}; game.battle.hand = -1; _still = 0.0; sight.visible = false; feel.off(); game.weather.heat(false); _show_all(); _mouse(false); game.reach(1.0)
	var cam: RtsCamera = game.camera; cam.fov = _back.fov; cam.look_at_place(_place, _back.distance); cam.yaw = _back.yaw; cam.tilt = _back.tilt; changed.emit(false)

func flying() -> bool: return kind in ["recon", "fpv"]
## Looking through the sight or the camera of the machine itself.
func inside() -> bool: return view > 0 or flying()
func warmth() -> int: return heat if on and inside() else 0
func ahead() -> Vector3: return Vector3(sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch))

func _mouse(caught: bool) -> void:
	if DisplayServer.get_name() == "headless": return
	var want := Input.MOUSE_MODE_CAPTURED if caught else Input.MOUSE_MODE_VISIBLE
	if Input.mouse_mode != want: Input.mouse_mode = want

func _held(k: Key, other := KEY_NONE) -> bool: return Input.is_physical_key_pressed(k) or (other != KEY_NONE and Input.is_key_pressed(other))

## Every picture: the camera on the machine, and the hands on the controls told to the rules.
func update(dt: float) -> void:
	var asks: bool = game.hud.asking(); _mouse(not asks and get_window().has_focus())
	if _still > 0.0:
		_still -= dt
		if _still <= 0.0: _get_up(); return
	_stand(dt)
	if _still > 0.0 or asks: return
	var ahead_ := float(_held(KEY_W, KEY_UP)) - float(_held(KEY_S, KEY_DOWN)); var side := float(_held(KEY_D, KEY_RIGHT)) - float(_held(KEY_A, KEY_LEFT)); var up := float(_held(KEY_SPACE)) - float(_held(KEY_CTRL) or _held(KEY_C))
	# flying machines go at an easy pace, with Shift as fast as they can
	if kind != "tank" and ahead_ > 0.0 and not _held(KEY_SHIFT): ahead_ = 0.5
	var o: Vector3 = _aim[0]; var d: Vector3 = _aim[1]
	_sent += dt; var now := [ahead_, side, up, _firing, _lasing, weapon]
	if _sent < SEND_S and now == _told: return
	_sent = 0.0; _told = now
	game.rules.send({"k": "steer", "id": id, "drive": ahead_, "turn": side, "climb": up, "o": [o.x, o.y, o.z], "d": [d.x, d.y, d.z], "fire": _firing, "lase": _lasing, "weapon": weapon})

func _stand(dt: float) -> void:
	var b: Battle = game.battle; var land: Land = game.land; var cam: RtsCamera = game.camera
	var there := b.drone_ids().has(id) if flying() else b.has_unit(id)
	if there: _place = b.drone_pos(id) if flying() else b.unit_pos(id)
	_shake = lerpf(_shake, 0.0, 1.0 - exp(-dt * 9.0)); var look := ahead(); var eye := _place
	if inside():
		var high := 1.0 if flying() or not b.cards.has(id) else float(b.cards[id].size[2])
		match kind:
			"tank": eye += Vector3(0, high + 0.35, 0)
			"heli": eye += Vector3(0, -0.4, 0) + look * 3.0
			_: eye += look * 0.25
	else:
		var w: Array = BEHIND[kind]; eye += Vector3(0, w[1], 0) - look * float(w[0])
	eye.y = maxf(eye.y, maxf(land.height(eye.x, eye.z), land.water_level()) + (0.3 if flying() else 1.2))
	_hide(b, there)
	cam.near = 0.12 if inside() else 0.3
	cam.fov = lerpf(cam.fov, VIEWS[kind][view], 1.0 - exp(-dt * 14.0))
	_roll = lerpf(_roll, (float(_held(KEY_D, KEY_RIGHT)) - float(_held(KEY_A, KEY_LEFT))) * -0.16 if kind == "fpv" and _still <= 0.0 else 0.0, 1.0 - exp(-dt * 5.0))
	var basis := Basis.looking_at(look.rotated(Vector3.UP.cross(look).normalized(), -_shake), Vector3.UP); _aim = [eye, -basis.z]
	var runs: float = game.battle.speed; feel.shake(kind, _place, cam.fov, there and runs > 0.0, dt * minf(runs, 1.0))
	cam.global_transform = Transform3D(basis * Basis.from_euler(Vector3(feel.turned.x, feel.turned.y, feel.turned.z + _roll)), eye); game.weather.heat(warmth() > 0); feel.show_on(cam, kind, inside(), game.weather, dt, warmth())
	# the small map, the sounds and the detail of the land follow the machine
	cam.target = Vector3(_place.x, land.height(_place.x, _place.z), _place.z); cam.distance = 30.0
	RenderingServer.global_shader_parameter_set("oko_g", eye); sight.queue_redraw()

# The machine itself is not in its own picture.
func _hide(b: Battle, there: bool) -> void:
	var n: Node3D = null
	if there:
		if flying(): n = game.units._drones[id].node if game.units._drones.has(id) else null
		else: n = game.units.vehicles.rides[id].craft.node if game.units.vehicles.rides.has(id) else null
	if n != _hidden: _show_all(); _hidden = n
	if n: n.visible = not inside()
func _show_all() -> void:
	if is_instance_valid(_hidden): _hidden.visible = true
	_hidden = null

## A blast somewhere: near enough, it shakes the machine and throws earth on the glass.
func heard(e: Dictionary) -> void:
	if not on or e.get("old", false): return
	var size := 0.0
	match e.t:
		"impact": size = float(e.size)
		"bomb": size = 7.0
		"death": size = 3.0 if e.catastrophic else 1.6
		"depotDestroyed": size = 5.0
		"hit": size = 0.9
		"aps": size = 0.7
	if size > 0.3 and int(e.get("unitId", -1)) != id: feel.struck(size, game.camera.global_position.distance_to(Vector3(e.get("x", 0), e.get("y", 0), e.get("z", 0))), e.t in ["impact", "bomb"] and not e.get("water", false))

## The gun has fired: the sight jumps.
func kicked(who: int, what: String) -> void: if on and who == id: _shake = {"gun": 0.02, "autocannon": 0.003, "atgm": 0.004}.get(what, 0.0)

func _input(e: InputEvent) -> void:
	if not on or game.hud.asking(): return
	if e is InputEventMouseMotion:
		var k: float = 0.0022 * Settings.mouse * game.camera.fov / 60.0; yaw = wrapf(yaw - e.relative.x * k, -PI, PI); var by: float = e.relative.y * k * (1.0 if Settings.flip else -1.0)
		pitch = clampf(pitch + by, LEAN[kind][0], LEAN[kind][1])
	elif e is InputEventMouseButton: _button(e)
	elif e is InputEventKey: if not _key(e): return
	else: return
	get_viewport().set_input_as_handled()

func _button(e: InputEventMouseButton) -> void:
	match e.button_index:
		# a scout has nothing to fire: it marks what it sees
		MOUSE_BUTTON_LEFT:
			if kind == "recon": _lasing = e.pressed
			else: _firing = e.pressed
		MOUSE_BUTTON_RIGHT: if e.pressed: zoom(0 if view > 0 else 1)
		MOUSE_BUTTON_WHEEL_UP: if e.pressed: zoom(view + 1)
		MOUSE_BUTTON_WHEEL_DOWN: if e.pressed: zoom(view - 1)

func zoom(to: int) -> void: view = clampi(to, 0, VIEWS[kind].size() - 1); game.reach(reach())
func reach() -> float: return 1.8 if on and VIEWS[kind][view] < 15.0 else 1.0

# False for the keys that belong to nobody here.
func _key(e: InputEventKey) -> bool:
	var k := e.physical_keycode if e.physical_keycode else e.keycode
	if k == KEY_R or k == KEY_E: _lasing = e.pressed; return true
	if not e.pressed or e.echo: return k != KEY_F12
	if k >= KEY_1 and k <= KEY_9: weapon = mini(k - KEY_1, maxi(0, data.get("weapons", []).size() - 1)); return true
	match k:
		KEY_ENTER, KEY_KP_ENTER, KEY_ESCAPE: leave()
		# from behind it first goes to the sight, there is no such camera outside
		KEY_T:
			if inside(): heat = (heat + 1) % 3
			else: zoom(1); heat = maxi(heat, 1)
		KEY_V, KEY_F: zoom(0 if view > 0 else 1)
		KEY_Q: weapon = (weapon + 1) % maxi(1, data.get("weapons", []).size())
		KEY_M: game.rules.send({"k": "smoke", "ids": [id]})
		KEY_J: game.rules.send({"k": "callFire"})
		KEY_N: _air()
		KEY_P: game.hand.pause()
		KEY_F1, KEY_F2, KEY_F3, KEY_F4: game.hand._key(e)
		KEY_H: sight.help = not sight.help
	return true

# A strike of the air force at the place looked at.
func _air() -> void:
	var air: Array = game.battle.panel.get("air", [])
	if air.is_empty(): return
	if air[0].off: game.hud.news(air[0].text); return
	var o: Vector3 = _aim[0]; var d: Vector3 = _aim[1]
	game.rules.send({"k": "point", "mode": "airstrike", "build": "", "ids": [], "unit": int(data.get("under", -1)), "o": [o.x, o.y, o.z], "d": [d.x, d.y, d.z]})

func _notification(what: int) -> void: if what == NOTIFICATION_EXIT_TREE: _mouse(false)
