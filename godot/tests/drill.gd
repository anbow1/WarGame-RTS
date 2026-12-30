extends SceneTree
## Every movement of the soldiers, a row for each of the three armies' models, to look at:
##   godot --path godot --script res://tests/drill.gd -- out.png [moment, seconds] [lod]
const CLIPS := ["idle", "aim", "walk", "run", "sprint", "crouch_run", "fire", "fire_move", "run_fire", "fire_kneel", "fire_prone", "fire_launcher", "reload", "throw", "stand_to_kneel", "kneel_to_prone", "crouch_idle", "prone_idle", "crawl", "die",
	"walk_2", "walk_f", "walk_l", "walk_b", "creep_f", "creep_r", "run_f", "idle_2", "aim_2", "crouch_idle_2", "crouch_idle_3", "turn_l", "reload_2", "hit", "die_front", "die_back", "die_right", "die_head", "die_walk", "die_prone"]

class Flat extends Land:
	func height(_x: float, _z: float) -> float: return 0.0

func _initialize() -> void: _go.call_deferred()

func _go() -> void:
	var args := OS.get_cmdline_user_args(); var at := float(args[1]) if args.size() > 1 else 0.6
	var s := DirectionalLight3D.new(); s.rotation = Vector3(-0.9, 0.6, 0); s.light_energy = 1.4; s.shadow_enabled = true; root.add_child(s)
	var e := WorldEnvironment.new(); e.environment = Environment.new(); e.environment.background_mode = Environment.BG_COLOR; e.environment.background_color = Color(0.45, 0.5, 0.5); e.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR; e.environment.ambient_light_color = Color(0.8, 0.85, 0.9); e.environment.ambient_light_energy = 0.5; root.add_child(e)
	var f := MeshInstance3D.new(); f.mesh = PlaneMesh.new(); f.mesh.size = Vector2(300, 300); var g := StandardMaterial3D.new(); g.albedo_color = Color(0.35, 0.36, 0.3); f.material_override = g; root.add_child(f)
	var cam := Camera3D.new(); cam.fov = 30; root.add_child(cam); cam.look_at_from_position(Vector3(0, 7, 17), Vector3(0, 0.4, 0)); cam.current = true
	var half := CLIPS.size() / 2
	for k in 2:
		var b := Battle.new(); var m := Men.new(); root.add_child(b); root.add_child(m); m.battle = b; m.land = Flat.new(); var t := Time.get_ticks_usec(); m.build("pl" if k == 0 else "nato", CLIPS)
		print("poses made in %d ms" % ((Time.get_ticks_usec() - t) / 1000))
		if args.has("lod"): m.full = 0.0
		# two states, the later one a little further into the same clips
		for n in 2:
			var d := PackedFloat32Array([n * 0.1, 0, -1, 1, 0, 0, 0, 0, 0]); var units := PackedFloat32Array(); var squads := PackedFloat32Array()
			for side in 2:
				if k == 1 and side == 1: continue
				for row in 2:
					var id := side * 2 + row + 1; units.append_array([id, 0, 0, (side + k * 2) * 4.6 - 5.4 + row * 2.1, 0, 0, 0, 1, 1, 0, 0]); squads.append_array([id, half])
					b.cards[id] = {"side": side, "launcher": row == 1, "cls": "infantry"}; d[4] += 1; d[5] += 1
					for i in half: squads.append_array([(i - half / 2.0 + 0.5) * 1.0, 0, 0.5, row * half + i, at + n * 0.1])
			d.append_array(units); d.append_array(squads); b.add_state(d)
		b.advance(0.05); m.update(0.05, cam)
	for i in 4: await process_frame
	await RenderingServer.frame_post_draw
	root.get_texture().get_image().save_png(args[0]); quit()
