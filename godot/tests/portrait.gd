extends SceneTree
## Soldiers from close by, the three men of an army side by side, to look at:
##   godot --path godot --script res://tests/portrait.gd -- out.png pl|nato|ru clip,clip,clip [moment, seconds] [distance] [angle] [launcher] [height]
class Flat extends Land:
	func height(_x: float, _z: float) -> float: return 0.0

func _initialize() -> void: _go.call_deferred()

func _go() -> void:
	var args := OS.get_cmdline_user_args(); var army := args[1]; var clips := Array(args[2].split(",")); var at := float(args[3]) if args.size() > 3 else 0.6
	var s := DirectionalLight3D.new(); s.rotation = Vector3(-0.8, 0.7, 0); s.light_energy = 1.9; s.light_color = Color(1.0, 0.96, 0.9); s.shadow_enabled = true; s.directional_shadow_max_distance = 30.0; s.shadow_normal_bias = 0.4; root.add_child(s)
	var e := WorldEnvironment.new(); e.environment = Environment.new(); e.environment.background_mode = Environment.BG_COLOR; e.environment.background_color = Color(0.55, 0.62, 0.68); e.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	e.environment.ambient_light_color = Color(0.7, 0.8, 0.95); e.environment.ambient_light_energy = 0.55; e.environment.tonemap_mode = Environment.TONE_MAPPER_ACES; e.environment.ssao_enabled = true; root.add_child(e)
	var f := MeshInstance3D.new(); f.mesh = PlaneMesh.new(); f.mesh.size = Vector2(300, 300); var g := StandardMaterial3D.new(); g.albedo_color = Color(0.24, 0.26, 0.16); f.material_override = g; root.add_child(f)
	var side := 1 if army == "ru" else 0; var b := Battle.new(); var m := Men.new(); root.add_child(b); root.add_child(m); m.battle = b; m.land = Flat.new(); m.build("nato" if army == "nato" else "pl", clips)
	for n in 2:
		var d := PackedFloat32Array([n * 0.1, 0, -1, 1, 0, 0, 0, 0, 0]); var squads := PackedFloat32Array([3, clips.size()]); b.cards[3] = {"side": side, "launcher": args.has("launcher"), "cls": "infantry"}; d[4] = 1; d[5] = 1
		for i in clips.size(): squads.append_array([(i - (clips.size() - 1) / 2.0) * 1.15, 0, 0.0, i, at + n * 0.1])
		d.append_array([3, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0]); d.append_array(squads); b.add_state(d)
	var away := float(args[4]) if args.size() > 4 else 3.6; var turn := float(args[5]) if args.size() > 5 else 0.5; var high := float(args[7]) if args.size() > 7 else 1.0
	var cam := Camera3D.new(); cam.fov = 36; cam.near = 0.05; root.add_child(cam); cam.look_at_from_position(Vector3(sin(turn) * away, high + away * 0.12, cos(turn) * away), Vector3(0, high, 0)); cam.current = true; root.msaa_3d = Viewport.MSAA_4X
	b.advance(0.05); m.update(0.05, cam)
	for i in 4: await process_frame
	await RenderingServer.frame_post_draw
	root.get_texture().get_image().save_png(args[0]); quit()
