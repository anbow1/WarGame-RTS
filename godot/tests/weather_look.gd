extends SceneTree
## Pictures of one battle in every weather: godot --path godot --script res://tests/weather_look.gd -- start=pl,ru,42 speed=3 at=12 cam=tank,120,0.8 out=/tmp/w- what=storm+dusk+rain+fog+night
var g: Node3D
func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()
func _run() -> void:
	await process_frame
	while not (g.battle.ready_to_draw() and g.camera != null and g.weather != null and g.battle.clock > float(g._args.get("at", "4"))): await process_frame
	var out: String = g._args.get("out", "/tmp/w-"); var what: String = g._args.get("what", "storm+dusk+rain+fog+night"); g.rules.send({"k": "pause", "on": true})
	for i in 4:
		var key := "cam%d" % i if i else "cam"
		if not g._args.has(key): continue
		g._test_look(g._args[key].split(","))
		if g._args.has("tilt"): g.camera.tilt = float(g._args.tilt)
		for id: String in what.split("+"): await _shoot(id, out + id + (str(i) if i else ""))
	g._quit()
func _shoot(id: String, file: String) -> void:
	g.weather.free(); var w := Weather.new(); g.weather = w; g.add_child(w); w.setup(g.hello.weathers, id); w.land = g.land; w.effects = g.effects; w.camera = g.camera; w.sounds = g.sounds; g.apply(); g.hud.visible = not g._args.has("bare")
	if w.night() and g._args.has("flare"): g.effects.flares.append({"at": g.camera.target + Vector3(60, 90, -40), "until": g.effects.smoke.clock + 30.0, "sink": 0.0, "low": 0.0, "debt": 0.0})
	for i in 4: await process_frame
	await RenderingServer.frame_post_draw; print("picture ", file, " ", error_string(root.get_texture().get_image().save_png(file + ".png")))
