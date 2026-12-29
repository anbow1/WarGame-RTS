extends SceneTree
## Plays a battle with bases only through the panels, the mouse and the keys: buys, builds, raises the base,
## lays mines, digs in, calls drones and jets, orders on the big map, opens the menu, and wins or loses.
##   godot --headless --path godot --script res://tests/panels.gd -- start=pl,ru,42 speed=3 [parts=base+map]
var g: Node3D
var h: Commander
var bad := 0

func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()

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
func move(at: Vector2, held := 0) -> void: var e := InputEventMouseMotion.new(); e.position = at; e.global_position = at; e.button_mask = held; root.push_input(e, true)
func click(at: Vector2, button := MOUSE_BUTTON_LEFT, shift := false) -> void: move(at); mouse(at, button, true, shift); mouse(at, button, false, shift)
func press(b: Control) -> void: click(b.get_global_rect().get_center())
func key(k: Key, shift := false, ctrl := false) -> void: var e := InputEventKey.new(); e.physical_keycode = k; e.keycode = k; e.pressed = true; e.shift_pressed = shift; e.ctrl_pressed = ctrl; root.push_input(e, true)
func screen(x: float, z: float) -> Vector2: return g.camera.unproject_position(Vector3(x, g.land.height(x, z), z))
func panel() -> Dictionary: return g.battle.panel
func depot(kind: String) -> Dictionary:
	for d: Dictionary in panel().depots: if d.kind == kind and int(d.side) == g.side: return d
	return {}
func frames(n: int) -> void: for i in n: await process_frame
func look(x: float, z: float, d: float) -> void: g.camera.look_at_place(Vector3(x, 0, z), d); g.camera.yaw = 0.0; await frames(3)
func news(part: String) -> bool: return g.hud._news.get_children().any(func(l: Node) -> bool: return String(l.text).contains(part))

func _run() -> void:
	check("battle starts", await until(func() -> bool: return g.battle.ready_to_draw() and g.camera != null and not panel().is_empty(), 30))
	if bad: quit(1); return
	h = g.hand; g.camera.edge_scroll = false; await frames(10)
	# parts=base+menu runs only those, so that several can go at once
	for p: String in String(g._args.get("parts", "base+choice+engineers+support+map+menu")).split("+"): print("-- ", p); await call("_" + p)
	print("ALL GOOD" if bad == 0 else "FAILED %d" % bad); g.rules.stop(); quit(1 if bad else 0)

func _base() -> void:
	var hq := depot("hq"); await look(hq.x, hq.z, 420); press(g.hud.shop.tabs.base); await frames(2); check("the tab of the base opens", g.hud.shop.stage_button.is_visible_in_tree())
	press(g.hud.shop.build_buttons.supply); check("a building waits for a place", h.mode == "build" and h.build == "supply")
	var spots := await _free_land(); await frames(2); check("the land for it is shown", not spots.is_empty() and g.bases._land.visible)
	var at: Vector2 = spots[0]; move(screen(at.x, at.y)); check("it is shown under the cursor", await until(func() -> bool: return h.aim != null and h.aim.ok and Vector2(h.aim.x, h.aim.z).distance_to(at) < 6, 4) and g.bases._cursor != null)
	click(screen(hq.x, hq.z)); await frames(20); check("not on top of another, and it still waits", h.mode == "build" and news("Tu nie można budować"))
	move(screen(at.x, at.y)); await until(func() -> bool: return h.aim != null and h.aim.ok, 4); click(screen(at.x, at.y)); check("it is being built", await until(func() -> bool: return not depot("supply").is_empty(), 4) and h.mode == "" and "g" in depot("supply").parts)
	check("the ghost of it stands", g.bases._views.has(depot("supply").id)); h.speed(3.0)
	check("it is ready", await until(func() -> bool: return depot("supply").progress >= 1.0, 45)); check("whole now", not "g" in depot("supply").parts)
	check("points for the next stage", await until(func() -> bool: return not panel().base.up.off, 25)); press(g.hud.shop.stage_button)
	check("the base grows", await until(func() -> bool: return "g" in depot("hq").parts, 4)); press(g.hud.shop.tabs.army)

