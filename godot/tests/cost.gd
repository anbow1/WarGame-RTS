extends SceneTree
## What drawing the armies costs the game's own thread, in a battle that has gone on for a while:
##   godot --headless --path godot --script res://tests/cost.gd -- start=pl,ru,42 attack speed=4
var g: Node3D

func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()

func _run() -> void:
	while not (g.battle.ready_to_draw() and g.camera != null): await process_frame
	var end := Time.get_ticks_msec() + 30000; var most := [0.0, 0.0]; var sum := [0.0, 0.0]; var n := 0; var crowd := [0, 0]
	while Time.get_ticks_msec() < end:
		g._test_look(PackedStringArray(["infantry", "260", "0"]))
		for i in 5: await process_frame
		var t0 := Time.get_ticks_usec(); g.units.vehicles.update(0.0, g.camera)
		var t1 := Time.get_ticks_usec(); g.units.men.update(0.0, g.camera); var t2 := Time.get_ticks_usec(); n += 1
		for k in 2: var v: float = [t1 - t0, t2 - t1][k] / 1000.0; sum[k] += v; most[k] = maxf(most[k], v)
		var men := 0
		for a: Men.Army in g.units.men.armies: for c: int in a.count: men += c
		crowd = [maxi(crowd[0], g.units.vehicles.rides.size()), maxi(crowd[1], men)]
	print("at %d s: vehicles %.2f ms (most %.2f, %d of them), men %.2f ms (most %.2f, %d drawn)" % [g.battle.clock, sum[0] / n, most[0], crowd[0], sum[1] / n, most[1], crowd[1]]); g._quit()
