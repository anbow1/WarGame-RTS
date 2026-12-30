extends SceneTree
## Takes over a tank, a helicopter and drones with the mouse and keys, does a part of an attack with
## each and goes back to command.
##   godot --headless --path godot --script res://tests/crew.gd -- start=pl,ru,42 nobases [only=tank|drone|heli]
var g: Node3D
var bad := 0
var held := {}

func _initialize() -> void:
	g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()

func check(what: String, ok: bool) -> void:
	print(("ok    " if ok else "FAIL  ") + what)
	if not ok: bad += 1

func until(f: Callable, seconds := 8.0) -> bool:
	var end := Time.get_ticks_msec() + int(seconds * 1000)
	while Time.get_ticks_msec() < end:
		if f.call(): return true
		await process_frame
	return false
func wait(seconds: float) -> void: var end: float = g.battle.clock + seconds; await until(func() -> bool: return g.battle.clock >= end, seconds * 4 + 5)

## A key as the keyboard sends it, so that asking which keys are held works too.
func press(k: Key, down := true) -> void: var e := InputEventKey.new(); e.physical_keycode = k; e.keycode = k; e.pressed = down; Input.parse_input_event(e); Input.flush_buffered_events()
func tap(k: Key) -> void: press(k); press(k, false)
func button(b: MouseButton, down: bool) -> void: var e := InputEventMouseButton.new(); e.button_index = b; e.pressed = down; root.push_input(e, true)
## Turns the head towards a place, as fast as the mouse can.
func look(at: Vector3) -> void:
	var d: Vector3 = at - g.camera.global_position; var c: Crew = g.crew; var k: float = 0.0022 * Settings.mouse * g.camera.fov / 60.0; var e := InputEventMouseMotion.new()
	e.relative = Vector2(-angle_difference(c.yaw, atan2(d.x, d.z)) / k, -(atan2(d.y, Vector2(d.x, d.z).length()) - c.pitch) / k); root.push_input(e, true)

func first(cls: String, dead := false) -> int:
	for id: int in g.battle.unit_ids(): if g.battle.cards[id].cls == cls and g.battle.is_mine(id, g.side) and (dead or g.battle.unit_flag(id, Battle.Flag.ALIVE)): return id
	return -1
func take(id: int, k := KEY_ENTER) -> bool:
	g.hand.choose([id]); await until(func() -> bool: return not g.hand.chosen().is_empty(), 5); tap(k); return await until(func() -> bool: return g.crew.on, 4)

func _run() -> void:
	check("battle starts", await until(func() -> bool: return g.battle.ready_to_draw() and g.camera != null, 40))
	if bad: quit(1); return
	for i in 20: await process_frame
	var only: String = g._args.get("only", "")
	if only in ["", "tank"]: await _tank(first("tank"))
	if only in ["", "drone"]: await _drones()
	if only in ["", "heli"]: await _heli()
	print("ALL GOOD" if bad == 0 else "FAILED: %d" % bad); g.rules.stop(); quit(1 if bad else 0)

func _strike(id: int) -> bool:
	g.hand.choose([id]); await until(func() -> bool: return not g.hand.chosen().is_empty(), 5); g.hand.order("take-fpv"); return await until(func() -> bool: return g.crew.on and g.crew.kind == "fpv", 4)