func _free_land() -> Array:
	move(screen(depot("hq").x + 40, depot("hq").z)); await until(func() -> bool: return h.land.get("kind") == h.build, 5); var out := []; var s: Vector2 = g.get_viewport().get_visible_rect().size
	if h.land.is_empty(): return out
	for i in range(0, h.land.cells.size(), 2):
		var p: Vector2 = (Vector2(h.land.cells[i], h.land.cells[i + 1]) + Vector2(0.5, 0.5)) * h.land.cell; var q := screen(p.x, p.y)
		if Rect2(260, 100, s.x - 580, s.y - 330).has_point(q): out.append(p)
	return out

func _choice() -> void:
	var own: Array = panel().own.filter(func(u: Dictionary) -> bool: return u.on and g.battle.cards[int(u.id)].cls == "tank"); var id := int(own[0].id)
	g.hud.bar.queue_redraw(); await frames(3)
	for i: Array in g.hud.bar._items: if int(i[0].id) == id: click(g.hud.bar.global_position + (i[1] as Rect2).get_center())
	check("the unit bar chooses", h.selected.keys() == [id]); check("the panel tells of it", await until(func() -> bool: return not h.chosen().is_empty() and g.hud.orders.buttons.attack.visible, 3))
	check("its orders are there, others not", g.hud.orders.buttons.stop.visible and g.hud.orders.buttons.attack.visible and not g.hud.orders.buttons.fire.visible and g.hud.orders._title.text != "")
	key(KEY_J); check("artillery fire is refused in words", h.mode == "" and news("Zaznacz moździerze"))
	var p: Vector3 = g.battle.unit_pos(id); await look(p.x, p.z, 300); var a := screen(p.x - 60, p.z - 60); var b := screen(p.x + 60, p.z - 60)
	move(a); mouse(a, MOUSE_BUTTON_RIGHT, true); move((a + b) / 2, MOUSE_BUTTON_MASK_RIGHT); move(b, MOUSE_BUTTON_MASK_RIGHT); check("a front is drawn", h.front.size() == 2); mouse(b, MOUSE_BUTTON_RIGHT, false)
	check("the front is ordered", h.front.is_empty() and await until(func() -> bool: return not h.chosen().get("paths", []).is_empty(), 4)); key(KEY_H)
	key(KEY_1, false, true); check("a squad has its button", await until(func() -> bool: return g.hud._squads.get_child_count() > 1, 3)); key(KEY_ESCAPE); await frames(2); check("Escape lets go", h.selected.is_empty()); press(g.hud._squads.get_child(0)); check("the button chooses the squad", h.selected.has(id)); h.clear()

func _engineers() -> void:
	var id := -1; var pkg: String = g.start.shop.filter(func(p: Dictionary) -> bool: return String(p.label).contains("Saperzy"))[0].id
	check("points for engineers", await until(func() -> bool: return panel().points >= 95, 25))
	for b in g.hud.shop._army.get_children(): if b is Button and b.text.contains("Saperzy"): press(b)
	check("bought (%s)" % pkg, await until(func() -> bool: return not panel().queue.is_empty(), 3))
	check("they arrive", await until(func() -> bool: return panel().own.any(_sappers), 45))
	# the list may know of the truck a moment before the field shows it; until then it cannot be selected
	await until(func() -> bool: return panel().own.all(func(u: Dictionary) -> bool: return not u.on or g.battle.has_unit(int(u.id))), 5)
	for u: Dictionary in panel().own: if g.battle.cards[int(u.id)].cls == "truck": h.selected[int(u.id)] = true
	await until(func() -> bool: return h.can("unload"), 3); key(KEY_U); check("they get out", await until(func() -> bool: return panel().own.any(func(u: Dictionary) -> bool: return _sappers(u) and u.on), 15))
	for u: Dictionary in panel().own: if _sappers(u) and u.on: id = int(u.id)
	if id < 0: return
	h.choose([id]); await until(func() -> bool: return not h.chosen().is_empty(), 3); var p: Vector3 = g.battle.unit_pos(id); await look(p.x, p.z, 200); key(KEY_Y); check("mines wait for a place", h.mode == "layMines"); var laid := await _ok_place(p)
	check("and are ordered", laid and await until(func() -> bool: return not h.chosen().get("jobs", []).is_empty(), 4)); check("the field appears", await until(func() -> bool: return not g.works.get("fields", []).is_empty(), 45) and g.bases._mines.multimesh.instance_count > 0)
	key(KEY_Y, true); check("a position waits for a place", h.mode == "digIn"); laid = await _ok_place(p); check("and appears", laid and await until(func() -> bool: return g.bases._posts.multimesh.instance_count > 0, 50)); h.clear()

