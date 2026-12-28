extends SceneTree
## Several pictures of one battle, all at the same moment:
##   godot --path godot --script res://tests/album.gd -- start=pl,ru,42 attack speed=4 at=250 out=/tmp/walka- looks=wreck,70,0.6:fight,120,1:tank,40,2 [stage=file.json]
## stage: [[seconds before the picture, {event}], ...] with places counted from the first own tank, x ahead of it, z to its right
var g: Node3D

func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()

func _run() -> void:
	while not (g.battle.ready_to_draw() and g.camera != null): await process_frame
	g.camera.edge_scroll = false
	while g.battle.clock < float(g._args.get("at", "30")): await process_frame
	g.rules.send({"k": "pause", "on": true})
	for i in 10: if g.battle.speed > 0: await process_frame
	for i in 2: await process_frame
	if g._args.has("stage"): _stage(JSON.parse_string(FileAccess.get_file_as_string(g._args.stage)))
	var n := 0
	for look: String in g._args.looks.split(":"):
		g._test_look(look.split(","))
		for i in 3: await process_frame
		await RenderingServer.frame_post_draw
		root.get_texture().get_image().save_png("%s%d.png" % [g._args.out, n]); n += 1
	print("clock %.0f, %d wrecks" % [g.battle.clock, g.battle.unit_ids().filter(func(q: int) -> bool: return not g.battle.unit_flag(q, Battle.Flag.ALIVE)).size()]); g._quit()

func _stage(list: Array) -> void:
	var tank: int = g.battle.unit_ids().filter(func(q: int) -> bool: return g.battle.is_mine(q, g.side) and g.battle.cards[q].cls == "tank")[-1]
	var o: Vector3 = g.battle.unit_pos(tank); var a: float = g.battle.unit_heading(tank); var ahead := Vector2(sin(a), cos(a)); var right := Vector2(-cos(a), sin(a))
	list.sort_custom(func(p: Array, q: Array) -> bool: return p[0] > q[0]); var left: float = list[0][0]
	for s: Array in list:
		while left > s[0] + 0.001: var step := minf(0.05, left - float(s[0])); g.effects.update(step); left -= step
		var e: Dictionary = s[1]; var up: float = e.get("y", 0.0)
		for k: Array in [["x", "z", "y"], ["tx", "tz", "ty"]]:
			if not e.has(k[0]): continue
			var p: Vector2 = Vector2(o.x, o.z) + ahead * float(e[k[0]]) + right * float(e[k[1]]); e[k[0]] = p.x; e[k[1]] = p.y; e[k[2]] = g.land.height(p.x, p.y) + float(e.get(k[2], up))
		if e.has("unitId"): e.unitId = tank
		g.effects.event(e)
	while left > 0.0: var step := minf(0.05, left); g.effects.update(step); left -= step
