class_name ToolbarUi
extends PanelContainer
## The toolbar on the forearm: the laptop's commands and the selected dimension.

signal command(name: String)
signal dimension(id: String, prop: String, value: float)
signal fit_pressed
signal menu_pressed

const PIXELS := Vector2(1240, 550)
const COLUMNS := 9
const STEPS := [0.1, 1.0, 5.0, 10.0]

var _tabs := HBoxContainer.new()
var _pages := Control.new()
var _buttons := {}  # command name -> Array[Button]
var _enabled := {}
var _active := ""
var _sketching := false
var _feature := {}
var _index := 0
var _step := 1
var _name := Label.new()
var _value := Label.new()
var _step_button := Look.button("", 110)
var _dimension_buttons: Array[Button] = []


func _init() -> void:
	theme = Look.theme(24)
	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 10)
	add_child(column)
	_tabs.add_theme_constant_override("separation", 8)
	column.add_child(_tabs)
	_pages.custom_minimum_size = Vector2(0, 340)
	_pages.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(_pages)

	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 8)
	column.add_child(row)
	_name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_name.clip_text = true
	row.add_child(_name)
	_dimension_button(row, "Next", 100, func() -> void:
		_index += 1
		_show_dimension())
	_dimension_button(row, "−", 80, func() -> void: _change(-1.0))
	_value.custom_minimum_size = Vector2(170, 0)
	_value.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	row.add_child(_value)
	_dimension_button(row, "+", 80, func() -> void: _change(1.0))
	_step_button.pressed.connect(func() -> void:
		_step = (_step + 1) % STEPS.size()
		_show_dimension())
	row.add_child(_step_button)
	_show_dimension()


func _dimension_button(row: Container, text: String, width: float, action: Callable) -> void:
	var button := Look.button(text, width)
	button.pressed.connect(action)
	row.add_child(button)
	_dimension_buttons.append(button)


## Fills the toolbar with what the laptop offers.
func load_catalog(catalog: Dictionary) -> void:
	for old: Node in _tabs.get_children() + _pages.get_children():
		old.free()
	_buttons.clear()
	var group := ButtonGroup.new()
	for entry: Dictionary in catalog.groups:
		var grid := GridContainer.new()
		grid.columns = COLUMNS
		grid.add_theme_constant_override("h_separation", 8)
		grid.add_theme_constant_override("v_separation", 8)
		grid.visible = _pages.get_child_count() == 0
		for item: Dictionary in entry.commands:
			grid.add_child(_command_button(item, true))
		_pages.add_child(grid)
		var tab := Look.button(entry.title, 110)
		tab.toggle_mode = true
		tab.button_group = group
		tab.button_pressed = grid.visible
		tab.set_meta("sketch", entry.get("sketch", false))
		tab.toggled.connect(func(on: bool) -> void: grid.visible = on)
		_tabs.add_child(tab)
	var space := Control.new()
	space.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_tabs.add_child(space)
	for item: Dictionary in catalog.fixed:
		_tabs.add_child(_command_button(item, false))
	for extra: Array in [["Fit", fit_pressed], ["Menu", menu_pressed]]:
		var button := Look.button(extra[0], 90)
		button.pressed.connect(func() -> void: extra[1].emit())
		_tabs.add_child(button)
	set_enabled(_enabled.keys())
	_show_tabs()


## An open sketch has its own tabs. `active` is the command of the tool in use.
func set_sketching(on: bool, active: String) -> void:
	if on != _sketching:
		_sketching = on
		_show_tabs()
	if active == _active:
		return
	for name_: String in [_active, active]:
		for button: Button in _buttons.get(name_, []):
			if name_ == active:
				button.add_theme_stylebox_override("normal", Look.box(Look.ACCENT))
			else:
				button.remove_theme_stylebox_override("normal")
	_active = active


func _show_tabs() -> void:
	var first := true
	for tab: Node in _tabs.get_children():
		if tab.has_meta("sketch"):
			tab.visible = tab.get_meta("sketch") == _sketching
			if tab.visible and first:
				first = false
				tab.button_pressed = true


func _command_button(item: Dictionary, with_text: bool) -> Button:
	var button := Look.button("", 70)
	var icon := Image.new()
	if icon.load_png_from_buffer(Marshalls.base64_to_raw(item.icon)) == OK:
		button.icon = ImageTexture.create_from_image(icon)
	button.expand_icon = true
	button.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
	button.tooltip_text = item.tip
	if with_text:
		button.text = item.label
		button.custom_minimum_size = Vector2(122, 150)
		button.vertical_icon_alignment = VERTICAL_ALIGNMENT_TOP
		button.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		button.clip_text = true
		button.add_theme_font_size_override("font_size", 19)
	button.pressed.connect(func() -> void: command.emit(item.name))
	_buttons.get_or_add(item.name, []).append(button)
	return button


func set_enabled(names: Array) -> void:
	_enabled = {}
	for name_: String in names:
		_enabled[name_] = true
	for name_: String in _buttons:
		for button: Button in _buttons[name_]:
			button.disabled = not _enabled.has(name_)


## `feature` is {id, label, dimensions} for the selection, or empty.
func set_feature(feature: Dictionary) -> void:
	if feature.get("id") != _feature.get("id"):
		_index = 0
	_feature = feature
	_show_dimension()


func _current() -> Dictionary:
	var all: Array = _feature.get("dimensions", [])
	return {} if all.is_empty() else all[_index % all.size()]


func _show_dimension() -> void:
	var current := _current()
	var usable: bool = not current.is_empty() and not current.locked
	if _feature.is_empty():
		_name.text = "Point at the model and pull the trigger"
	elif current.is_empty():
		_name.text = str(_feature.label)
	else:
		_name.text = "%s: %s" % [_feature.label, str(current.name).capitalize()]
	_value.text = "" if current.is_empty() else "%s %s" % [String.num(current.value, 3), current.unit]
	if not current.is_empty() and current.locked:
		_value.text += " (fx)"
	for button in _dimension_buttons:
		button.disabled = not usable
	_dimension_buttons[0].disabled = _feature.get("dimensions", []).size() < 2
	_step_button.text = "± %s" % String.num(STEPS[_step], 1)


func _change(direction: float) -> void:
	var current := _current()
	current.value += direction * STEPS[_step]  # shown at once, the laptop confirms it
	_show_dimension()
	dimension.emit(_feature.id, current.name, current.value)