func _sappers(u: Dictionary) -> bool: return g.battle.cards.has(int(u.id)) and String(g.battle.cards[int(u.id)].name).contains("saperów")

func _ok_place(p: Vector3) -> bool:
	for d: Vector2 in [Vector2(35, 0), Vector2(-35, 0), Vector2(0, 35), Vector2(0, -35), Vector2(30, 30), Vector2(-30, -30), Vector2(30, -30), Vector2(-30, 30), Vector2(55, 10), Vector2(-55, -10)]:
		var at := screen(p.x + d.x, p.z + d.y); h.aim = null; move(at); await frames(12)
		if await until(func() -> bool: return h.aim != null and Vector2(h.aim.x - p.x, h.aim.z - p.z).distance_to(d) < 8, 2) and h.aim.ok: click(at); return true
	return false

func _support() -> void:
	key(KEY_K); check("a flight waits for a place", h.mode == "reconMission"); var n := int(panel().recon); click(Vector2(700, 400)); check("it flies", await until(func() -> bool: return int(panel().recon) == n - 1 and not panel().drones.is_empty(), 4))
	check("the jets are ready", await until(func() -> bool: return not panel().air[0].off, 60)); key(KEY_N); check("the strike waits for a place", h.mode == "airstrike"); click(Vector2(700, 400), MOUSE_BUTTON_RIGHT); check("right click thinks better of it", h.mode == "")
	press(g.hud.shop.rally_button); click(Vector2(700, 400)); check("the meeting point stands", await until(func() -> bool: return panel().rally != null, 3))

func _map() -> void:
	key(KEY_TAB); await frames(3); check("the big map opens", g.hud.map_open()); var m: Minimap = g.hud.big_map; var id := int(panel().own.filter(func(u: Dictionary) -> bool: return u.on and g.battle.cards[int(u.id)].cls in ["tank", "ifv"])[0].id); var p: Vector3 = g.battle.unit_pos(id)
	click(m.global_position + m.spot(p.x, p.z)); check("a unit is chosen on it", h.selected.size() == 1); await frames(3); h.marks.clear()
	click(m.global_position + m.size / 2, MOUSE_BUTTON_RIGHT); check("and ordered", await until(func() -> bool: return not h.marks.is_empty() and Vector2(h.marks[0].x, h.marks[0].z).length() < 60, 3)); key(KEY_TAB); check("it closes", not g.hud.map_open()); h.clear()

func _menu() -> void:
	key(KEY_ESCAPE); check("the menu opens and the battle waits", g.hud.asking() and await until(func() -> bool: return g.battle.speed == 0.0, 3)); g.hud.ask_keys(); await frames(2); key(KEY_ESCAPE); check("the battle goes on", not g.hud.asking() and await until(func() -> bool: return g.battle.speed > 0.0, 3))
	Settings.level(1); g.apply(); check("settings take hold", g.get_viewport().scaling_3d_scale < 0.9)
	g.hud.show_screen({"s": "end", "campaign": null, "mission": null, "end": {"title": "Zwycięstwo", "won": true, "text": "Tekst", "objectives": [], "stats": [["Czas", "1:00"]], "more": "", "points": [], "carry": null, "done": "", "next": "none"}}); check("the end is told", await until(func() -> bool: return g.over and g.hud.asking(), 3))
