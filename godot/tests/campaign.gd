extends SceneTree
## Goes through the screens of the campaigns, the saved game and the training only with the mouse and the keys.
##   godot --headless --path godot --script res://tests/campaign.gd -- saves=/tmp/empty/folder part=west|east|training|single
var g: Node3D
var bad := 0
var args := {}

func _initialize() -> void:
	for a in OS.get_cmdline_user_args(): var kv := a.split("=", true, 1); args[kv[0]] = kv[1] if kv.size() > 1 else ""
	Settings.edge = false; change_scene_to_file("res://main.tscn"); _run()

func check(what: String, ok: bool) -> void:
	print(("ok    " if ok else "FAIL  ") + what)
	if not ok: bad += 1

func until(f: Callable, seconds := 8.0) -> bool:
	var end := Time.get_ticks_msec() + int(seconds * 1000)
	while Time.get_ticks_msec() < end:
		if f.call(): return true
		await process_frame
	return false
func frames(n: int) -> void: for i in n: await process_frame

func mouse(at: Vector2, button: MouseButton, down: bool) -> void:
	var e := InputEventMouseButton.new(); e.position = at; e.global_position = at; e.button_index = button; e.pressed = down; root.push_input(e, true)
func move(at: Vector2, held := 0) -> void: var e := InputEventMouseMotion.new(); e.position = at; e.global_position = at; e.button_mask = held; root.push_input(e, true)
func click(at: Vector2, button := MOUSE_BUTTON_LEFT) -> void: move(at); mouse(at, button, true); mouse(at, button, false)
func key(k: Key, shift := false, ctrl := false) -> void: var e := InputEventKey.new(); e.physical_keycode = k; e.keycode = k; e.pressed = true; e.shift_pressed = shift; e.ctrl_pressed = ctrl; root.push_input(e, true)

func here() -> Node: return g.hud if g.hud else g.menu
func words() -> String:
	var out := PackedStringArray()
	for l in here().find_children("*", "Label", true, false) + here().find_children("*", "Button", true, false): if l.is_visible_in_tree(): out.append(l.text)
	return "\n".join(out)
func button(text: String) -> Button:
	for b: Button in here().find_children("*", "Button", true, false): if b.is_visible_in_tree() and b.text.begins_with(text) and not b.disabled: return b
	return null
## Waits for a button and presses it.
func press(text: String) -> bool:
	if not await until(func() -> bool: return button(text) != null, 10): print("      no button: ", text, "\n", words()); return false
	await frames(2); var b := button(text); if b.get_parent() and b.find_parent("*ScrollContainer*"): pass
	click(b.get_global_rect().get_center()); await frames(2); return true
func says(text: String, seconds := 10.0) -> bool: return await until(func() -> bool: return is_instance_valid(g) and here() != null and words().contains(text), seconds)
func scene() -> bool:
	return await until(func() -> bool: g = current_scene; return g != null and g.get("rules") != null and (g.menu != null or g.hud != null), 20)
func fighting() -> bool: return await until(func() -> bool: return g.hud != null and g.battle.ready_to_draw() and not g.battle.panel.is_empty(), 40)
## Goes back to the first screen: a new scene with new rules.
func anew(what: String) -> bool:
	var was := g.get_instance_id(); if not await press(what): return false
	return await until(func() -> bool: return current_scene != null and current_scene.get_instance_id() != was, 15) and await scene()
func screen(x: float, z: float) -> Vector2: return g.camera.unproject_position(Vector3(x, maxf(g.land.height(x, z), 0), z))

func _run() -> void:
	check("the first screen", await scene() and await says("Nowa kampania", 15))
	if bad: quit(1); return
	match args.get("part", "west"):
		"west", "east": await _campaign(args.get("part", "west"))
		"training": await _training()
		"single": await _single()
	print("ALL GOOD" if bad == 0 else "FAILED: %d" % bad); g.rules.stop(); quit(1 if bad else 0)

