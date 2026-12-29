class_name Sounds extends Node
## What the fight sounds like. Which recording belongs to what, how loud it is and how far it carries comes
## from the rules' program (src/rts/render/soundBank.ts); here it is played: late and dull with distance,
## from its own side, with engines, rotors, fires and wind round the camera, and the radio.

const SPEED := 343.0
const VOICES := 32
## what the air leaves of a sound: how high it still reaches (Hz), a bus for each step
const AIR := [20000.0, 9000.0, 5000.0, 2800.0, 1600.0, 850.0]
const RATE := 22050
const ACK_GAP := 1.6

var rules: Rules
## loudness and speed of the steady sounds, from the rules
var mix := {}
## recordings started, by kind, for the tests
var played := {}
var _info := {}
var _quiet := false
var _songs := {}
var _pool: Array[AudioStreamPlayer3D] = []
var _coming: Array = []
var _loops := {}
var _last := {}
var _ear := Vector3.ZERO # over the ground looked at; y is the height over it
var _told := 0.0
var _still := false
var _whistle: AudioStreamWAV
var _buzz: AudioStreamPlayer
var _radio: AudioStreamPlayer
var _voice: AudioStreamPlayer
var _hisses := {}
var _radio_free := 0.0
var _ack_at := -10.0
var _now := 0.0

func setup(info: Dictionary, quiet: bool) -> void:
	_info = info; _quiet = quiet; _buses()
	for i in VOICES: var a := AudioStreamPlayer3D.new(); a.attenuation_model = AudioStreamPlayer3D.ATTENUATION_DISABLED; a.attenuation_filter_cutoff_hz = 20500; a.panning_strength = 0.8; add_child(a); _pool.append(a)
	for list: Array in info.shots.values(): for n: String in list: _songs[n] = load("res://sounds/%s.mp3" % n)
	for n: String in info.loops: _songs[n] = load("res://sounds/%s.mp3" % n)
	_whistle = _wave(2.3, func(t: float) -> float: return sin(TAU * 1500.0 * 2.1 / log(380.0 / 1500.0) * (pow(380.0 / 1500.0, minf(t, 2.1) / 2.1) - 1.0)) * (t / 1.2 if t < 1.2 else pow(0.001, (t - 1.2) / 1.1)))
	# a buzz of two blades, 0.5 s that go round without a seam
	_buzz = AudioStreamPlayer.new(); var hum := _wave(0.5, func(t: float) -> float: return (fposmod(t * 210.0, 1.0) - 0.5) * 0.5 + (fposmod(t * 214.0, 1.0) - 0.5) * 0.5); hum.loop_mode = AudioStreamWAV.LOOP_FORWARD; hum.loop_end = RATE / 2; _buzz.stream = hum; _buzz.bus = "Air3"; _buzz.volume_db = -80; add_child(_buzz)
	_radio = AudioStreamPlayer.new(); _radio.bus = "Radio"; add_child(_radio); _voice = AudioStreamPlayer.new(); _voice.bus = "Radio"; add_child(_voice)

# The way from a sound to the ear; made once, kept when the battle is started anew.
func _buses() -> void:
	if AudioServer.get_bus_index("Air0") >= 0: return
	for i in AIR.size() + 1:
		var n := AudioServer.bus_count; AudioServer.add_bus(n); AudioServer.set_bus_name(n, "Air%d" % i if i < AIR.size() else "Radio"); AudioServer.set_bus_send(n, "Master")
		if i > 0 and i < AIR.size(): var f := AudioEffectLowPassFilter.new(); f.cutoff_hz = AIR[i]; f.resonance = 0.4; AudioServer.add_bus_effect(n, f)
	var c := AudioEffectCompressor.new(); c.threshold = -16; c.ratio = 5; c.attack_us = 4000; c.release_ms = 220; c.gain = 2; AudioServer.add_bus_effect(0, c); AudioServer.add_bus_effect(0, AudioEffectHardLimiter.new()); loudness(Settings.volume)

func loudness(v: float) -> void: AudioServer.set_bus_volume_db(0, linear_to_db(maxf(v, 0.0001))); AudioServer.set_bus_mute(0, v <= 0.0)

func _wave(seconds: float, f: Callable) -> AudioStreamWAV:
	var n := int(seconds * RATE); var b := PackedByteArray(); b.resize(n * 2)
	for i in n: b.encode_s16(i * 2, int(clampf(f.call(float(i) / RATE), -1, 1) * 32000))
	var w := AudioStreamWAV.new(); w.format = AudioStreamWAV.FORMAT_16_BITS; w.mix_rate = RATE; w.data = b; return w

