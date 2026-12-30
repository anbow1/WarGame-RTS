extends SceneTree
## The settings of the picture: every level and every single thing takes hold, they are kept, and the measurement of
## smoothness goes through and proposes a level.
##   godot --headless --path godot --script res://tests/settings.gd -- haste=0.1 saves=/tmp/empty/folder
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
func buttons(text: String) -> Array: return g.find_children("*", "Button", true, false).filter(func(b: Button) -> bool: return b.is_visible_in_tree() and b.text.begins_with(text))
func options() -> Array: return g.find_children("*", "OptionButton", true, false).filter(func(b: Button) -> bool: return b.is_visible_in_tree())
func put(o: OptionButton, i: int) -> void: o.select(i); o.item_selected.emit(i)

func _run() -> void:
	check("the first screen", await until(func() -> bool: return g.menu != null and not g.menu.home.is_empty())); g.menu.show_page("settings"); await process_frame
	var o: Array = options(); check("everything can be chosen", o.size() == 19); put(o[0], 3); check("ultra", Settings.quality == 4 and Settings.picture == Settings.LEVELS[3] and o[3].text == "ultra")
	put(o[8], 0); check("less grass makes a mixture of one's own", Settings.quality == 0 and Settings.picture.grass == 0 and o[0].text == "własna"); put(o[8], 4); check("and back again it is ultra", Settings.quality == 4 and o[0].text.begins_with("ultra"))
	# kept in the file
	var had := FileAccess.get_file_as_bytes(Settings.FILE) if FileAccess.file_exists(Settings.FILE) else PackedByteArray(); Settings.testing = false; Settings.change("shadows", 0); Settings.limit = 120; Settings.sync = false; Settings.write(); Settings.level(1); Settings.limit = 0; Settings.sync = true; Settings.read()
	check("the mixture is kept", Settings.quality == 0 and Settings.picture.shadows == 0 and Settings.picture.light == 4 and Settings.limit == 120 and not Settings.sync)
	Settings.level(3); Settings.write(); Settings.level(1); Settings.read(); check("a level is kept", Settings.quality == 3 and Settings.picture == Settings.LEVELS[2]); Settings.testing = true
	if had.is_empty(): DirAccess.remove_absolute(ProjectSettings.globalize_path(Settings.FILE))
	else: var f := FileAccess.open(Settings.FILE, FileAccess.WRITE); f.store_buffer(had); f.close()
	Settings.level(2); buttons("Zmierz")[0].pressed.emit(); check("the measurement begins", await until(func() -> bool: return g.hud != null and g.hud._measuring != null, 30))
	check("and ends with an account", await until(func() -> bool: return g.measure.text != "" and not buttons("Ustaw").is_empty(), 60)); print(g.measure.text); check("nothing was changed by it", Settings.quality == 2)
	check("four levels", g.measure.text.count(": średnio ") == 4); g.hud.measuring("")
	# each thing by itself, in the battle
	var v := g.get_viewport()
	for q in range(1, 5): Settings.level(q); g.apply(); await process_frame; check("level %d" % q, is_equal_approx(v.scaling_3d_scale, Settings.picture.scale) and g.weather.sky.sdfgi_enabled == (q >= 3) and g.weather.sun.shadow_enabled)
	for q: Array in Settings.OPTIONS: for w: Array in q[2]: Settings.change(q[0], w[1]); g.apply(); await process_frame
	Settings.level(2); Settings.change("shadows", 0); Settings.change("grass", 0); Settings.change("light", 0); g.apply(); await process_frame; check("without shadows, grass and reflected light", not g.weather.sun.shadow_enabled and g.land.grass._tiles.is_empty() and not g.weather.sky.ssao_enabled)
	print("ALL GOOD" if bad == 0 else "FAILED: %d" % bad); g.rules.stop(); quit(1 if bad else 0)