func _tank(id: int) -> void:
	var b: Battle = g.battle; var c: Crew = g.crew
	g.hand.choose([id]); await until(func() -> bool: return not g.hand.chosen().is_empty(), 5)
	check("a tank can be taken over, a drone of it not", g.hand.can("take") and not g.hand.can("take-recon")); g.hud.orders.update(); check("there is a button", g.hud.orders.buttons.take.visible)
	check("Enter sits down in the tank", await take(id) and c.id == id and c.kind == "tank"); check("the sight is there, the shop is not", c.sight.visible and not g.hud.shop.visible and g.hand.selected.is_empty())
	var from := b.unit_pos(id); press(KEY_W); await wait(4.0); press(KEY_W, false); check("W drives (%.0f m, %.0f km/h)" % [b.unit_pos(id).distance_to(from), c.data.speed * 3.6], b.unit_pos(id).distance_to(from) > 8 and c.data.speed > 2)
	var near: Vector3 = g.camera.global_position + Vector3(4, 0, 4); g._events([{"t": "impact", "x": near.x, "y": near.y, "z": near.z, "size": 3.0, "water": false}]); var shaken := 0.0
	# it swings to and fro: one picture may catch it in the middle
	for i in 12: await process_frame; shaken = maxf(shaken, c.feel.turned.length())
	check("a blast nearby shakes the view, not the aim, and throws earth on the glass", shaken > 0.004 and c.feel.dirt > 0.1 and (c._aim[1] as Vector3).angle_to(c.ahead()) < 0.003)
	Settings.shake = 0.0; await process_frame; await process_frame; check("shaking can be turned off", c.feel.turned == Vector3.ZERO); Settings.shake = 1.0
	var h := b.unit_heading(id); press(KEY_D); await wait(1.5); press(KEY_D, false); check("D turns to the right", angle_difference(h, b.unit_heading(id)) < -0.2)
	check("the camera stands behind it", g.camera.global_position.distance_to(b.unit_pos(id)) < 14); button(MOUSE_BUTTON_RIGHT, true); await wait(0.5)
	check("the sight of the tank: close, and the tank not in the way", c.view == 1 and g.camera.fov < 26 and not g.units.vehicles.rides[id].craft.node.visible)
	look(b.unit_pos(id) + Vector3(sin(h + 2.0), 0, cos(h + 2.0)) * 300); await wait(4.5); check("the turret follows the look (%.2f)" % c.data.range, c.data.laid)
	var had: float = c.data.weapons[0][1]; button(MOUSE_BUTTON_LEFT, true); await wait(0.4); button(MOUSE_BUTTON_LEFT, false); check("it fires and loads", c.data.weapons[0][1] == had - 1 and c.data.reload > 1.0)
	tap(KEY_2); await wait(0.3); check("the other kind of round", int(c.data.weapon) == 1)
	tap(KEY_J); await wait(0.3)
	tap(KEY_ESCAPE); check("Escape goes back to command", await until(func() -> bool: return not c.on, 3)); check("with everything as before", g.hud.shop.visible and not c.sight.visible and g.units.vehicles.rides[id].craft.node.visible and is_equal_approx(g.camera.fov, 42.0) and g.camera.target.distance_to(b.unit_pos(id) * Vector3(1, 0, 1) + Vector3(0, g.camera.target.y, 0)) < 30)
	check("the tank stands and waits for orders", await until(func() -> bool: return absf(b.unit_speed(id)) < 0.2, 6))

func _drones() -> void:
	var b: Battle = g.battle; var c: Crew = g.crew; var id := -1
	g.rules.send({"k": "unload", "ids": b.unit_ids().filter(func(q: int) -> bool: return b.is_mine(q, g.side))}); await until(func() -> bool: return b.unit_ids().any(func(q: int) -> bool: return b.cards.has(q) and b.cards[q].cls == "infantry"), 15); await wait(3.0)
	for q: int in b.unit_ids(): if id < 0 and b.cards[q].cls == "infantry" and b.is_mine(q, g.side): g.hand.choose([q]); await until(func() -> bool: return not g.hand.chosen().is_empty(), 5); if g.hand.can("take-recon") and g.hand.can("take-fpv"): id = q
	check("a squad with drones", id >= 0)
	if id >= 0:
		check("Enter sends up its scout", await take(id) and c.kind == "recon" and int(c.data.squad) == id); press(KEY_SPACE); press(KEY_W); press(KEY_SHIFT); await wait(6.0)
		check("it flies up and away (%.0f m high, %.0f km/h)" % [c.data.alt, c.data.speed * 3.6], c.data.alt > 30 and c.data.speed > 10); press(KEY_SPACE, false); press(KEY_W, false); press(KEY_SHIFT, false)
		check("it is seen through its camera", c.inside() and not g.units._drones[c.id].node.visible); await wait(3.0); check("let go, it hovers", c.data.speed < 1.5); check("battery and signal are told", c.data.battery < 1.0 and c.data.signal > 0.5)
		tap(KEY_ENTER); check("back to command", await until(func() -> bool: return not c.on, 3) and not b.drone_ids().is_empty())
		# ---- the strike drone, into the ground
		check("Shift+Enter sends up the strike drone", await _strike(id)); look(g.camera.global_position + Vector3(0, -30, 0) + c.ahead() * Vector3(40, 0, 40)); press(KEY_W); var was: int = c.id
		check("it goes off on what it hits, and command comes back", await until(func() -> bool: return not c.on, 14) and not b.drone_ids().has(was)); press(KEY_W, false)

