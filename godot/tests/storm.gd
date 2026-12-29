extends SceneTree
## Thunder is heard and seen, fires and flares light the night:
##   godot --headless --path godot --script res://tests/storm.gd -- start=pl,ru,42,meeting,storm|night
var g: Node3D
var bad := 0
func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()
func check(what: String, ok: bool) -> void:
	print(("ok    " if ok else "FAIL  ") + what)
	if not ok: bad += 1
func until(f: Callable, seconds := 12.0) -> bool:
	var end := Time.get_ticks_msec() + int(seconds * 1000)
	while Time.get_ticks_msec() < end:
		if f.call(): return true
		await process_frame
	return false
func _run() -> void:
	check("battle starts", await until(func() -> bool: return g.weather != null and g.battle.ready_to_draw() and g.battle.clock > 1.0, 40))
	var w: Weather = g.weather
	if w.night():
		var fx: Effects = g.effects; var at: Vector3 = g.camera.target; fx.flares.append({"at": at + Vector3(0, 90, 0), "until": fx.smoke.clock + 20.0, "sink": 0.0, "low": 0.0, "debt": 0.0})
		for i in 20: var f := Effects.Fire.new(); f.at = at + Vector3(i * 9, 0, 0); f.until = fx.smoke.clock + 40.0; f.big = true; fx.fires.append(f)
		check("a flare shines", await until(func() -> bool: return w._flares.any(func(l: Light3D) -> bool: return l.visible and l.light_energy > 0.5), 3))
		check("the nearest fires shine, not all", w._lamps.all(func(l: Light3D) -> bool: return l.visible) and w._lamps.size() < 20)
	else:
		w._thunder = 0.1; check("lightning", await until(func() -> bool: return w.sun.light_energy > w._sun_power * 1.05, 3)); check("and thunder after it", await until(func() -> bool: return int(g.sounds.played.get("thunder", 0)) == 1, 9))
		check("the light calms down", await until(func() -> bool: return absf(w.sun.light_energy - w._sun_power) < 0.01, 5)); check("the next one is far off", w._thunder > 20.0)
	print("ALL GOOD" if bad == 0 else "FAILED: %d" % bad); g.rules.stop(); quit(1 if bad else 0)
