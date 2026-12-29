extends SceneTree
## A whole battle with bases from the first purchase to the real end, played only through the panels: buys, builds,
## raises the base, sends everyone to the nearest place not yet held. Takes about ten minutes; says how it went every half a minute.
##   godot --headless --path godot --script res://tests/whole.gd -- start=pl,ru,42
var g: Node3D
var h: Commander
var bad := 0

func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()
func check(what: String, ok: bool) -> void:
	print(("ok    " if ok else "FAIL  ") + what)
	if not ok: bad += 1
func rest(s: float) -> void: await create_timer(s).timeout

func _run() -> void:
	while not (g.battle.ready_to_draw() and g.camera != null and not g.battle.panel.is_empty()): await process_frame
	h = g.hand; g.camera.edge_scroll = false; h.speed(3.0); var began := Time.get_ticks_msec(); var told := 0; var bought := 0; var built := {}; var most := 0.0; var stages := 0
	while g.battle.panel.winner < 0 and Time.get_ticks_msec() - began < 1500000:
		await rest(2.0); most = maxf(most, Performance.get_monitor(Performance.TIME_PROCESS) * 1000)
		var p: Dictionary = g.battle.panel; var base: Dictionary = p.base if p.base != null else {}
		if base.get("up") != null and not base.up.off: press(g.hud.shop.stage_button, "base"); stages += 1; await rest(0.5)
		elif base.has("list") and built.size() < 2:
			for b: Dictionary in base.list:
				if b.kind in ["supply", "barracks"] and not built.has(b.kind) and not b.off: if await build(b.kind): built[b.kind] = true
		# with both buildings standing it saves up for the first stage, and buys again after that
		elif stages > 0 or built.size() < 2 or bought < 1:
			for b in g.hud.shop._army.get_children():
				if b is Button and not b.disabled and not ("Jelcz z" in b.text or "Saperzy" in b.text): press(b, "army"); bought += 1; break
		send_out()
		if Time.get_ticks_msec() - told > 30000: told = Time.get_ticks_msec(); print("%s  points %s  own %d  worst frame %.0f ms  nodes %d  memory %d MB" % [g.hud._time.text if "_time" in g.hud else str(int(g.battle.clock)), str(p.points), p.own.size(), most, Performance.get_monitor(Performance.OBJECT_NODE_COUNT), OS.get_static_memory_usage() >> 20]); most = 0.0
	await rest(1.0)
	for i in 60: await process_frame
	check("the battle ended, winner %d after %d s" % [g.battle.panel.winner, int(g.battle.clock)], g.battle.panel.winner >= 0); check("the end is shown", g.over and g.hud.asking())
	check("bought %d, built %s, stages %d" % [bought, built.keys(), stages], bought > 3 and built.size() == 2 and stages > 0)
	print("ALL GOOD" if bad == 0 else "FAILED %d" % bad); g.rules.stop(); quit(1 if bad else 0)

## Presses it as the mouse does: a button that is off does nothing.
func press(b: Button, tab: String) -> void: g.hud.shop.show_tab(tab); assert(not b.disabled); b.pressed.emit()

func send_out() -> void:
	for u: Dictionary in g.battle.panel.own:
		var id := int(u.id)
		if not u.on or not g.battle.cards.has(id) or not g.battle.has_unit(id) or g.battle.cards[id].cls in ["heli", "truck", "arty", "mortar", "aa"]: continue
		if id % 5 != int(g.battle.clock) % 5: continue
		var at: Vector3 = g.battle.unit_pos(id); var best := INF; var to := Vector2.ZERO
		for o: Dictionary in g.battle.panel.objectives:
			var d := Vector2(o.x - at.x, o.z - at.z).length()
			if int(o.owner) != g.side and d < best: best = d; to = Vector2(o.x, o.z)
		if best < INF: h.choose([id]); h.order("attack"); h.order_on_map(to, false, false)
	h.clear()

func build(kind: String) -> bool:
	var hq: Dictionary = g.battle.panel.depots.filter(func(d: Dictionary) -> bool: return d.kind == "hq" and int(d.side) == g.side)[0]
	g.camera.look_at_place(Vector3(hq.x, 0, hq.z), 400); g.hud.shop.show_tab("base"); h.build_mode(kind); var s: Vector2 = g.get_viewport().get_visible_rect().size
	for i in 12:
		var a := i * TAU / 12; var at: Vector2 = g.camera.unproject_position(Vector3(hq.x + cos(a) * 75, g.land.height(hq.x, hq.z), hq.z + sin(a) * 75))
		if not Rect2(Vector2.ZERO, s).has_point(at): continue
		h.aim = null; h.mouse = at; var m := InputEventMouseMotion.new(); m.position = at; m.global_position = at; root.push_input(m, true); await rest(0.4)
		if h.mode == "build" and h.aim != null and h.aim.ok:
			for down in [true, false]: var e := InputEventMouseButton.new(); e.position = at; e.global_position = at; e.button_index = MOUSE_BUTTON_LEFT; e.pressed = down; root.push_input(e, true)
			await rest(0.6); return h.mode == ""
	h.leave(); return false
