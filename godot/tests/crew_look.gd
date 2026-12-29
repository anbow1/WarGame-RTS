extends SceneTree
## Pictures from the controls: lets the armies meet, then sits down in a machine near an enemy.
##   godot --path godot --script res://tests/crew_look.gd -- start=pl,ru,42 nobases what=tank|heli|recon|fpv out=folder [after=70]
var g: Node3D

func _initialize() -> void:
	g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()

func until(f: Callable, seconds := 60.0) -> bool:
	var end := Time.get_ticks_msec() + int(seconds * 1000)
	while Time.get_ticks_msec() < end:
		if f.call(): return true
		await process_frame
	return false
func wait(seconds: float) -> void: print("      ", Time.get_ticks_msec(), " clock ", g.battle.clock, " speed ", g.battle.speed); var end: float = g.battle.clock + seconds; await until(func() -> bool: return g.battle.clock >= end, 60)
func press(k: Key, down := true) -> void: var e := InputEventKey.new(); e.physical_keycode = k; e.keycode = k; e.pressed = down; Input.parse_input_event(e); Input.flush_buffered_events()

func photo(name_: String) -> void:
	# drawing takes seconds without a graphics card: the battle waits for it
	g.rules.send({"k": "pause", "on": true})
	for i in 6: await process_frame
	RenderingServer.render_loop_enabled = true
	for i in 2: await process_frame
	print("      ", Time.get_ticks_msec(), " draw"); await RenderingServer.frame_post_draw; print("      ", Time.get_ticks_msec(), " drawn")
	root.get_viewport().get_texture().get_image().save_png("%s/%s.png" % [g._args.out, name_]); print("picture ", name_, " ", g.crew.data); RenderingServer.render_loop_enabled = false; g.rules.send({"k": "pause", "on": false})

func seen() -> Array: return g.battle.unit_ids().filter(func(q: int) -> bool: return not g.battle.is_mine(q, g.side) and g.battle.unit_flag(q, Battle.Flag.ALIVE))
## The own unit of a class nearest to an enemy, and that enemy.
func pair(cls: String) -> Array:
	var best := [-1, -1]; var d := 1e9
	for a: int in g.battle.unit_ids():
		if not g.battle.is_mine(a, g.side) or g.battle.cards[a].cls != cls or not g.battle.unit_flag(a, Battle.Flag.ALIVE): continue
		for q: int in seen(): var k: float = g.battle.unit_pos(a).distance_to(g.battle.unit_pos(q)); if k < d: d = k; best = [a, q]
		if best[0] < 0: best[0] = a
	return best
func aim(id: int) -> void:
	if not g.battle.has_unit(id): return
	var d: Vector3 = g.battle.unit_pos(id) + Vector3(0, 1.2, 0) - g.camera.global_position; g.crew.yaw = atan2(d.x, d.z); g.crew.pitch = atan2(d.y, Vector2(d.x, d.z).length())

func _run() -> void:
	await until(func() -> bool: return g.battle.ready_to_draw() and g.camera != null, 60)
	for i in 5: await process_frame
	RenderingServer.render_loop_enabled = false; var what: String = g._args.what
	if what == "heli": g.rules.send({"k": "buy", "pkg": "p-heli"})
	g.rules.send({"k": "unload", "ids": g.battle.unit_ids().filter(g.hand.mine)}); g.rules.send({"k": "speed", "v": 4.0}); await wait(6)
	g.rules.send({"k": "point", "mode": "attackMove", "ids": g.battle.unit_ids().filter(g.hand.mine), "unit": -1, "o": [0, 900, 0], "d": [0, -1, 0], "fast": true})
	var cls: String = what if what in ["tank", "heli"] else "infantry"; await until(func() -> bool: return g.battle.clock > float(g._args.get("after", "70")) and pair(cls)[0] >= 0 and (what in ["recon", "fpv"] or pair(cls)[1] >= 0), 70)
	var two := pair(cls); g.rules.send({"k": "speed", "v": 1.0}); print(two, " ", g.battle.clock)
	g.hand.choose([two[0]]); await wait(0.5); g.hand.order("take" if what in ["tank", "heli"] else "take-" + what); await until(func() -> bool: return g.crew.on, 5)
	var foe: int = two[1]; var c: Crew = g.crew
	if what in ["recon", "fpv"]: press(KEY_SPACE); press(KEY_W); press(KEY_SHIFT); aim(foe); await wait(7.0); press(KEY_SPACE, false); c.pitch = -0.35; await wait(3.0)
	else: aim(foe); await wait(3.0)
	if what in ["recon", "fpv"]: await photo(what + "1"); press(KEY_W, false)
	else: await photo(what + "1")
	c.zoom(1); for i in 20: await process_frame
	aim(foe); await wait(1.5); aim(foe); c._lasing = true; await wait(0.4); c._lasing = false; aim(foe)
	if what == "tank": c._firing = true; await wait(0.25); c._firing = false
	await photo(what + "2"); c.zoom(2); for i in 20: await process_frame
	aim(foe); await wait(0.3); await photo(what + "3"); g.rules.stop(); quit()
