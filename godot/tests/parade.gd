extends SceneTree
## All vehicles side by side, whole and as wrecks, to look at and to measure:
##   godot --path godot --script res://tests/parade.gd -- units.json out.png [only,these,keys]
## units.json: { key: [length, width, height] } from src/rts/config.ts.

func _initialize() -> void: _go.call_deferred()

func _go() -> void:
	var args := OS.get_cmdline_user_args(); var units: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(args[0])); var bad := 0
	var keys: Array = args[2].split(",") if args.size() > 2 else units.keys(); var wide := ceili(sqrt(keys.size() * 0.9))
	for i in keys.size():
		var c := Models.make(keys[i]); root.add_child(c.node); var at := Vector3((i % wide) * 13.0, 0, (i / wide) * 13.0); c.node.position = at; c.node.rotation.y = 0.7
		var b := Models.bounds(c.node); var size: Array = units.get(keys[i], [0, 0, 0]); var moving := c.moving.map(func(q: MeshInstance3D) -> String: return String(q.name))
		print("%-9s length %.1f of %.1f, width %.1f of %.1f, low %.2f | turret %s gun %s mast %s rotors %d moving %s" % [keys[i], b.size.z, size[0], b.size.x, size[1], b.position.y, c.turret != null, c.gun != null, c.mast != null, c.rotors.size(), moving])
		if absf(b.position.y) > 0.6 or (size[0] > 0 and absf(b.size.z / size[0] - 1.0) > 0.45): bad += 1; print("  ODD")
		for q in c.moving: q.set_instance_shader_parameter("motion", Vector4(1.7 / c.unit, 0.3, 0.3, 1.0))
		if c.gun: c.gun.rotation.x = 0.3
		if c.mast: c.mast.scale.y = 1.0 if i % 2 else 0.26
		if c.turret: c.turret.rotation.y = 0.5
		if i % 2 == 1 and args.size() <= 2: for q in c.meshes: q.material_override = Models.burnt()
	print("%d ODD" % bad if bad else "ALL GOOD")
	if args.size() > 1 and args[1] != "-":
		var s := DirectionalLight3D.new(); s.rotation = Vector3(-0.9, 0.6, 0); s.light_energy = 1.6; s.shadow_enabled = true; root.add_child(s)
		var e := WorldEnvironment.new(); e.environment = Environment.new(); e.environment.background_mode = Environment.BG_COLOR; e.environment.background_color = Color(0.45, 0.5, 0.5); e.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR; e.environment.ambient_light_color = Color(0.8, 0.85, 0.9); e.environment.ambient_light_energy = 0.7; root.add_child(e)
		var f := MeshInstance3D.new(); f.mesh = PlaneMesh.new(); f.mesh.size = Vector2(300, 300); root.add_child(f)
		var cam := Camera3D.new(); cam.fov = 35; root.add_child(cam); var deep := ceili(float(keys.size()) / wide); var mid := Vector3((wide - 1) * 6.5, 0, (deep - 1) * 6.5)
		cam.look_at_from_position(mid + Vector3(0, 1.25, 1.0) * maxf(wide, deep) * 13.0 * 0.95, mid); cam.current = true
		for i in 4: await process_frame
		await RenderingServer.frame_post_draw
		root.get_texture().get_image().save_png(args[1])
	quit(1 if bad else 0)
