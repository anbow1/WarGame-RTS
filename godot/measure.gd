class_name Measure extends Node
## Measures how smooth the game is on this computer: one battle, four views, every level of the picture.
## Then what each part of the best level costs. Takes about a minute. Says which level suits it, and writes the account to user://pomiar.txt.

const SETTLE := 0.7
const TIME := 1.1
## the views: name, distance, tilt; the first two look at own troops, then a town, then the whole field
const VIEWS := [["wojsko z bliska", 40.0, -0.4], ["bój", 140.0, 0.0], ["miasteczko", 110.0, -0.3], ["z góry", 900.0, 0.0]]
## the level must hold this many frames a second on the average, and this many in the worst view
const GOOD := 60.0
const LEAST := 40.0

var game: Node3D
## called with the rows of the account and the level that suits, 1..4
signal done(rows: Array, best: int)
var _was := {}
## shorter in tests
var haste := 1.0

func run() -> void:
	var level := Settings.quality; var own := Settings.picture; var v := get_viewport().get_viewport_rid(); var rows := []
	game.camera.edge_scroll = false; RenderingServer.viewport_set_measure_render_time(v, true)
	for q in range(1, Settings.LEVELS.size() + 1):
		game.quality(Settings.LEVELS[q - 1]); Engine.max_fps = 0
		if DisplayServer.get_name() != "headless": DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)
		var row := {"level": q, "views": [], "fps": 0.0, "worst": 1e9, "low": 1e9}
		for i in VIEWS.size():
			_look(i); game.hud.measuring("Pomiar płynności: jakość %s, %s" % [Settings.LEVEL_NAMES[q], VIEWS[i][0]]); await _wait(SETTLE)
			var t := await _count(v); row.views.append(t); row.worst = minf(row.worst, t.fps); row.low = minf(row.low, t.low)
		# the average of times, not of speeds: a slow view weighs more
		var sum := 0.0
		for t: Dictionary in row.views: sum += 1.0 / t.fps
		row.fps = row.views.size() / sum; rows.append(row); print(line(row))
	await _parts(v); RenderingServer.viewport_set_measure_render_time(v, false); Settings.quality = level; Settings.picture = own; game.hud.measuring("")
	var best := 1
	for r: Dictionary in rows: if r.fps >= GOOD and r.worst >= LEAST: best = r.level
	_write(rows, best); done.emit(rows, best)

## How much time the card wins when one thing of the best level is taken a step down.
var costs := PackedStringArray()
func _parts(v: RID) -> void:
	var best: Dictionary = Settings.LEVELS[-1]; game.quality(best); _look(0); await _wait(SETTLE); var full := await _count(v)
	for o: Array in Settings.OPTIONS:
		var at: int = o[2].find_custom(func(q: Array) -> bool: return q[1] == best[o[0]])
		if at < 1: continue
		var p := best.duplicate(); p[o[0]] = o[2][at - 1][1]; game.quality(p); game.hud.measuring("Pomiar płynności: ultra, co ile kosztuje: %s" % o[1]); await _wait(SETTLE)
		var t := await _count(v); costs.append("    %s, %s zamiast %s: karta %.1f ms mniej (%.0f kl/s zamiast %.0f)" % [o[1], o[2][at - 1][0], o[2][at][0], full.card - t.card, t.fps, full.fps])

func _look(i: int) -> void:
	var at := Vector3.ZERO
	if i == 2: at = _town()
	if i != 2: at = game.first_place()
	game.camera.look_at_place(at, VIEWS[i][1]); game.camera.tilt = VIEWS[i][2]; game.camera.yaw = 0.9
## The biggest place on the map.
func _town() -> Vector3:
	var best := Vector3.ZERO; var most := 0.0
	for s: Dictionary in game.land.info.settlements: if s.r > most: most = s.r; best = Vector3(s.x, 0, s.z)
	return best
func _wait(s: float) -> void: await get_tree().create_timer(s * haste).timeout

func _count(v: RID) -> Dictionary:
	var times := PackedFloat64Array(); var card := 0.0; var drawing := 0.0; var last := Time.get_ticks_usec(); var end := last + int(TIME * haste * 1e6)
	while last < end or times.size() < 3:
		await get_tree().process_frame
		var now := Time.get_ticks_usec(); times.append((now - last) / 1e6); last = now; card += RenderingServer.viewport_get_measured_render_time_gpu(v); drawing += RenderingServer.viewport_get_measured_render_time_cpu(v)
	var n := times.size(); var sum := 0.0
	for t in times: sum += t
	times.sort(); return {"fps": n / sum, "low": 1.0 / times[mini(n - 1, int(n * 0.98))], "card": card / n, "drawing": drawing / n, "calls": Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME), "tris": Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME) / 1e6}

static func line(r: Dictionary) -> String: return "%s: średnio %d kl/s, najgorszy widok %d, chwilami %d" % [Settings.LEVEL_NAMES[r.level], r.fps, r.worst, r.low]

func _write(rows: Array, best: int) -> void:
	var out := PackedStringArray(["Żelazna Kurtyna, pomiar płynności " + Time.get_datetime_string_from_system(false, true),
		"Karta: %s (%s)" % [RenderingServer.get_video_adapter_name(), RenderingServer.get_video_adapter_api_version()], "Procesor: %s, wątków: %d" % [OS.get_processor_name(), OS.get_processor_count()], "System: %s %s" % [OS.get_name(), OS.get_version()],
		"Okno: %d x %d, jednostek: %d" % [get_window().size.x, get_window().size.y, game.battle.unit_ids().size()], ""])
	for r: Dictionary in rows:
		out.append(line(r))
		for i in VIEWS.size(): var t: Dictionary = r.views[i]; out.append("    %s: %.0f kl/s, najwolniejsze %.0f, karta %.1f ms, przygotowanie %.1f ms, rysowań %d, trójkątów %.1f mln" % [VIEWS[i][0], t.fps, t.low, t.card, t.drawing, t.calls, t.tris])
	out.append("\nCo kosztuje ultra (%s):" % VIEWS[0][0]); out.append_array(costs)
	out.append("\nPolecana jakość: " + Settings.LEVEL_NAMES[best]); text = "\n".join(out)
	if Settings.testing: return
	var f := FileAccess.open(FILE, FileAccess.WRITE)
	if f: f.store_string(text); f.close()
const FILE := "user://pomiar.txt"
var text := ""