func _campaign(id: String) -> void:
	await press("Kampania zachodnia" if id == "west" else "Kampania rosyjska"); check("its missions are listed", words().contains("teraz") == false and words().contains("Zagraj osobno"))
	await press("Nowa kampania"); check("the briefing", await says("Cele główne")); check("with forces and tasks", words().contains("Twoje siły") and words().length() > 500)
	await press("Wróć"); check("back at the campaign, which has begun", await says("Kontynuuj kampanię"))
	await press("Nowa kampania"); check("a new one asks first", await says("Na pewno?")); await press("Kontynuuj"); check("the briefing again", await says("Do boju"))
	await press("Do boju"); check("the battle", await fighting()); if g.hud == null: return
	var side := 0 if id == "west" else 1; check("on the right side", g.side == side and g.battle.panel.mission != null)
	check("the tasks are shown, the points of victory are not", g.hud._task.visible and not g.hud._bars[0].visible)
	await frames(5); print("      view ", g.camera.target, " area ", g.camera.area); check("the camera keeps to the ground of the mission", g.camera.area.has_area() and g.camera.area.grow(151).has_point(Vector2(g.camera.target.x, g.camera.target.z)))
	g.camera.look_at_place(Vector3(3900, 0, 3900)); await frames(3); check("and cannot leave it", g.camera.area.grow(151).has_point(Vector2(g.camera.target.x, g.camera.target.z)))
	var a: Rect2 = g.camera.area.grow(-60); check("own units stand on it", g.battle.unit_ids().filter(func(u: int) -> bool: return g.battle.is_mine(u, g.side)).any(func(u: int) -> bool: var p: Vector3 = g.battle.unit_pos(u); return a.has_point(Vector2(p.x, p.z))))
	key(KEY_BRACKETRIGHT); key(KEY_BRACKETRIGHT); await until(func() -> bool: return g.battle.clock > 4.0, 15)
	key(KEY_ESCAPE); check("the menu", await says("Zapisz grę")); check("nothing saved yet", await says("Nie ma jeszcze"))
	var at: float = g.battle.newest().time; g.camera.yaw = 0.7; g.camera.look_at_place(Vector3(a.get_center().x, 0, a.get_center().y), 333.0); await frames(30); await press("Zapisz grę"); check("saved", await says("Zapisano: "))
	check("back to the start", await anew("Menu główne")); check("the save is offered", await says("0 min"))
	await press("Wczytaj grę"); check("loaded", await fighting()); if g.hud == null: return
	await frames(5); print("      view ", g.camera.target, " ", g.camera.distance, " ", g.camera.yaw, " wanted ", a.get_center(), " told ", g.start.view); check("at the same moment", absf(g.battle.newest().time - at) < 1.5); check("in the same place", absf(g.camera.distance - 333.0) < 2 and absf(g.camera.yaw - 0.7) < 0.02 and Vector2(g.camera.target.x, g.camera.target.z).distance_to(a.get_center()) < 5)
	check("as part of the campaign", g.start.mission.campaign and g.start.loaded)
	key(KEY_ESCAPE); await says("Zacznij misję od nowa"); check("begun anew", await anew("Zacznij misję od nowa") and await fighting()); check("from its first moment", g.battle.newest().time < 3.0)
	# the end is told by the rules; here it is made up, the rest of the way is real
	var end := {"s": "end", "campaign": id, "mission": g.start.mission, "end": {"title": "Misja wykonana", "won": true, "text": "Tekst", "objectives": [{"text": "Cel", "status": "done", "secondary": false}], "stats": [["Czas misji", "1:00"]], "more": "", "points": ["Razem"], "carry": {"title": "Ocalałe", "lines": ["Leopard"]}, "done": "", "next": "refit"}}
	g.hud.show_screen(end); check("the account of the battle", await says("Ocalałe")); check("on to the campaign", await anew("Uzupełnienia") and await says("Do boju"))

func _single() -> void:
	await press("Kampania zachodnia"); var rows: Array = g.menu.find_children("*", "Button", true, false).filter(func(b: Button) -> bool: return b.text == "Zagraj osobno"); check("seven missions", rows.size() == 7)
	click(rows[2].get_global_rect().get_center()); check("the convoy's briefing", await says("(konwój)") or await says("Konwój", 1)); await press("Do boju"); check("the battle", await fighting()); if g.hud == null: return
	check("not part of the campaign", not g.start.mission.campaign); check("the convoy has buttons", g.hud._convoy.visible)
	var c := func() -> Dictionary: return g.battle.panel.mission.convoy
	await press("Stój"); check("it stops", await until(func() -> bool: return c.call().stopped)); await press("Objazd"); check("the other way", await until(func() -> bool: return c.call().detour)); await press("Jedź"); check("it goes", await until(func() -> bool: return not c.call().stopped))
	key(KEY_TAB); await frames(5); check("the big map with the ways", g.hud.map_open()); key(KEY_TAB)
	key(KEY_ESCAPE); check("the end of it", await anew("Menu główne")); await press("Potyczka"); await says("Pogoda"); g.menu.choose("weather", "night"); check("the weather is explained", await says("term", 3) or words().length() > 300)
	await press("Zacznij bitwę"); check("a battle at night", await fighting() and g.weather.night())

func lesson(title: String, seconds := 40.0) -> bool: return await until(func() -> bool: return g.lesson != null and g.lesson.title == title and not g.lesson.praise, seconds)
func own(cls: String) -> Array: return g.battle.unit_ids().filter(func(u: int) -> bool: return g.hand.mine(u) and g.battle.unit_flag(u, Battle.Flag.ALIVE) and g.battle.cards[u].cls == cls and not g.battle.unit_flag(u, Battle.Flag.INSIDE))
## Clicks the units on the field: the first alone, the others added.
func choose(list: Array) -> void:
	var mid := Vector3.ZERO; for u: int in list: mid += g.battle.unit_pos(u) / list.size()
	g.camera.look_at_place(mid, 260); await frames(4); g.hand.choose(list); await frames(3)
