class_name MenuUi
extends PanelContainer
## Connecting to the laptop, and settings.

signal connect_pressed(address: String, port: int, code: String)
signal disconnect_pressed
signal close_pressed
signal passthrough_toggled(on: bool)
signal arm_toggled(left: bool)

const PIXELS := Vector2(900, 620)

var address := "":
	set(value):
		address = value
		_refresh()
var code := ""

var _port := Protocol.TCP_PORT
var _editing_address := false
var _linked := ""
var _status := Label.new()
var _laptops := VBoxContainer.new()
var _address_button := Look.button("")
var _code_button := Look.button("")
var _connect := Look.button("Connect")
var _close := Look.button("Close")


func _init() -> void:
	theme = Look.theme(28)
	var columns := HBoxContainer.new()
	columns.add_theme_constant_override("separation", 24)
	add_child(columns)
	var left := VBoxContainer.new()
	left.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	left.add_theme_constant_override("separation", 10)
	columns.add_child(left)

	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_status.custom_minimum_size = Vector2(0, 120)
	left.add_child(_status)
	left.add_child(_laptops)
	for button: Button in [_address_button, _code_button]:
		button.toggle_mode = true
		button.alignment = HORIZONTAL_ALIGNMENT_LEFT
		left.add_child(button)
	_address_button.pressed.connect(func() -> void: _edit(true))
	_code_button.pressed.connect(func() -> void: _edit(false))
	var space := Control.new()
	space.size_flags_vertical = Control.SIZE_EXPAND_FILL
	left.add_child(space)
	var passthrough := Look.button("See my room")
	passthrough.toggle_mode = true
	passthrough.toggled.connect(func(on: bool) -> void: passthrough_toggled.emit(on))
	left.add_child(passthrough)
	var arm := Look.button("Toolbar on right arm")
	arm.toggle_mode = true
	arm.toggled.connect(func(on: bool) -> void: arm_toggled.emit(not on))
	left.add_child(arm)

	var right := VBoxContainer.new()
	right.add_theme_constant_override("separation", 10)
	columns.add_child(right)
	var keys := GridContainer.new()
	keys.columns = 3
	keys.add_theme_constant_override("h_separation", 10)
	keys.add_theme_constant_override("v_separation", 10)
	for key: String in ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"]:
		var button := Look.button(key, 110)
		button.custom_minimum_size.y = 90
		button.pressed.connect(func() -> void: _key(key))
		keys.add_child(button)
	right.add_child(keys)
	_connect.pressed.connect(_on_connect)
	right.add_child(_connect)
	_close.pressed.connect(func() -> void: close_pressed.emit())
	right.add_child(_close)
	say("On the laptop, open FreeCAD and choose Tools, Connect headset. Then enter its code here.")
	_edit(false)


func say(text: String) -> void:
	_status.text = text


func set_linked(laptop: String) -> void:
	_linked = laptop
	code = ""
	_refresh()


func set_laptops(laptops: Dictionary) -> void:
	for old in _laptops.get_children():
		old.free()
	for ip: String in laptops:
		var button := Look.button(laptops[ip].name)
		button.pressed.connect(func() -> void:
			_port = laptops[ip].port
			address = ip
			_edit(false))
		_laptops.add_child(button)
	if laptops.size() == 1:
		_port = laptops.values()[0].port
		address = laptops.keys()[0]


func _edit(the_address: bool) -> void:
	_editing_address = the_address
	_refresh()


func _key(key: String) -> void:
	if _editing_address:
		_port = Protocol.TCP_PORT
		address = address.left(-1) if key == "⌫" else (address + key).left(15)
	elif key == "⌫":
		code = code.left(-1)
	elif key != ".":
		code = (code + key).left(6)
	_refresh()


func _on_connect() -> void:
	if _linked:
		disconnect_pressed.emit()
	elif not address.is_valid_ip_address():
		say("Choose your laptop, or type the address FreeCAD shows.")
	elif code.length() != 6:
		say("Enter the 6 digit code FreeCAD shows.")
	else:
		say("Connecting...")
		connect_pressed.emit(address, _port, code)


func _refresh() -> void:
	_address_button.text = "Laptop: " + (address if address else "looking for it...")
	_code_button.text = "Code: " + code.rpad(6, "•")
	_address_button.button_pressed = _editing_address
	_code_button.button_pressed = not _editing_address
	_connect.text = "Disconnect" if _linked else "Connect"
	_close.disabled = _linked.is_empty()
