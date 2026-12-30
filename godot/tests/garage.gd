extends SceneTree
## Vehicles from close by, side by side, to look at their paint and dirt:
##   godot --path godot --script res://tests/garage.gd -- out.png key,key,key [dirt 0..1] [wet 0..1] [distance] [angle] [apart]

func _initialize() -> void: _go.call_deferred()

func _go() -> void:
	var a := OS.get_cmdline_user_args(); var keys := a[1].split(","); var dirt := float(a[2]) if a.size() > 2 else 0.5; var away := float(a[4]) if a.size() > 4 else 14.0; var turn := float(a[5]) if a.size() > 5 else 0.6; var apart := float(a[6]) if a.size() > 6 else 6.5
	Weather.noise(); RenderingServer.global_shader_parameter_set("wet_g", float(a[3]) if a.size() > 3 else 0.0)
	var s := DirectionalLight3D.new(); s.rotation = Vector3(-0.8, 0.9, 0); s.light_energy = 1.9; s.light_color = Color(1.0, 0.96, 0.9); s.shadow_enabled = true; s.directional_shadow_max_distance = 60.0; root.add_child(s)
	var e := WorldEnvironment.new(); e.environment = Environment.new(); e.environment.background_mode = Environment.BG_COLOR; e.environment.background_color = Color(0.55, 0.62, 0.68); e.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	e.environment.ambient_light_color = Color(0.7, 0.8, 0.95); e.environment.ambient_light_energy = 0.6; e.environment.tonemap_mode = Environment.TONE_MAPPER_ACES; e.environment.ssao_enabled = true; root.add_child(e)
	var f := MeshInstance3D.new(); f.mesh = PlaneMesh.new(); f.mesh.size = Vector2(300, 300); var g := StandardMaterial3D.new(); g.albedo_color = Color(0.24, 0.26, 0.16); f.material_override = g; root.add_child(f)
	for i in keys.size():
		var c := Models.make(keys[i]); root.add_child(c.node); c.node.position = Vector3((i - (keys.size() - 1) / 2.0) * apart, 0, 0)
		for q in c.meshes: q.set_instance_shader_parameter("soil", Vector2(dirt, fposmod(i * 0.37 + 0.1, 1.0)))
	var cam := Camera3D.new(); cam.fov = 36; cam.near = 0.05; root.add_child(cam); cam.look_at_from_position(Vector3(sin(turn) * away, 1.2 + away * 0.22, cos(turn) * away), Vector3(0, 1.1, 0)); cam.current = true; root.msaa_3d = Viewport.MSAA_4X
	for i in 4: await process_frame
	await RenderingServer.frame_post_draw
	root.get_texture().get_image().save_png(a[0]); quit()
