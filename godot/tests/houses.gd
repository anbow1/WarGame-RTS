extends SceneTree
## Houses under fire on a real map: a wound is on the wall, more of them do not pile up without end, the fall ends and
## leaves nothing behind, and what a saved game says is there at once.
##   godot --headless --path godot --script res://tests/houses.gd -- start=pl,ru,42
var g: Node3D
var bad := 0
func ok(what: String, good: bool, more := "") -> void:
	print("ok   " if good else "FAIL ", what, " ", more); if not good: bad += 1
func _initialize() -> void: _run()
func _hurt(h: Array, hp: float, hits: Array, old := false) -> Dictionary: return {"t": "houseHurt", "index": int(h[0]), "hp": hp, "hits": hits, "x": h[1], "y": h[2], "z": h[3], "old": old}
func _down(h: Array, height: float, hit: Array, old := false) -> Dictionary:
	var e := {"t": "houseDown", "index": int(h[0]), "height": height, "x": h[1], "y": h[2], "z": h[3], "old": old, "pieces": [["heap", h[1], h[2], h[3], 0, 0, 1, 1, 1, 0.8], ["bricks", h[1] + 5, h[2], h[3], 0, 0, 1, 1, 1, 0.8]]}
	if not hit.is_empty(): e.hit = hit
	return e
func _run() -> void:
	g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); await process_frame
	while not g.battle.ready_to_draw() or g.land == null: await process_frame
	g.rules.send({"k": "pause", "on": true}); var land: Land = g.land; var v: Village = land.village; var d := v.damage; var fx: Effects = g.effects; var kinds := {}; var worst := 0.0
	g.set_process(false); fx.eye = Vector3(1e6, 0, 0)
	for h: Array in land.info.houses:
		if kinds.has(h[8]) or v._house_at.get(int(h[0]), []).is_empty(): continue
		kinds[h[8]] = h; var r := 30.0
		for i in 6:
			var a := i * 1.1; fx.event(_hurt(h, 0.9 - i * 0.1, [[h[1] + cos(a) * r * 0.2, h[2] + 2.0 + i, h[3] + sin(a) * r * 0.2, 1.2]]))
		var u: HouseDamage.House = d.hurt[int(h[0])]; var shape: TriangleMesh = d._shape[u.mesh]; var k := u.place.basis.get_scale()
		for o in u.holes:
			# a ray from outside through the hole meets the wall there
			var p := Vector3(o.x, o.y, o.z); var mid := u.box.get_center(); var out := ((p - mid) * Vector3(1, 0, 1)).normalized(); var hit := shape.intersect_ray((p + out * 0.5) / k, (-out / k).normalized())
			if hit.is_empty(): hit = shape.intersect_ray((p + Vector3(0, 0.5, 0)) / k, Vector3.DOWN)
			worst = maxf(worst, INF if hit.is_empty() else (hit.position * k).distance_to(p))
	ok("every kind of house can be struck", kinds.size() >= 12 and d.hurt.size() == kinds.size(), "%d" % kinds.size()); ok("the holes are on the walls and roofs", worst < 1.2, "%.2f m" % worst)
	var brick: Array = kinds.keys().filter(func(k: String) -> bool: return Village.stuff(k) == "brick"); var wooden: Array = kinds.keys().filter(func(k: String) -> bool: return Village.stuff(k) == "wood"); var first: Array = kinds[brick[0]]; var h0: HouseDamage.House = d.hurt[int(first[0])]
	for i in 60: fx.event(_hurt(first, 0.3, [[first[1] + randf_range(-9, 9), first[2] + randf_range(1, 9), first[3] + randf_range(-9, 9), randf_range(0.4, 2.0)]]))
	ok("holes do not pile up", h0.holes.size() <= HouseDamage.HOLES); ok("a badly hit house smokes", h0.smoke != null and h0.smoke in fx.fires)
	ok("it is drawn once", h0.node != null and (v._house_at.get(int(first[0]), []) as Array).is_empty())
	var logs: Array = wooden.map(func(k: String) -> HouseDamage.House: return d.hurt[int(kinds[k][0])])
	ok("wooden houses burn, others do not", wooden.size() >= 4 and d.burning.size() == wooden.size() and logs.all(func(h: HouseDamage.House) -> bool: return h.lit.size() > 0 and h.lit.size() <= 3))
	for i in 1800: d.update(0.04)
	ok("the fire eats its way along the boards", logs.all(func(h: HouseDamage.House) -> bool: return h.burnt > 0.3 and h.burnt == h.aim))
	ok("there is a filling station", kinds.has("fuel_station_01"))
	var many := d.get_child_count()
	for name_: String in kinds: var h: Array = kinds[name_]; fx.event(_down(h, d.hurt[int(h[0])].tall, [h[1] + 3, h[2] + 3, h[3], 1.5]))
	ok("all of them fall", d.falls.size() == kinds.size() and d.hurt.is_empty()); var most := 0; for f in d.falls: most = maxi(most, f.chunks.size())
	ok("the station blows up, its tanks one after the other", d.pools.size() == 1 and d._soon.size() == 3)
	ok("in a few dozen pieces", most > 8 and most < 130, "%d at the most" % most)
	var t0 := Time.get_ticks_usec(); var n := 0; var peak := 0
	while not d.falls.is_empty() and n < 400: var s := Time.get_ticks_usec(); d.update(0.033); n += 1; peak = maxi(peak, Time.get_ticks_usec() - s)
	ok("the fall ends", d.falls.is_empty(), "after %.1f s, %d falls at once cost %.1f ms a frame, the longest %.1f ms" % [n * 0.033, kinds.size(), (Time.get_ticks_usec() - t0) / 1000.0 / n, peak / 1000.0])
	ok("the tanks are gone", d._soon.is_empty()); ok("the timber burns on where it fell", logs.all(func(h: HouseDamage.House) -> bool: return h.burnt > 1.0 and h.lit.size() == 4))
	for h: HouseDamage.House in logs: for f in h.lit: f.until = 0.0
	for i in 3000: d.update(0.04)
	ok("fires and embers go out", d.pools.is_empty() and d.burning.is_empty() and logs.all(func(h: HouseDamage.House) -> bool: return h.ember == 0.0))
	await process_frame; await process_frame
	ok("only the walls are left", d.get_child_count() <= many + 1, "%d, before %d" % [d.get_child_count(), many])
	fx.event(_down(first, 8.0, [])); ok("a ruin does not fall again", d.falls.is_empty())
	# from a saved game: at once, without noise, and the same places each time
	var rest: Array = land.info.houses.filter(func(h: Array) -> bool: return not (v._house_at.get(int(h[0]), []) as Array).is_empty()).slice(0, 2); var fires := fx.fires.size()
	fx.event(_hurt(rest[0], 0.5, [], true)); fx.event(_down(rest[1], 8.0, [], true))
	ok("a saved wound is there at once", d.hurt[int(rest[0][0])].holes.size() > 0); ok("a saved ruin too, without a fall", d.falls.is_empty())
	d.throw(fx.eye, Vector3.RIGHT, 1000, 9.0, 1.0); ok("splinters have an upper number", d._flying == HouseDamage.SHARDS); for i in 1000: d.update(0.033)
	ok("and are gone in the end", d._flying == 0)
	print("ALL GOOD" if bad == 0 else "FAILED %d" % bad); g._quit()
