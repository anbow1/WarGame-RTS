extends SceneTree
## What stands along the roads, on one map: nothing on a road or in the water (houses: tests/rts-roadside.test.ts); the wires
## hang between poles; a pole knocked over tears its wires, a pylon stands.
##   godot --headless --path godot --script res://tests/roadside.gd -- start=pl,ru,42
var g: Node3D
var bad := 0
func ok(what: String, good: bool, more := "") -> void:
	print("ok   " if good else "FAIL ", what, " ", more); if not good: bad += 1
func _initialize() -> void: _run()
func _points(r: Roadside) -> int:
	var n := 0
	for k: Vector3i in r._cells: var m: Mesh = r._cells[k][0].mesh; if m: n += m.surface_get_array_len(0)
	return n
func _run() -> void:
	g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); await process_frame
	while not g.battle.ready_to_draw() or g.land == null: await process_frame
	var land: Land = g.land; var r: Roadside = land.roadside; var v: Village = land.village; var many := {}; var road := INF; var dry := INF; var close := ""
	for i in r.things.size() / 5:
		var n := r.name_of(i); var p := r.at(i); many[n] = many.get(n, 0) + 1
		var d := INF
		for way: Array in land.info.roads: for k in range(1, way.size()): d = minf(d, Geometry2D.get_closest_point_to_segment(Vector2(p.x, p.z), Vector2(way[k - 1][0], way[k - 1][1]), Vector2(way[k][0], way[k][1])).distance_to(Vector2(p.x, p.z)))
		if d < road: road = d; close = n
		dry = minf(dry, land.height(p.x, p.z) - land.water_level())
	ok("every kind of thing is somewhere", many.size() >= r.models.size() - 2, str(many))
	ok("nothing stands on a road", road > 3.6, "%.1f m, %s" % [road, close]); ok("nothing stands in the water", dry > 0.2, "%.1f m" % dry)
	var longest := 0.0; var low := INF
	for s: Array in r.spans:
		var a := r.at(s[0]); var b := r.at(s[1]); if s[2] == "pole": longest = maxf(longest, a.distance_to(b))
		var h: Array = Roadside.HOOKS[r.name_of(s[0])][4 if s[2] == "pole" else 0]; var l := a.distance_to(b); var sag: float = l * (0.026 if s[2] == "pylon" else 0.018); var m := (a + b) / 2
		low = minf(low, (a.y + b.y) / 2 + float(h[1]) - sag - land.height(m.x, m.z))
	ok("many spans of wire, none too long", r.spans.size() > 150 and longest <= 105.0, "%d, the longest %.0f m" % [r.spans.size(), longest]); ok("a tank passes under every wire", low > 3.5, "%.1f m" % low)
	# a pole in the middle of its line
	var pole := -1
	for i: int in r._by_thing: if r.name_of(i) == "pole" and r._by_thing[i].size() == 2 and r._by_thing[i].all(func(s: int) -> bool: return not r._down.has(r.spans[s][0]) and not r._down.has(r.spans[s][1])): pole = i; break
	var before := _points(r); var p := r.at(pole); v.blast(p.x + 1.0, p.z, -1.0); r.update()
	ok("a vehicle knocks a pole over", r._down.has(pole) and v._prop_at[pole + r._first].is_empty()); ok("and its wires come down", _points(r) != before, "%d, %d" % [before, _points(r)])
	var tower := -1
	for i in r.things.size() / 5: if r.name_of(i) == "pylon": tower = i; break
	p = r.at(tower); v.blast(p.x, p.z, 12.0); ok("a pylon stands", not r._down.has(tower))
	print("ALL GOOD" if bad == 0 else "FAILED %d" % bad); g._quit()