func at_mark(button_ := MOUSE_BUTTON_LEFT) -> void:
	await until(func() -> bool: return g.lesson != null and g.lesson.mark != null, 3); var m: Dictionary = g.lesson.mark; g.camera.look_at_place(Vector3(m.x, 0, m.z), 300); await frames(4); click(screen(m.x, m.z), button_); await frames(2)

func _training() -> void:
	await press("Szkolenie"); check("its briefing", await says("Zacznij")); await press("Zacznij"); check("the battle", await fighting()); if g.hud == null: return
	g.camera.edge_scroll = false; check("first lesson", await lesson("Przesuń mapę")); check("no list of tasks beside it", not g.hud._task.visible)
	# a later part alone: the lessons before it are passed over with their button
	if args.has("late"):
		while g.lesson.title != "Zamów posiłki": var was: String = g.lesson.title; await press("Pomiń krok"); await until(func() -> bool: return g.lesson.title != was)
		key(KEY_BRACKETRIGHT); key(KEY_BRACKETRIGHT); key(KEY_BRACKETRIGHT)
	else: await _first_lessons()
	check("order more", await lesson("Zamów posiłki", 150)); check("the shop is lit", g.hud._lit.has(g.hud.shop))
	var b: Button = g.hud.shop._army.get_children().filter(func(n: Node) -> bool: return n is Button and not n.disabled)[0]; await create_timer(0.5).timeout; click(b.get_global_rect().get_center()); await frames(20);
	check("load", await lesson("Załaduj drużynę")); await choose(own("infantry").slice(0, 1)); await at_mark(MOUSE_BUTTON_RIGHT); check("drive them", await lesson("Podwieź drużynę do wsi", 90)); await choose(own("ifv")); key(KEY_U, true); await at_mark()
	check("a house", await lesson("Obsadź dom", 150)); await choose(own("infantry")); await at_mark(MOUSE_BUTTON_RIGHT); check("hold the village", await lesson("Utrzymaj Wólkę", 120)); check("done", await says("Szkolenie ukończone", 200))
	check("home", await anew("Menu główne")); check("it is remembered", await says("Ukończone, można powtórzyć"))

func _first_lessons() -> void:
	g.camera.target += Vector3(200, 0, 0); check("zoom", await lesson("Przybliż i oddal")); g.camera._goal *= 0.4; check("turn", await lesson("Obróć widok")); g.camera.turn(0.8); check("choose the tank", await lesson("Zaznacz czołg"))
	await at_mark(); check("move", await lesson("Wyślij czołg")); await at_mark(MOUSE_BUTTON_RIGHT); key(KEY_BRACKETRIGHT); key(KEY_BRACKETRIGHT)
	check("pause", await lesson("Zatrzymaj czas", 90)); check("its button is lit", g.hud._lit.has(g.hud._pause)); key(KEY_SPACE); await until(func() -> bool: return g.battle.speed == 0.0); await frames(20); key(KEY_SPACE)
	check("speed", await lesson("Zmień prędkość gry")); await create_timer(0.6).timeout; key(KEY_BRACKETLEFT); check("several", await lesson("Zaznacz kilka jednostek")); await choose(own("tank")); check("a set", await lesson("Zapamiętaj oddział")); key(KEY_1, false, true)
	check("front", await lesson("Ustaw linię frontu")); await choose(own("tank")); var p: Vector3 = g.battle.unit_pos(own("tank")[0]); g.camera.look_at_place(p, 200); await frames(4)
	var m0 := screen(p.x + 20, p.z - 20); var m1 := screen(p.x + 20, p.z + 25); move(m0); mouse(m0, MOUSE_BUTTON_RIGHT, true)
	for k in 8: move(m0.lerp(m1, (k + 1) / 8.0), MOUSE_BUTTON_MASK_RIGHT); await frames(2)
	mouse(m1, MOUSE_BUTTON_RIGHT, false); check("dismount", await lesson("Wysadź piechotę")); key(KEY_BRACKETRIGHT); await choose(own("ifv")); check("its button is lit", g.hud._lit.has(g.hud.orders.buttons.unload)); key(KEY_U)
	check("drone", await lesson("Wyślij dron za Wólkę")); await choose(own("infantry")); key(KEY_I); await at_mark(); check("mortar", await lesson("Ostrzelaj wroga z moździerza", 90))
	await choose(own("mortar")); var foe: Array = g.battle.unit_ids().filter(func(u: int) -> bool: return not g.hand.mine(u) and g.battle.unit_flag(u, Battle.Flag.ALIVE)); var f: Vector3 = g.battle.unit_pos(foe[0]); key(KEY_J); g.camera.look_at_place(f, 300); await frames(4); click(screen(f.x, f.z))
	check("attack", await lesson("Uderz czołgami", 90)); await choose(own("tank")); key(KEY_F); await at_mark()
