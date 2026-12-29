extends SceneTree
## Pictures of the air, the clouds and wet things, from places a player at the controls sees:
##   godot --path godot --script res://tests/air_look.gd -- start=pl,ru,42 quality=4 out=/tmp/a- shots=river:fair+town:rain
## places: river, bridge, street, town, tank, high (a drone over the fields), top (the whole map), sky, wood (against the sun)
var g: Node3D
var _was := ""
func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()
func _run() -> void:
	await process_frame
	while not (g.battle.ready_to_draw() and g.camera != null and g.weather != null and g.battle.clock > float(g._args.get("at", "4"))): await process_frame
	printerr("battle ", Time.get_ticks_msec()); g.rules.send({"k": "pause", "on": true}); g.hud.visible = false
	for s: String in String(g._args.get("shots", "river:fair")).split("+"): var p := s.split(":"); await _shoot(p[0], p[1], String(g._args.get("out", "/tmp/a-")) + p[0] + "-" + p[1] + ".png")
	g._quit()

func _shoot(place: String, id: String, file: String) -> void:
	var w: Weather = g.weather
	if id != _was: w.free(); w = Weather.new(); g.weather = w; g.add_child(w); w.setup(g.hello.weathers, id); w.land = g.land; w.effects = g.effects; w.camera = g.camera; w.sounds = g.sounds; g.apply(); _was = id
	var t := view(place, w.look.sun[0]); var c: RtsCamera = g.camera; c.look_at_place(Vector3(t[1].x, 0, t[1].z), clampf((t[0] as Vector3).distance_to(t[1]), 20, 400))
	printerr("place ", place, " ", t[0], " ", Time.get_ticks_msec()); g.set_process(true); await process_frame; await process_frame; g.set_process(false)
	c.near = 0.3; c.fov = float(t[2]) if t.size() > 2 else 55.0; c.look_at_from_position(t[0], t[1]); RenderingServer.global_shader_parameter_set("oko_g", t[0]); g.land.forest.follow(t[0], 20.0, true); g.land.grass.follow(t[0])
	# the fog of depth and the reflections gather over several pictures
	var from := Time.get_ticks_msec(); var n := int(g._args.get("frames", "12"))
	for i in n: await process_frame
	await RenderingServer.frame_post_draw; printerr("picture ", file, " ", error_string(root.get_texture().get_image().save_png(file)), " ", (Time.get_ticks_msec() - from) / n, " ms a frame")

func _point(p: Variant) -> Vector3: return Vector3(p[0], 0, p[1]) if p is Array else Vector3(p.x, 0, p.z)

func view(place: String, sun: Vector3) -> Array:
	var land: Land = g.land; var up := Vector3.UP; var b: Dictionary = land.info.bridges[0]; var mid := Vector3((b.ax + b.bx) / 2, b.deckY, (b.az + b.bz) / 2); var along := Vector3(b.bx - b.ax, 0, b.bz - b.az).normalized(); var across := along.cross(up)
	var stand := func(p: Vector3, h: float) -> Vector3: return Vector3(p.x, maxf(land.height(p.x, p.z), land.water_level()) + h, p.z)
	var tank := Vector3.ZERO; var id := -1
	for u: int in g.battle.unit_ids(): if g.battle.is_mine(u, g.side) and g.battle.cards[u].cls == "tank": tank = g.battle.unit_pos(u); id = u; break
	if place.begins_with("road_"):
		# a thing by the road: road_pole, road_lamp, road_sign_yield...; road_pole.7 is the seventh of them
		var rs: Roadside = land.roadside; var n := int(place.get_slice(".", 1)) if "." in place else 1
		for i in rs.things.size() / 5:
			if rs.name_of(i) != place.get_slice(".", 0).trim_prefix("road_"): continue
			n -= 1
			if n > 0: continue
			var p := rs.at(i); var a: float = rs.things[i * 5 + 4]; var big := {"pole": 24.0, "pole_end": 20.0, "pylon": 120.0, "lamp": 22.0}; var far: float = big.get(rs.name_of(i), 8.0)
			var eye := p + Basis(up, a) * Vector3(0.45, 0, -1.0) * far; return [stand.call(eye, 1.9 if far < 100.0 else 14.0), p + up * far * 0.17]
	match place:
		"river": return [stand.call(mid + across * 90 + along * 8, 5.0), mid + Vector3(0, 1, 0)]
		"bridge": return [mid + across * 260 + Vector3(0, 90, 0), mid]
		"street":
			var s: Dictionary = land.info.settlements[0]
			for q: Dictionary in land.info.settlements: if q.r > s.r: s = q
			return [stand.call(Vector3(s.x + 26, 0, s.z + 16), 6.0), stand.call(Vector3(s.x - 40, 0, s.z - 20), 1.0)]
		"town":
			# a street in the densest part of a town, from the eyes of a driver
			var best := INF; var at := Vector3.ZERO; var on := Vector3.ZERO; var big: Dictionary = land.info.settlements[0]
			for q: Dictionary in land.info.settlements: if q.r > big.r: big = q
			for road: Array in land.info.roads:
				for i in range(0, road.size() - 2, 1):
					var p := _point(road[i]); var q := _point(road[i + 1]); var far := Vector2(p.x - big.x, p.z - big.z).length()
					if land.road_kind(p.x, p.z) != 2 or p.distance_to(q) < 1.0: continue
					if far < best and land.height(p.x, p.z) > land.water_level() + 2.0: best = far; at = p; on = (q - p).normalized()
			return [stand.call(at, 2.4), stand.call(at + on * 40.0, 1.0), 60.0]
		"tank": var yaw: float = g.battle.unit_heading(id) + 0.7 if g.battle.has_method("unit_heading") else 0.7; return [stand.call(tank + Vector3(sin(yaw), 0, cos(yaw)) * 11.0, 3.0), tank + Vector3(0, 1.4, 0)]
		"high": return [stand.call(tank, 120.0), stand.call(tank + Vector3(900, 0, -500), 0.0), 60.0]
		"top": return [Vector3(0, 2600, 2600), Vector3(0, 0, 200), 65.0]
		"sky": var o: Vector3 = stand.call(tank + Vector3(0, 0, 40), 3.0); return [o, o + Vector3(1, 0.32, -0.6), 70.0]
		"against": var e: Vector3 = stand.call(tank + Vector3(0, 0, 40), 3.0); return [e, e + Vector3(sun.x, 0.22, sun.z), 65.0]
		"wood":
			for i in 40000:
				var x := -3500.0 + (i % 200) * 35.0; var z := -3500.0 + (i / 200) * 35.0; var to := Vector3(sun.x, 0, sun.z).normalized()
				if land.forest.wood(x, z) > 0.9 and land.forest.wood(x + to.x * 20, z + to.z * 20) > 0.9 and land.forest.wood(x - to.x * 30, z - to.z * 30) == 0.0 and land.forest.wood(x - to.x * 14, z - to.z * 14) == 0.0:
					var p := Vector3(x, 0, z); return [stand.call(p - to * 26.0, 3.0), stand.call(p + to * 20.0, 7.0), 60.0]
	return [Vector3(0, 200, 0), Vector3(300, 0, 0)]
