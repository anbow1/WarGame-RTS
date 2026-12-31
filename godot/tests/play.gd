extends SceneTree
## Plays the first minute with the mouse and keys and checks that the rules obey.
##   godot --headless --path godot --script res://tests/play.gd -- start=pl,ru,42
var g: Node3D
var bad := 0
var _delays: Array[int] = []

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

func mouse(at: Vector2, button: MouseButton, down: bool, shift := false) -> void:
	var e := InputEventMouseButton.new(); e.position = at; e.global_position = at; e.button_index = button; e.pressed = down; e.shift_pressed = shift; root.push_input(e, true)
func click(at: Vector2, button := MOUSE_BUTTON_LEFT, shift := false) -> void: mouse(at, button, true, shift); mouse(at, button, false, shift)
func key(k: Key, ctrl := false) -> void:
	var e := InputEventKey.new(); e.physical_keycode = k; e.keycode = k; e.pressed = true; e.ctrl_pressed = ctrl; root.push_input(e, true)
func spot(id: int) -> Vector2: return g.camera.unproject_position(g.battle.unit_pos(id) + Vector3(0, 1.2, 0))

## Waits until the rules say they have obeyed everything sent, and notes how long it took.
func obeyed() -> bool:
	var t := Time.get_ticks_msec(); var n: int = g.rules._count; var yes: bool = await until(func() -> bool: return g.battle.last_command >= n)
	_delays.append(Time.get_ticks_msec() - t); if not yes: print("      not obeyed: ", n, " last ", g.battle.last_command)
	return yes

func _run() -> void:
	check("battle starts", await until(func() -> bool: return g.battle.ready_to_draw() and g.camera != null, 30))
	if bad: quit(1); return
	for i in 20: await process_frame
	if g.start.has("ally"):
		check("three soldier armies for coalition", g.units.men.armies.size() == 3)
		var heads: Array[String] = []
		for c: Node in g.hud.shop._army.get_children():
			if c is Label:
				var l: Label = c as Label
				if l.visible: heads.append(l.text)
		check("shop shows both army headings", heads.has("Polska") and heads.has("NATO"))
	check("no enemy is seen across the map", g.battle.unit_ids().all(func(q: int) -> bool: return g.battle.is_mine(q, g.side)))
	for q: int in g.battle.unit_ids(): if not g.battle.is_mine(q, g.side): print("      ", g.battle.cards[q].name, " ", g.battle.unit_pos(q), " t=", g.battle.clock)
	var mine: Array = g.battle.unit_ids().filter(func(id: int) -> bool: return g.battle.is_mine(id, g.side) and g.battle.cards[id].cls != "infantry")
	var id: int = mine[0]
	g.camera.look_at_place(g.battle.unit_pos(id), 260.0)
	for i in 5: await process_frame
	key(KEY_H); click(spot(id)); check("a click chooses a unit", g.hand.selected.has(id) and g.hand.selected.size() == 1)
	key(KEY_H); check("stop is obeyed", await obeyed())
	var from: Vector3 = g.battle.unit_pos(id)
	click(spot(id) + Vector2(230, 120), MOUSE_BUTTON_RIGHT); await obeyed()
	check("an order leaves a mark", await until(func() -> bool: return not g.hand.marks.is_empty(), 2))
	var goal := Vector3(g.hand.marks[0].x, from.y, g.hand.marks[0].z) if not g.hand.marks.is_empty() else from; var far := goal.distance_to(from)
	check("the unit drives there", far > 20 and await until(func() -> bool: return g.battle.unit_pos(id).distance_to(goal) < far - 15, 14))
	key(KEY_ESCAPE); check("Escape lets go", g.hand.selected.is_empty())
	var s: Vector2 = g.get_viewport().get_visible_rect().size
	g.camera.look_at_place(g.battle.unit_pos(id), 400.0)
	for i in 5: await process_frame
	mouse(Vector2(300, 60), MOUSE_BUTTON_LEFT, true)
	var e := InputEventMouseMotion.new(); e.position = s - Vector2(420, 40); e.button_mask = MOUSE_BUTTON_MASK_LEFT; root.push_input(e, true)
	mouse(e.position, MOUSE_BUTTON_LEFT, false); check("a box chooses many", g.hand.selected.size() > 1)
	key(KEY_1, true); key(KEY_ESCAPE); key(KEY_1); check("groups under digits", g.hand.selected.size() > 1)
	key(KEY_O); await obeyed(); await until(func() -> bool: return g.battle.unit_flag(g.hand.selected.keys()[0], Battle.Flag.HOLD_FIRE), 2)
	check("hold fire", g.hand.selected.keys().all(func(q: int) -> bool: return g.battle.unit_flag(q, Battle.Flag.HOLD_FIRE)))
	key(KEY_O); await obeyed()
	key(KEY_F); check("attack on the move waits for a place", g.hand.mode == "attackMove"); g.hand.marks.clear(); click(s / 2); await obeyed(); check("attack on the move given", g.hand.mode == "" and await until(func() -> bool: return not g.hand.marks.is_empty(), 2))
	key(KEY_SPACE); await obeyed(); check("pause", await until(func() -> bool: return g.battle.speed == 0.0, 2))
	var t: float = g.battle.newest().time
	for i in 20: await process_frame
	check("time stands still", g.battle.newest().time == t)
	key(KEY_SPACE); g.hand.speed(3.0); check("speed 3", await until(func() -> bool: return g.battle.speed == 3.0, 2))
	var points: float = g.battle.panel.points; g.hud.shop.bought.emit(_cheap())
	check("reinforcements ordered", await until(func() -> bool: return not g.battle.panel.queue.is_empty(), 3) and g.battle.panel.points < points)
	_delays.sort(); print("order to state: median %d ms, longest %d ms" % [_delays[_delays.size() / 2], _delays[-1]])
	var pid: int = g.rules._pipe.pid
	OS.kill(pid); check("a dead rules program is noticed", await until(func() -> bool: return g.over, 3))
	g.rules.stop(); print("FAILED %d" % bad if bad else "ALL GOOD"); quit(1 if bad else 0)

func _cheap() -> String:
	for p: Dictionary in g.start.shop: if p.cost <= g.battle.panel.points: return p.id
	return ""
