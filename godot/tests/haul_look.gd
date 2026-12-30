extends SceneTree
## Picture of a supply truck at the base: godot --path godot --script res://tests/haul_look.gd -- start=pl,ru,42 kind=defence speed=3 out=/tmp/h-
var g: Node3D

func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()

func _run() -> void:
	await process_frame
	while not (g.battle.ready_to_draw() and g.camera != null and not g.battle.panel.is_empty()): await process_frame
	g.camera.edge_scroll = false; var off := float(g._args.get("off", "60")); var end := Time.get_ticks_msec() + int(float(g._args.get("wait", "300")) * 1000)
	while Time.get_ticks_msec() < end:
		await process_frame
		for h: Dictionary in g.battle.panel.get("hauls", []):
			if h.sign == "" or not g.battle.has_unit(int(h.id)): continue
			var p: Vector3 = g.battle.unit_pos(int(h.id))
			for d: Dictionary in g.battle.panel.depots:
				if int(d.side) != g.side or Vector2(d.x - p.x, d.z - p.z).length() > off: continue
				g.hand.rules.send({"k": "pause", "on": true})
				while g.battle.speed != 0.0: await process_frame
				for i in 12: await process_frame # the picture lags behind the rules
				if not g.battle.has_unit(int(h.id)): g.hand.rules.send({"k": "pause", "on": false}); break
				p = g.battle.unit_pos(int(h.id)); g.camera.look_at_place(p, float(g._args.get("far", "55")))
				for i in 6: await process_frame
				await RenderingServer.frame_post_draw
				var file: String = "%struck.png" % g._args.get("out", "/tmp/haul-"); print("picture ", file, " ", h.sign, " ", error_string(root.get_texture().get_image().save_png(file))); g._quit(); return
	print("no truck came"); g._quit()
