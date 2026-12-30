extends SceneTree
## How much the card has to draw in the views of a player at the controls and from above, level by level:
## triangles and draw calls of the picture and of the shadows. Needs a card or a software driver:
##   godot --path godot --script res://tests/weigh.gd -- start=pl,ru,42 [levels=4+3] [but=shadows:3+far:1.0] [parts] [full]
## Effects that do not change the counts are off, unless `full`; `parts` tells what each part of the field adds.
var g: Node3D
func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()
func _run() -> void:
	while not (g.battle.ready_to_draw() and g.camera != null and g.battle.clock > 3.0): await process_frame
	g.rules.send({"k": "pause", "on": true}); g.camera.edge_scroll = false
	var at: Vector3 = g.first_place(); var town := Vector3.ZERO; var most := 0.0
	for s: Dictionary in g.land.info.settlements: if s.r > most: most = s.r; town = Vector3(s.x, 0, s.z)
	var kinds := []
	for q in String(g._args.get("levels", "4+3")).split("+"): kinds.append(["level " + q, Settings.LEVELS[int(q) - 1]])
	for b in String(g._args.get("but", "")).split("+", false): var p: Dictionary = Settings.LEVELS[3].duplicate(); var kv := b.split(":"); p[kv[0]] = float(kv[1]) if kv[0] in ["far", "scale"] else int(kv[1]); kinds.append(["ultra, " + b, p])
	for k: Array in kinds:
		var pic: Dictionary = k[1].duplicate()
		if not g._args.has("full"): pic.merge({"light": 0, "air": 0, "mirror": 0, "smooth": 0}, true)
		g.quality(pic); Engine.max_fps = 0
		for w: Array in [["ground", at, 0], ["troops", at, 40.0], ["town", town, 110.0], ["above", at, 900.0]]:
			g.set_process(true); g.camera.look_at_place(w[1], maxf(20.0, w[2])); g.camera.tilt = -0.4 if w[0] == "troops" else 0.0; g.camera.yaw = 0.9; await process_frame; await process_frame
			g.set_process(false); var c: Camera3D = g.camera
			if w[0] == "ground": var e: Vector3 = at + Vector3(0, g.land.height(at.x, at.z) - at.y + 5.0, 0); c.near = 0.3; c.fov = 60.0; c.look_at_from_position(e, e + Vector3(-at.x, -20.0, -at.z).normalized() * 100.0); RenderingServer.global_shader_parameter_set("oko_g", e)
			g.land.forest.follow(c.global_position, c.global_position.y - g.land.height(c.global_position.x, c.global_position.z), true); g.land.grass.follow(c.global_position)
			for i in 3: await process_frame
			var all := await _count(); print("%-20s %-7s picture %6.2f million in %5d calls, shadows %6.2f million in %5d calls" % ([k[0], w[0]] + all))
			if g._args.has("crowds"):
				for q: Forest.Crowd in g.land.forest._crowds:
					var trees := 0; var tris := 0.0
					for n in q.nodes: if n and n.visible: var m: int = n.multimesh.visible_instance_count; trees += m; for f in n.multimesh.mesh.get_surface_count(): tris += m * (n.multimesh.mesh as ArrayMesh).surface_get_array_index_len(f) / 3e6
					print("      %s level %d: %5d things, %.2f million" % ["shadows of" if q.casts else "trees of", q.level, trees, tris])
			if not g._args.has("parts"): continue
			for part: Node3D in [g.land.forest, g.land.village, g.land.roadside, g.land.grass, g.units, g.land]:
				if not part: continue
				part.visible = false; var less := await _count(); part.visible = true
				print("      %-10s picture %6.2f million in %5d calls, shadows %6.2f million in %5d calls" % [part.get_script().get_global_name(), all[0] - less[0], all[1] - less[1], all[2] - less[2], all[3] - less[3]])
	g._quit()

func _count() -> Array:
	for i in 3: await process_frame
	var v := root.get_viewport_rid(); var out := []
	for kind in [RenderingServer.VIEWPORT_RENDER_INFO_TYPE_VISIBLE, RenderingServer.VIEWPORT_RENDER_INFO_TYPE_SHADOW]: out.append(RenderingServer.viewport_get_render_info(v, kind, RenderingServer.VIEWPORT_RENDER_INFO_PRIMITIVES_IN_FRAME) / 1e6); out.append(RenderingServer.viewport_get_render_info(v, kind, RenderingServer.VIEWPORT_RENDER_INFO_DRAW_CALLS_IN_FRAME))
	return out