func _gain(d: float, carry: float) -> float: return minf(1.0, 220.0 / maxf(60.0, d)) * exp(-maxf(0.0, d - 220.0) / carry)
func _bus(d: float) -> String:
	var hz := maxf(500.0, 18000.0 / (1.0 + pow(d / 420.0, 1.3))); var i := 0
	while i < AIR.size() - 1 and AIR[i + 1] > hz * 0.8: i += 1
	return "Air%d" % i

func event(e: Dictionary) -> void:
	if e.t == "incoming": _fall(e)
	for c: Array in e.get("cues", []): _cue(c, e, e.t == "jet")

func _cue(c: Array, e: Dictionary, at_once: bool) -> void:
	var g: Dictionary = _info.groups[c[0]]; var at := Vector3(e.x, 0, e.z); var d := Vector3(e.x - _ear.x, _ear.y, e.z - _ear.z).length(); var loud: float = _gain(d, g.carry) * g.gain * c[1]
	if loud < 0.012: return
	var names: Array = _info.shots[c[0]]; var wait := 0.0 if at_once else minf(4.0, d / SPEED); var n: String = names.pick_random()
	# the same recording never starts twice at once
	if absf(_now + wait - _last.get(n, -9.0)) < 0.03:
		n = names[(names.find(n) + 1) % names.size()]
		if absf(_now + wait - _last.get(n, -9.0)) < 0.03: return
	_last[n] = _now + wait; played[c[0]] = int(played.get(c[0], 0)) + 1
	_coming.append([_now + wait, _songs[n], at, loud, c[2] * randf_range(1.0 - g.vary, 1.0 + g.vary), _bus(d), int(g.rank)])

func thunder(loud: float) -> void:
	played["thunder"] = int(played.get("thunder", 0)) + 1; var side := Vector3(randf_range(-1, 1), 0, randf_range(-1, 1)).normalized() * 300.0
	_coming.append([_now, _songs[_info.shots.thunder.pick_random()], _ear * Vector3(1, 0, 1) + side, _info.groups.thunder.gain * loud * randf_range(0.6, 1.0), randf_range(0.85, 1.05), "Air2", 3])

## The falling whistle of a shell in its last two seconds.
func _fall(e: Dictionary) -> void:
	var d := Vector3(e.x - _ear.x, _ear.y, e.z - _ear.z).length(); var loud: float = minf(1.0, 220.0 / maxf(60.0, d)) * 0.18 * e.size
	if loud < 0.02: return
	played["whistle"] = int(played.get("whistle", 0)) + 1; _coming.append([_now + minf(4.0, d / SPEED), _whistle, Vector3(e.x, 0, e.z), loud, randf_range(0.93, 1.13), "Air0", 1])

func listen(camera: RtsCamera, land: Land, still: bool, dt: float) -> void:
	_now += dt; _still = still; var t := camera.target; _ear = Vector3(t.x, maxf(0.0, camera.global_position.y - land.height(t.x, t.z)), t.z); _told -= dt
	if _told <= 0.0 and rules: _told = 0.2; rules.send({"k": "ear", "x": _ear.x, "z": _ear.z, "h": _ear.y})
	if _quiet: _coming.clear(); return
	var later := []
	for s: Array in _coming:
		if s[0] > _now: later.append(s)
		else: _start(s)
	_coming = later; _steady(dt); _drones(camera, dt)

func _start(s: Array) -> void:
	var free: AudioStreamPlayer3D = null; var busy := 0
	for a in _pool:
		if a.playing: busy += 1
		else: free = a
	# small sounds give way when much is going on
	if free == null or busy >= VOICES - (4 - int(s[6])) * 4: return
	free.stream = s[1]; free.position = s[2]; free.volume_db = linear_to_db(s[3]); free.pitch_scale = s[4]; free.bus = s[5]; free.play()

