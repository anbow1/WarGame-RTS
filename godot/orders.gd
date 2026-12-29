class_name OrdersPanel extends PanelContainer
## The chosen units in words, and the orders they can carry out.

var game: Node3D
var hand: Commander
var buttons := {}
var _title: Label
var _small: Label
var _lines: GridContainer
var _row: HFlowContainer
var _shown := ""

func _ready() -> void:
	var v := Look.box(true, 4); add_child(v); _title = Look.label("", 15); _title.clip_text = true; v.add_child(_title); _small = Look.label("", 12, Look.SOFT); _small.clip_text = true; v.add_child(_small)
	_lines = GridContainer.new(); _lines.columns = 2; _lines.add_theme_constant_override("h_separation", 22); _lines.add_theme_constant_override("v_separation", 1); v.add_child(_lines)
	_row = HFlowContainer.new(); _row.add_theme_constant_override("h_separation", 4); _row.add_theme_constant_override("v_separation", 4); v.add_child(_row)
	for o: String in Commander.ORDERS:
		var d: Array = Commander.ORDERS[o]; var b := Look.button("%s  %s" % [d[0], d[1]], func() -> void: hand.order(o), o, "%s [%s]" % [d[3], d[1]]); b.toggle_mode = true; b.add_theme_font_size_override("font_size", 12); b.visible = false; buttons[o] = b; _row.add_child(b)

func update() -> void:
	var c := hand.chosen(); visible = not hand.selected.is_empty() or (hand.looked >= 0 and not c.is_empty())
	if not visible or c.is_empty() or c.detail == null: return
	var text := JSON.stringify([c.detail, c.orders])
	if text != _shown:
		_shown = text; _title.text = c.detail.title; _small.text = c.detail.small; _small.visible = c.detail.small != ""
		for l in _lines.get_children(): l.queue_free()
		for l: String in c.detail.lines: _lines.add_child(Look.label(Look.plain(l), 12, Color("d0d8c0")))
		for o: String in buttons: buttons[o].visible = o in c.orders
	_name("smoke", "Dym (%d)" % int(c.smoke)); _name("smoke-auto", "Dym auto: %s" % _on(c.autoSmoke)); _name("jam", "Zakłócanie: %s" % _on(c.jam)); _name("mine", "Miny (%d)" % int(c.mines)); _name("dig", "Okop (%d)" % int(c.works)); _name("pace", "Bieg" if hand.run else "Marsz")
	_name("hold", "Wznów ogień" if c.hold else "Wstrzymaj ogień"); buttons.hold.icon = Look.icon("free" if c.hold else "hold")
	for o: String in buttons: (buttons[o] as Button).set_pressed_no_signal((hand.mode != "" and Commander.ORDERS[o][2] == hand.mode) or (o == "hold" and c.hold) or (o == "pace" and hand.run) or o == c.shape or (o == "jam" and c.jam) or (o == "smoke-auto" and c.autoSmoke))

func _on(x: bool) -> String: return "wł." if x else "wył."
func _name(o: String, text: String) -> void: Look.say(buttons[o], "%s  %s" % [text, Commander.ORDERS[o][1]])
