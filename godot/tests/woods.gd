extends SceneTree
## The trees round the camera are chosen again and again while it moves and turns: is every tree that stands in the
## picture among the chosen, once, and what does the choosing cost?
##   godot --headless --path godot --script res://tests/woods.gd -- start=pl,ru,42 [quality=4]
var g: Node3D
var bad := 0
func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()
func check(what: String, good: bool) -> void: print(("ok    " if good else "FAIL  ") + what); if not good: bad += 1

func _run() -> void:
	while not (g.battle.ready_to_draw() and g.camera != null and g.battle.clock > 1.0): await process_frame
	var f: Forest = g.land.forest; var c: Camera3D = g.camera; g.set_process(false); g.quality(Settings.LEVELS[int(g._args.get("quality", "4")) - 1])
	# every tree and bush of the map
	var all := {}
	for b: Array in f._blocks.values(): for e: Array in b: for i in e[1].size():
		var d: PackedFloat32Array = e[2][i]; var n: String = f._names[e[1][i]]
		if not all.has(n): all[n] = PackedVector3Array()
		for k in range(0, d.size(), 16): all[n].append(Vector3(d[k + 3], d[k + 7], d[k + 11]))
	var many := 0; for n: String in all: many += all[n].size()
	check("trees and bushes on the map: %d" % many, many > 10000)
	# along the edge of a wood and up over it, turning on the way
	var start := Vector3.ZERO
	for i in 40000:
		var x := -3000.0 + (i % 200) * 30.0; var z := -3000.0 + (i / 200) * 30.0
		if f.wood(x, z) > 0.9 and f.wood(x + 60, z) > 0.9 and f.wood(x - 30, z) == 0.0: start = Vector3(x - 20, g.land.height(x - 20, z) + 3.0, z); break
	var worst := 0.0; var sum := 0.0; var times := 0; var missing := 0; var twice := 0; var seen := 0; var steps := 240
	for i in steps:
		var t := i / 60.0; var eye := start + Vector3(-t * 12.0, maxf(0.0, t - 2.0) * 60.0, t * 14.0); c.fov = 60.0 if i < 150 else 20.0; c.look_at_from_position(eye, eye + Vector3(cos(t * 1.4), -0.1 - t * 0.12, sin(t * 1.4)))
		var from := Time.get_ticks_usec(); f.follow(eye, eye.y - g.land.height(eye.x, eye.z)); var ms := (Time.get_ticks_usec() - from) / 1000.0
		if i > 30: sum += ms; worst = maxf(worst, ms); times += 1
		if i % 40 != 39: continue
		for l in 3:
			var crowd: Forest.Crowd = f._crowds[l]
			for n: String in all:
				var k := f._names.find(n); var band := crowd.bands[k]; var node := crowd.nodes[k]; var there := {}
				if node and node.visible:
					var d := node.multimesh.buffer
					for j in node.multimesh.visible_instance_count: var p := Vector3(d[j * 16 + 3], d[j * 16 + 7], d[j * 16 + 11]); twice += int(there.has(p)); there[p] = true
				for p: Vector3 in all[n]:
					var far := p.distance_to(eye) / f.szczegol
					if far < band.x * 0.94 or far > band.y * 1.06 or not (c.is_position_in_frustum(p) or c.is_position_in_frustum(p + Vector3.UP * 9.0)): continue
					seen += 1; if not there.has(p): missing += 1
	check("trees in the picture %d, not chosen %d, chosen twice %d" % [seen, missing, twice], seen > 500 and missing == 0 and twice == 0)
	print("choosing: %.2f ms a frame, at the most %.2f" % [sum / times, worst]); check("cheap enough", sum / times < 2.5)
	print("ALL GOOD" if bad == 0 else "FAILED: %d" % bad); g.rules.stop(); quit(1 if bad else 0)
