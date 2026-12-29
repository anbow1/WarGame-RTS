extends SceneTree
## Only the sky, quickly: godot --path godot --script res://tests/sky_look.gd -- out=/tmp/s- what=fair+dusk air=2 [up=0.25] [drift=0]
func _initialize() -> void: _run()
func _run() -> void:
	var a := {}
	for s in OS.get_cmdline_user_args(): var kv := s.split("=", true, 1); a[kv[0]] = kv[1] if kv.size() > 1 else ""
	var c := Camera3D.new(); c.fov = float(a.get("fov", "65")); root.add_child(c); await process_frame
	for id: String in String(a.get("what", "fair")).split("+"):
		var w := Weather.new(); root.add_child(w); w.setup([], id); w._drift = Vector2(float(a.get("drift", "0")), 0); w.quality(1, 2, int(a.get("air", "2"))); w._breathe()
		for side in ([0, 1] if a.has("both") else [0]):
			var sun: Vector3 = w.look.sun[0]; var d := Vector3(sun.x, 0, sun.z).normalized() if side == 0 else Vector3(-sun.x, 0, sun.z).normalized(); c.look_at_from_position(Vector3(0, 5, 0), Vector3(0, 5, 0) + d + Vector3(0, float(a.get("up", "0.25")), 0))
			for i in 4: await process_frame
			await RenderingServer.frame_post_draw; root.get_texture().get_image().save_png("%s%s%s.png" % [a.get("out", "/tmp/s-"), id, "-b" if side else ""]); printerr("picture ", id)
		w.free()
	quit()
