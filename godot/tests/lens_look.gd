extends SceneTree
## Only the glass (lens.gdshader) over a finished picture, quickly: ... -- in=picture.png out=folder/
func _initialize() -> void: _run()
func _run() -> void:
	var a := {}
	for s in OS.get_cmdline_user_args(): var kv := s.split("=", true, 1); a[kv[0]] = kv[1]
	var back := TextureRect.new(); back.texture = ImageTexture.create_from_image(Image.load_from_file(a["in"])); back.expand_mode = TextureRect.EXPAND_IGNORE_SIZE; back.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT); root.add_child(back)
	var top := CanvasLayer.new(); root.add_child(top); var pane := ColorRect.new(); pane.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT); var m := ShaderMaterial.new(); m.shader = load("res://lens.gdshader"); pane.material = m; top.add_child(pane)
	for t: Array in [["rain", {"rain": 1.0, "clock": 20.0}], ["earth", {"rain": 0.0, "dirt": 0.7, "spot": 12.0}], ["earth2", {"dirt": 0.4, "spot": 55.0}], ["turn", {"dirt": 0.0, "smear": Vector2(0.03, 0.0)}], ["rush", {"smear": Vector2.ZERO, "rush": 0.08}]]:
		for k: String in t[1]: m.set_shader_parameter(k, t[1][k])
		for i in 2: await process_frame
		await RenderingServer.frame_post_draw; root.get_texture().get_image().save_png(a.out + t[0] + ".png")
	quit()
