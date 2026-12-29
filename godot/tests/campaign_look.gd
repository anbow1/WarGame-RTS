extends SceneTree
## Pictures of the screens round a battle: godot --path godot --script res://tests/campaign_look.gd -- saves=folder out=/tmp/c- what=home+west+brief+refit+skirmish
func _initialize() -> void: change_scene_to_file("res://main.tscn"); _run()
func shoot(out: String, name_: String) -> void:
	for i in 4: await process_frame
	await RenderingServer.frame_post_draw; print("picture ", name_, " ", error_string(root.get_texture().get_image().save_png("%s%s.png" % [out, name_])))
func _run() -> void:
	while current_scene == null: await process_frame
	var g: Node3D = current_scene; await process_frame
	while g.menu.home.is_empty(): await process_frame
	var last := [0]; g.rules.screen_came.connect(func(_s: Dictionary) -> void: last[0] += 1); var out: String = g._args.get("out", "/tmp/c-")
	for what: String in g._args.what.split("+"):
		var n: int = last[0]
		match what:
			"west", "east", "skirmish", "settings": g.menu.show_page(what); n = -1
			"brief": g.rules.send({"k": "campaign", "id": "west", "act": "brief"})
			"refit": g.rules.send({"k": "campaign", "id": "west", "act": "refit"})
			"home": g.rules.send({"k": "home"})
			"measure": # the account of the measurement, with numbers made up
				var rows := []; for q in 4: rows.append({"level": q + 1, "fps": [240.0, 165.0, 92.0, 48.0][q], "worst": [180.0, 121.0, 61.0, 30.0][q], "low": [120.0, 80.0, 45.0, 22.0][q]})
				var top := Hud.new(); g.hud = top; top._root = Control.new(); top._root.set_anchors_preset(Control.PRESET_FULL_RECT); top._root.theme = Look.theme(); top.game = g; top.add_child(top._root); g.add_child(top); top.set_process(false); top.measured(rows, 3, ""); n = -1
			"end": # the account of a battle saved by the test of the rules
				var hud := Hud.new(); g.hud = hud; hud._root = Control.new(); hud._root.set_anchors_preset(Control.PRESET_FULL_RECT); hud._root.theme = Look.theme(); hud.game = g; hud.add_child(hud._root); g.add_child(hud); hud.set_process(false); hud._ending(JSON.parse_string(FileAccess.get_file_as_string(g._args.saves + "/end.txt"))); n = -1
		while n >= 0 and last[0] == n: await process_frame
		await shoot(out, what)
	g._quit()
