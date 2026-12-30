extends SceneTree
## Turns the view at an even pace at the controls and looks how evenly the machine itself is drawn turning with it:
## the hull of a helicopter, the turret and the gun of a tank.
##   godot --headless --path godot --script res://tests/steady.gd -- start=pl,ru,42 nobases [fps=45]
var g: Node3D
var bad := 0

func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()
func check(what: String, good: bool) -> void: print(("ok    " if good else "FAIL  ") + what); if not good: bad += 1
func until(f: Callable, seconds := 8.0) -> bool:
	var end := Time.get_ticks_msec() + int(seconds * 1000)
	while Time.get_ticks_msec() < end:
		if f.call(): return true
		await process_frame
	return false

func _run() -> void:
	await until(func() -> bool: return g.battle.ready_to_draw() and g.camera != null, 60)
	for i in 20: await process_frame
	for cls: String in ["tank", "heli"]:
		var id := -1
		for u: int in g.battle.unit_ids(): if id < 0 and g.battle.cards[u].cls == cls and g.battle.is_mine(u, g.side): id = u
		if id < 0 and cls == "heli": g.rules.send({"k": "cheat"})
		if id < 0: check("there is a " + cls, false); continue
		g.hand.choose([id]); await until(func() -> bool: return not g.hand.chosen().is_empty(), 5); g.hand.order("take")
		if not await until(func() -> bool: return g.crew.on, 5): check("the controls of a " + cls, false); continue
		if cls == "heli": g.rules.send({"k": "steer", "id": id, "drive": 0, "turn": 0, "climb": 1, "o": [0, 0, 0], "d": [0, 0, 1], "fire": false, "lase": false, "weapon": 0})
		for pace: float in [0.35, 0.6]: await _turn(id, cls, pace)
		g.crew.leave(); await until(func() -> bool: return not g.crew.on, 5)
	print("ALL GOOD" if bad == 0 else "FAILED: %d" % bad); g.rules.stop(); quit(1 if bad else 0)

func _drawn(id: int, cls: String) -> Vector2:
	var c: Models.Craft = g.units.vehicles.rides[id].craft; var n: Node3D = c.turret if cls == "tank" else c.node; var f := n.global_basis.z
	return Vector2(atan2(f.x, f.z), c.gun.rotation.x if c.gun else 0.0)

func _turn(id: int, cls: String, pace: float) -> void:
	Engine.max_fps = int(g._args.get("fps", "45")); Settings.shake = 0.0; var behind := PackedFloat64Array(); var gun := 0.0; var was := 0.0; var frames := 0; var last := Time.get_ticks_usec(); var t := 0.0
	while t < 7.0:
		await process_frame
		var now := Time.get_ticks_usec(); var dt := (now - last) / 1e6; last = now; t += dt; frames += 1
		var d := _drawn(id, cls)
		if t > 2.0: behind.append(rad_to_deg(angle_difference(g.crew.yaw, d.x))); gun = maxf(gun, rad_to_deg(absf(d.y - was)))
		was = d.y; g.crew.yaw = wrapf(g.crew.yaw + pace * dt, -PI, PI)
	# seen from the camera, which turns evenly, the machine should not move to and fro
	var jump := 0.0; var sum := 0.0
	for i in range(1, behind.size()): var s := absf(behind[i] - behind[i - 1]); jump = maxf(jump, s); sum += s
	var mean := 0.0
	for b in behind: mean += b / behind.size()
	print("%s at %.2f rad/s, %.0f pictures a second: behind the look %.1f deg, from picture to picture %.2f deg, at the most %.2f; the gun at the most %.2f" % [cls, pace, frames / t, mean, sum / (behind.size() - 1), jump, gun])
	check("the %s turns evenly" % cls, sum / (behind.size() - 1) < 0.12 and jump < 0.45); check("its gun does not jump", gun < 0.6)
