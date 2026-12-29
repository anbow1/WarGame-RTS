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
	if place == "flash": g.effects.eye = t[0]; g.effects._flash((t[0] as Vector3).lerp(t[1], 0.5) + Vector3(0, 3, 0), 40.0, 8.0, 0.5)
	if place.begins_with("siege"): _strike(t[0], t[1], float(place.trim_prefix("siege")))
	printerr("place ", place, " ", t[0], " ", Time.get_ticks_msec()); g.set_process(true); await process_frame; await process_frame; g.set_process(false)
	c.near = 0.3; c.fov = float(t[2]) if t.size() > 2 else 55.0; c.look_at_from_position(t[0], t[1]); RenderingServer.global_shader_parameter_set("oko_g", t[0]); g.land.forest.follow(t[0], 20.0, true); g.land.grass.follow(t[0])
	if g._args.has("steps"): await _reveal(String(g._args.steps).split(","))
	# the fog of depth and the reflections gather over several pictures
	var from := Time.get_ticks_msec(); var n := int(g._args.get("frames", "12"))
	for i in n: await process_frame
	await RenderingServer.frame_post_draw; printerr("picture ", file, " ", error_string(root.get_texture().get_image().save_png(file)), " ", (Time.get_ticks_msec() - from) / n, " ms a frame")

## Shells into the houses along the street in view, the second of them falls; drawn `after` seconds later.
func _strike(eye: Vector3, to: Vector3, after: float) -> void:
	var land: Land = g.land; var fx: Effects = g.effects; var way := (to - eye).normalized(); var list: Array = []; fx.eye = eye
	for h: Array in land.info.houses:
		var p := Vector3(h[1], h[2], h[3]); var k := (p - eye).dot(way); if k > 14.0 and k < 130.0 and (p - eye - way * k).length() < 32.0 and not (land.village._house_at.get(int(h[0]), []) as Array).is_empty(): list.append([k, h, p])
	list.sort_custom(func(a: Array, b: Array) -> bool: return a[0] < b[0]); printerr("struck ", list.size())
	var only: String = g._args.get("only", "")
	if only == "blast":
		var p: Vector3 = list[1][2]; fx.event({"t": "impact", "x": p.x, "y": p.y + 3.0, "z": p.z, "size": 3.0, "water": false}); fx.burn(p, 90, true, 0.7, false)
		for i in 33: fx.update(0.03)
		return
	for i in mini(5, list.size()):
		var h: Array = list[i][1]; var p: Vector3 = list[i][2]; var x := p + (eye + way * float(list[i][0]) * 0.6 - p).normalized() * 6.0
		fx.event({"t": "houseHurt", "index": int(h[0]), "hp": [0.7, 0.4, 0.5, 0.25, 0.6][i], "hits": [[x.x, p.y + 3.0, x.z, 1.6], [x.x + 2.0, p.y + 5.5, x.z + 1.0, 0.9], [x.x - 2.0, p.y + 2.0, x.z - 1.5, 0.5]], "x": p.x, "y": p.y, "z": p.z, "old": only != ""})
	if only == "wound": return
	for i in 60: fx.update(0.1)
	if list.size() > 1:
		var h: Array = list[1][1]; var p: Vector3 = list[1][2]; var tall: float = land.village.damage.hurt[int(h[0])].tall; var pieces: Array = [["heap", p.x, p.y + 0.2, p.z, h[4], 0, 1.6, 1.5, 1.4, 0.7], ["frame", p.x, p.y + 0.2, p.z, h[4], 0, 1.0, tall * 0.5 / 5.2, 1.2, 0.7]]
		for i in 5: var a := i * 1.25; pieces.append(["bricks", p.x + cos(a) * 7.0, p.y - 0.1, p.z + sin(a) * 7.0, a, 0, 1, 1, 1, 0.7])
		fx.event({"t": "impact", "x": p.x, "y": p.y + 3.0, "z": p.z, "size": 3.0, "water": false}); fx.event({"t": "houseDown", "index": int(h[0]), "height": tall, "x": p.x, "y": p.y, "z": p.z, "pieces": pieces, "hit": [(eye.x + p.x) / 2, p.y + 3.0, (eye.z + p.z) / 2, 1.6]})
	var t := 0.0
	while t < after: fx.update(0.03); t += 0.03
	var skip: String = g._args.get("skip", ""); var d := land.village.damage
	if "light" in skip: for l in fx._lights: l.visible = false
	if "shards" in skip and d._shards: d._shards.visible = false
	if "chunks" in skip: for f in d.falls: for c in f.chunks: c.node.visible = false
	if "rubble" in skip or "still" in skip:
		var kinds := land.village._rubble.values().map(func(k: Array) -> Mesh: return k[0])
		for n in land.village.get_children(): if n is MultiMeshInstance3D and n.multimesh.mesh in kinds: n.visible = "still" in skip; n.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
	if "walls" in skip: for f in d.falls: f.walls.visible = false
	if "damage" in skip: d.visible = false
	if "puffs" in skip: fx.smoke.visible = false; fx.fire.visible = false

## Everything of the struck houses is hidden, then shown group by group, a picture after each: tells which of them a graphics driver cannot draw.
func _reveal(names: PackedStringArray) -> void:
	var d: HouseDamage = g.land.village.damage; var groups := {"none": [], "walls": [], "chunks": [], "shards": [], "wounds": [], "rubble": [], "rest": []}; var known := {}
	for f in d.falls:
		groups.walls.append(f.walls)
		for c in f.chunks: groups.chunks.append(c.node)
	if d._shards: groups.shards.append(d._shards)
	for h: HouseDamage.House in d.hurt.values(): if is_instance_valid(h.node) and h.node.visible: groups.wounds.append(h.node)
	for k: String in groups: for n in groups[k]: known[n] = true
	for n in d.get_children(): if not known.has(n): groups.rest.append(n)
	var kinds: Array = g.land.village._rubble.values().map(func(k: Array) -> Mesh: return k[0])
	for n in g.land.village.get_children(): if n is MultiMeshInstance3D and n.multimesh.mesh in kinds: groups.rubble.append(n)
	for k: String in groups: for n in groups[k]: n.visible = false
	d.visible = true
	for k in names:
		for n in groups[k]: n.visible = true
		printerr("show ", k, " ", groups[k].size()); await process_frame; await RenderingServer.frame_post_draw; root.get_texture().get_image(); printerr("drawn ", k, " ", Time.get_ticks_msec())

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
		"town", "siege0", "siege1", "siege3", "siege30", "flash":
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