# A loop file repeats a little of itself at both ends: near its end the next round fades in over the last one.
func _steady(dt: float) -> void:
	for n: String in _info.loops:
		var m: Dictionary = mix.get(n, {"gain": 0.0, "rate": 1.0}); var want: float = 0.0 if _still and n not in ["rain", "wind", "birds", "crickets"] else m.gain
		if not _loops.has(n):
			if want < 0.01: continue
			var two := []
			for i in 2: var a := AudioStreamPlayer.new(); a.stream = _songs[n]; a.volume_db = -80; add_child(a); two.append(a)
			_loops[n] = {"two": two, "on": 0, "gain": 0.0, "rate": m.rate, "fade": 1.0}; two[0].play(_info.pad + randf() * (_songs[n].get_length() - 2.0 * _info.pad))
		var l: Dictionary = _loops[n]; l.gain += (want - l.gain) * (1.0 - exp(-dt / 0.25)); l.rate += (m.rate - l.rate) * (1.0 - exp(-dt / 0.5)); var now: AudioStreamPlayer = l.two[l.on]; var old: AudioStreamPlayer = l.two[1 - l.on]
		if want < 0.004 and l.gain < 0.004: for a: Node in l.two: a.queue_free()
		if want < 0.004 and l.gain < 0.004: _loops.erase(n); continue
		var body: float = _songs[n].get_length() - 2.0 * float(_info.pad)
		if not now.playing or now.get_playback_position() > body + float(_info.pad):
			var from := now.get_playback_position() - body if now.playing else float(_info.pad); old.play(maxf(0.0, from)); l.on = 1 - l.on; l.fade = 0.0; var q := now; now = old; old = q
		l.fade = minf(1.0, l.fade + dt / 0.1); now.volume_db = linear_to_db(maxf(1e-4, l.gain * l.fade)); old.volume_db = linear_to_db(maxf(1e-4, l.gain * (1.0 - l.fade))); now.pitch_scale = l.rate; old.pitch_scale = l.rate
		if l.fade >= 1.0 and old.playing: old.stop()

## A drone close to the camera buzzes.
func _drones(camera: RtsCamera, dt: float) -> void:
	var battle := rules.get_parent().get("battle") as Battle; var near := 240.0; var pitch := 1.0
	if battle and not _still:
		for id: int in battle.drone_ids():
			var i := battle.drone_info(id); var d := battle.drone_pos(id).distance_to(camera.global_position)
			if i.z == 0 and d < near: near = d; pitch = [1.0, 1.33, 0.6, 0.81][i.x]
	var loud := 0.06 * pow(1.0 - near / 240.0, 2.0)
	if loud <= 0.0001 and not _buzz.playing: return
	if not _buzz.playing: _buzz.play()
	_buzz.pitch_scale = lerpf(_buzz.pitch_scale, pitch, minf(1.0, dt / 0.08)); _buzz.volume_db = linear_to_db(maxf(1e-4, lerpf(db_to_linear(_buzz.volume_db), loud, minf(1.0, dt / 0.08))))
	if loud <= 0.0001 and _buzz.volume_db < -70.0: _buzz.stop()

# ---------------------------------------------------------------- radio
## A unit answers an order.
func answer(clips: Array) -> void:
	if _now - _ack_at < ACK_GAP: return
	_ack_at = _now; _say(clips, 0.6)
func report(clips: Array) -> void: _say(clips, 1.0)

func _say(clips: Array, loud: float) -> void:
	# several at once: only the first is heard
	if _quiet or Settings.radio in ["text", "off"] or _now < _radio_free: return
	played["radio"] = int(played.get("radio", 0)) + 1; var clip: AudioStream = load("res://sounds/%s.mp3" % clips.pick_random()) if not clips.is_empty() and Settings.radio == "voice" else null
	var long := clip.get_length() + 0.12 if clip else (0.18 if loud < 1.0 else 0.5); _radio_free = _now + long + 0.14; long = snappedf(long, 0.1)
	if not _hisses.has(long): _hisses[long] = _hiss(long)
	_radio.stream = _hisses[long]; _radio.volume_db = linear_to_db(loud); _radio.play()
	if clip: _voice.stream = clip; _voice.volume_db = linear_to_db(0.55 * loud); get_tree().create_timer(0.07).timeout.connect(_voice.play)

## Click of the key, narrow hiss, and the tail when it is released.
func _hiss(long: float) -> AudioStreamWAV:
	var s := {"a": 0.0, "b": 0.0}; var w := TAU * 1700.0 / RATE; var q := sin(w) / 1.8
	return _wave(long + 0.12, func(t: float) -> float:
		# a band round 1.7 kHz
		var x := randf_range(-1, 1); var y: float = (q * x + 2.0 * cos(w) * s.a - (1.0 - q) * s.b) / (1.0 + q); s.b = s.a; s.a = y
		var v := 0.29 * minf(1.0, t / 0.004) if t < 0.004 else (lerpf(0.29, 0.04, minf(1.0, (t - 0.004) / 0.046)) if t < long else 0.16 * pow(0.003, maxf(0.0, t - long - 0.008) / 0.1))
		return y * v * 2.2)