func _heli() -> void:
	var b: Battle = g.battle; var c: Crew = g.crew; var from: Vector3; var had: float
	var id := first("heli")
	if id < 0:
		g.rules.send({"k": "speed", "v": 4}); g.hud.shop.bought.emit("p-heli"); await until(func() -> bool: return first("heli") >= 0, 60); id = first("heli"); g.rules.send({"k": "speed", "v": 1})
	check("a helicopter", id >= 0)
	if id >= 0:
		check("Enter sits down in the helicopter", await take(id) and c.kind == "heli"); from = b.unit_pos(id); press(KEY_W); press(KEY_SHIFT); await wait(6.0); press(KEY_W, false); press(KEY_SHIFT, false)
		check("it flies (%.0f km/h)" % (c.data.speed * 3.6), b.unit_pos(id).distance_to(from) > 60 and c.data.speed > 20); await wait(7.0); check("let go, it hovers", c.data.speed < 3.0)
		var alt: float = c.data.alt; press(KEY_SPACE); await wait(2.0); press(KEY_SPACE, false); check("Space climbs", c.data.alt > alt + 8)
		g.rules.send({"k": "speed", "v": 4}); press(KEY_CTRL); await until(func() -> bool: return c.data.alt < 9.0, 40); press(KEY_CTRL, false); g.rules.send({"k": "speed", "v": 1}); await wait(1.0); var w: Array = g.units.vehicles.wash
		check("low down it blows on the ground (%.0f m)" % c.data.alt, g.effects.seen.get("downwash", 0) > 0 and not w.is_empty() and w[0].w > 0.8 and Vector2(w[0].x, w[0].y).distance_to(Vector2(b.unit_pos(id).x, b.unit_pos(id).z)) < 5.0)
		press(KEY_SPACE); await wait(7.0); press(KEY_SPACE, false); check("high up it does not", c.data.alt < 45 or g.units.vehicles.wash.all(func(q: Vector4) -> bool: return Vector2(q.x, q.y).distance_to(Vector2(b.unit_pos(id).x, b.unit_pos(id).z)) > 60.0))
		check("three weapons: guided missiles, a cannon, rockets", c.data.weapons.size() == 3 and c.data.weapons[0][2] and not c.data.weapons[2][2])
		var land_at := func(far: float) -> Vector3: var x := b.unit_pos(id).x + sin(c.yaw) * far; var z := b.unit_pos(id).z + cos(c.yaw) * far; return Vector3(x, g.land.height(x, z), z)
		tap(KEY_1); look(land_at.call(400.0)); await wait(4.0); had = c.data.weapons[0][1]; press(KEY_W); await wait(1.5); button(MOUSE_BUTTON_LEFT, true); await wait(0.3); button(MOUSE_BUTTON_LEFT, false); press(KEY_W, false)
		check("a guided missile leaves in flight, also with no enemy there", c.data.weapons[0][1] == had - 1)
		tap(KEY_3); look(land_at.call(500.0)); await wait(2.0); had = c.data.weapons[2][1]; button(MOUSE_BUTTON_LEFT, true); await wait(1.5); button(MOUSE_BUTTON_LEFT, false); check("rockets leave in a salvo", c.data.weapons[2][1] <= had - 4)
		tap(KEY_T); await process_frame; await process_frame; check("T: the sight, warm is white", c.view > 0 and c.warmth() == 1 and g.weather.thermal and g.camera.environment != null)
		tap(KEY_T); check("again: warm is black", c.warmth() == 2); tap(KEY_T); await process_frame; await process_frame; check("and off", c.warmth() == 0 and not g.weather.thermal and g.camera.environment == null); tap(KEY_V)
		tap(KEY_2); look(b.unit_pos(id) + Vector3(sin(c.yaw) * 500, -b.unit_pos(id).y + g.land.height(b.unit_pos(id).x, b.unit_pos(id).z), cos(c.yaw) * 500)); await wait(1.0); had = c.data.weapons[1][1]; button(MOUSE_BUTTON_LEFT, true); await wait(1.0); button(MOUSE_BUTTON_LEFT, false)
		check("its cannon fires where one looks", c.data.weapons[1][1] < had); tap(KEY_ENTER); check("back to command again", await until(func() -> bool: return not c.on, 3))
