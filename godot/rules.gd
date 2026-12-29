class_name Rules extends Node
## The game's rules: a separate program without a window (src/rts/most/server.ts), started here and
## spoken to through its standard input and output. The messages are described in src/rts/most/protocol.ts.

signal hello(info: Dictionary)
signal map_came(header: Dictionary, data: PackedByteArray)
signal cards_came(cards: Array)
signal state_came(state: PackedFloat32Array)
signal events_came(events: Array)
signal panel_came(panel: Dictionary)
signal mark_came(mark: Dictionary)
signal mix_came(mix: Dictionary)
signal chosen_came(chosen: Dictionary)
signal aim_came(aim: Dictionary)
signal works_came(works: Dictionary)
signal screen_came(screen: Dictionary)
signal begin_came(begin: Dictionary)
## null after the last lesson
signal lesson_came(lesson: Variant)
## the machine steered by hand as its crew sees it; null when it is given back or lost
signal crew_came(crew: Variant)
## The program is gone or stopped on an error; the battle cannot go on.
signal failed(text: String)

const PROTOCOL := 8
enum Msg { HELLO = 1, MAP, STATE, EVENTS, CARDS, PANEL, MARK, ERROR, MIX, CHOSEN, AIM, WORKS, SCREEN, BEGIN, LESSON, CREW }

var _pipe: Dictionary = {}
var _thread := Thread.new()
var _lock := Mutex.new()
var _inbox: Array = []
var _closing := false
var _count := 0
## where saved games are kept
var saves := ProjectSettings.globalize_path("user://zapisy")

## Starts the program; false when it is missing.
func start(path := "") -> bool:
	if path == "": path = program_path()
	if not FileAccess.file_exists(path): return false
	_pipe = OS.execute_with_pipe(path, PackedStringArray([saves]))
	if _pipe.is_empty(): return false
	_thread.start(_listen)
	return true

## Next to the exported game, or in the project while working on it.
static func program_path() -> String:
	var file := "zasady.exe" if OS.get_name() == "Windows" else "zasady"
	var beside := OS.get_executable_path().get_base_dir().path_join(file)
	return beside if FileAccess.file_exists(beside) else ProjectSettings.globalize_path("res://rules/" + file)

## Sends a command and returns its number; states carry the number of the last one obeyed.
func send(command: Dictionary) -> int:
	if _pipe.is_empty() or _closing: return 0
	_count += 1
	command["n"] = _count
	var io: FileAccess = _pipe["stdio"]
	io.store_string(JSON.stringify(command) + "\n")
	io.flush()
	return _count

func stop() -> void:
	if _pipe.is_empty() or _closing: return
	send({"k": "quit"})
	_closing = true
	var pid: int = _pipe["pid"]
	var until := Time.get_ticks_msec() + 1500
	# the listener ends when the program does
	while _thread.is_alive() and Time.get_ticks_msec() < until: OS.delay_msec(5)
	if _thread.is_alive(): OS.kill(pid)
	_thread.wait_to_finish()
	_pipe = {}

func _exit_tree() -> void: stop()

# in its own thread: reading waits for the next message
func _listen() -> void:
	var io: FileAccess = _pipe["stdio"]
	while true:
		var head := _take(io, 5)
		if head.size() < 5: break
		var size := head.decode_u32(0)
		var body := _take(io, size)
		if body.size() < size: break
		_lock.lock()
		_inbox.append([head[4], body])
		_lock.unlock()
	_lock.lock()
	_inbox.append([0, PackedByteArray()])
	_lock.unlock()

# A pipe hands over what it has at the moment: the map, tens of megabytes, comes in many pieces.
func _take(io: FileAccess, size: int) -> PackedByteArray:
	var out := io.get_buffer(size)
	while out.size() < size:
		var more := io.get_buffer(size - out.size())
		if more.is_empty(): break
		out.append_array(more)
	return out

func _process(_dt: float) -> void:
	_lock.lock()
	var messages := _inbox
	_inbox = []
	_lock.unlock()
	for m: Array in messages:
		var body: PackedByteArray = m[1]
		match int(m[0]):
			Msg.HELLO:
				var info: Dictionary = _json(body)
				if int(info.protocol) != PROTOCOL: failed.emit("Program zasad jest z innej wersji gry.")
				else: hello.emit(info)
			Msg.MAP:
				var n := body.decode_u32(0)
				map_came.emit(_json(body.slice(4, 4 + n)), body.slice(4 + n))
			Msg.STATE: state_came.emit(body.to_float32_array())
			Msg.EVENTS: events_came.emit(_json(body))
			Msg.CARDS: cards_came.emit(_json(body))
			Msg.PANEL: panel_came.emit(_json(body))
			Msg.MARK: mark_came.emit(_json(body))
			Msg.MIX: mix_came.emit(_json(body))
			Msg.CHOSEN: chosen_came.emit(_json(body))
			Msg.AIM: aim_came.emit(_json(body))
			Msg.WORKS: works_came.emit(_json(body))
			Msg.SCREEN: screen_came.emit(_json(body))
			Msg.BEGIN: begin_came.emit(_json(body))
			Msg.LESSON: lesson_came.emit(_json(body))
			Msg.CREW: crew_came.emit(_json(body))
			Msg.ERROR: failed.emit("Błąd w zasadach gry:\n" + str(_json(body).text))
			0:
				if not _closing: failed.emit("Program zasad przestał działać.")

func _json(body: PackedByteArray) -> Variant: return JSON.parse_string(body.get_string_from_utf8())
