extends SceneTree
## Pictures of the panels in use: godot --path godot --script res://tests/panels_look.gd -- start=pl,ru,42 out=/tmp/p- what=build|stages|orders|map|menu|keys|start
var g: Node3D

func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()

func shoot(name_: String) -> void:
	for i in 3: await process_frame
	await RenderingServer.frame_post_draw
	var file: String = "%s%s.png" % [g._args.get("out", "/tmp/panel-"), name_]; print("picture ", file, " ", error_string(root.get_texture().get_image().save_png(file)))

func point(p: Vector2) -> void: var e := InputEventMouseMotion.new(); e.position = p; e.global_position = p; root.push_input(e, true); g.hand.mouse = p
func on(cls: String) -> Array: return g.battle.panel.own.filter(func(u: Dictionary) -> bool: return u.on and g.battle.cards[int(u.id)].cls == cls).map(func(u: Dictionary) -> int: return int(u.id))
func wait(f: Callable, s := 15.0) -> void: var end := Time.get_ticks_msec() + int(s * 1000); while not f.call() and Time.get_ticks_msec() < end: await process_frame

func _run() -> void:
	await process_frame
	var what: String = g._args.get("what", "orders")
	if what == "start": for i in 5: await process_frame
	if what == "start": await shoot(what); g._quit(); return
	while not (g.battle.ready_to_draw() and g.camera != null and not g.battle.panel.is_empty()): await process_frame
	g.camera.edge_scroll = false; var h: Commander = g.hand; var s: Vector2 = g.get_viewport().get_visible_rect().size
	while g.battle.clock < float(g._args.get("at", "4")): await process_frame
	match what:
		"build":
			var hq: Dictionary = g.battle.panel.depots.filter(func(d: Dictionary) -> bool: return d.kind == "hq" and int(d.side) == g.side)[0]; g.camera.look_at_place(Vector3(hq.x + 14, 0, hq.z + 10), 130); g.hud.shop.show_tab("base"); h.build_mode("supply")
			for i in 2: await process_frame
			point(g.camera.unproject_position(Vector3(hq.x + 38, g.land.height(hq.x + 38, hq.z + 22), hq.z + 22))); await wait(func() -> bool: return h.aim != null and not h.land.is_empty())
		"stages": # a camp, one being raised, a finished one, one brought down
			var hq: Dictionary = g.battle.panel.depots.filter(func(d: Dictionary) -> bool: return d.kind == "hq" and int(d.side) == g.side)[0]; var list := []; h.rules.send({"k": "pause", "on": true}); await wait(func() -> bool: return g.battle.speed == 0.0)
			for i in 4:
				var text := ""
				for p: Dictionary in g.hello.bases.hq: var top: int = [1, 2, 3, 3][i]; text += "h" if p.from > top or p.to < top else ("g" if i == 1 and p.from == 2 and text.length() % 2 == 0 else ("b" if i == 3 else "r"))
				list.append(hq.merged({"id": "try%d" % i, "x": hq.x + 40 * i, "parts": text, "destroyed": i == 3}, true))
			g.bases.show_bases(list); g.camera.look_at_place(Vector3(hq.x + 60, 0, hq.z), 95); g.camera.yaw = 0.3
		"orders": h.choose(on("tank") + on("ifv")); g._test_look(PackedStringArray(["tank", "170", "0.8"])); point(s * Vector2(0.5, 0.45)); h.rules.send({"k": "click", "ids": h.ids()}.merged(h._above(Vector2(-2600, 200)))); await wait(func() -> bool: return not h.chosen().get("paths", []).is_empty()); h.store_free(); h.order("attack")
		"map": h.choose(on("tank")); h.order_on_map(Vector2(0, 0), false, false); await wait(func() -> bool: return not h.chosen().get("paths", []).is_empty()); g.hud.show_map(true)
		"menu": g.hud.ask_menu()
		"keys": g.hud.ask_keys()
	await shoot(what); g._quit()
