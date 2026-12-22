extends Node3D
## The workspace: laptop screen on the left, model on the right, toolbar on
## the back of a forearm.

const SETTINGS := "user://settings.cfg"
const SCREEN_SPOT := Transform3D(Basis(Vector3.UP, 0.45), Vector3(-0.72, -0.05, -1.35))
const MODEL_SPOT := Vector3(0.5, -0.3, -0.85)
const MENU_SPOT := Transform3D(Basis.IDENTITY, Vector3(0, -0.05, -0.8))
const MODEL_SIZE := 0.45  # metres, the longest side after "Fit"
## Where a sketch opens, and half its size there.
const BOARD_SPOT := Vector3(0.34, -0.1, -0.72)
const BOARD_REACH := 0.27
const TOOLBAR_WIDTH := 0.27
## Cosine of the angle at which the toolbar appears and disappears.
const LOOK_ON := 0.55
const LOOK_OFF := 0.35

var link := Link.new()
var model := CadModel.new()
var screen := LaptopScreen.new()
var toolbar_ui := ToolbarUi.new()
var menu_ui := MenuUi.new()
var toolbar: UiPanel
var menu: UiPanel
var keyboard: UiPanel
var origin := XROrigin3D.new()
var camera := XRCamera3D.new()
var left: Hand
var right: Hand
var pointers: Array[Pointer] = []
var toolbar_on_left := true

var _xr: OpenXRInterface
var _environment := Environment.new()
var _room := Node3D.new()
var _placed := false
var _fitted := false
var _model_mover := Mover.new(model)
var _screen_mover := Mover.new(screen)
var _gripping := {}  # Hand -> Mover
var _selection := []
## Where the model was before a sketch opened.
var _before_sketch := Transform3D.IDENTITY
var _settings := ConfigFile.new()


func _ready() -> void:
	_settings.load(SETTINGS)
	origin.add_child(camera)
	add_child(origin)
	camera.position.y = 1.5
	camera.near = 0.03
	left = Hand.new(true, camera)
	right = Hand.new(false, camera)
	_build_room()

	toolbar = UiPanel.of(toolbar_ui, ToolbarUi.PIXELS, TOOLBAR_WIDTH)
	menu = UiPanel.of(menu_ui, MenuUi.PIXELS, 0.7)
	keyboard = UiPanel.keyboard(0.75)
	for node: Node in [link, model, screen, toolbar, menu, keyboard]:
		add_child(node)
	toolbar.hide()
	keyboard.hide()
	for hand: Hand in [left, right]:
		origin.add_child(hand)
		var pointer := Pointer.new(hand)
		pointer.model = model
		pointer.panels = [toolbar, menu, keyboard, screen, model.board]
		pointer.picked.connect(_on_picked)
		pointers.append(pointer)
		add_child(pointer)

	link.found.connect(menu_ui.set_laptops)
	link.connected.connect(_on_connected)
	link.disconnected.connect(_on_disconnected)
	link.message.connect(_on_message)
	link.frame.connect(screen.show_frame)
	link.mesh.connect(model.show_part)
	screen.input.connect(link.send)
	model.board.input.connect(link.send)
	toolbar_ui.command.connect(func(command: String) -> void:
		if command == "sketch-face":
			face_board()
		link.send({"t": "command", "name": command}))
	toolbar_ui.dimension.connect(func(id: String, prop: String, value: float) -> void:
		link.send({"t": "dimension", "id": id, "prop": prop, "value": value}))
	toolbar_ui.fit_pressed.connect(fit_model)
	toolbar_ui.menu_pressed.connect(menu.show)
	menu_ui.connect_pressed.connect(link.open)
	menu_ui.disconnect_pressed.connect(func() -> void:
		link.close()
		_on_disconnected("Disconnected."))
	menu_ui.close_pressed.connect(menu.hide)
	menu_ui.passthrough_toggled.connect(set_passthrough)
	menu_ui.arm_toggled.connect(func(on_left: bool) -> void: toolbar_on_left = on_left)
	menu_ui.address = _settings.get_value("laptop", "address", "")

	if _start_xr():
		_add_hand_models(left)
		_add_hand_models(right)
	place_around(camera.global_transform)


func _start_xr() -> bool:
	_xr = XRServer.find_interface("OpenXR") as OpenXRInterface
	if not _xr or not _xr.is_initialized():
		_xr = null
		return false
	get_viewport().use_xr = true
	_xr.pose_recentered.connect(func() -> void: _placed = false)
	return true


func _build_room() -> void:
	_environment.background_mode = Environment.BG_COLOR
	_environment.background_color = Color(0.13, 0.15, 0.18)
	_environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	_environment.ambient_light_color = Color(0.75, 0.82, 0.95)
	_environment.ambient_light_energy = 0.55
	var world := WorldEnvironment.new()
	world.environment = _environment
	add_child(world)
	for angles: Vector3 in [Vector3(-50, -35, 0), Vector3(-20, 130, 0)]:
		var light := DirectionalLight3D.new()
		light.rotation_degrees = angles
		light.light_energy = 0.9 if angles.y < 0 else 0.35
		add_child(light)
	var floor_shader := Shader.new()
	floor_shader.code = """
shader_type spatial;
render_mode unshaded;
varying vec2 at;
void vertex() { at = VERTEX.xz; }
void fragment() {
	vec2 cell = abs(fract(at * 2.0 - 0.5) - 0.5) / fwidth(at * 2.0);
	float line = 1.0 - min(min(cell.x, cell.y), 1.0);
	float fade = clamp(1.0 - length(at) / 5.0, 0.0, 1.0);
	ALBEDO = mix(vec3(0.13, 0.15, 0.18), vec3(0.32, 0.37, 0.44), line * fade);
}
"""
	var plane := PlaneMesh.new()
	plane.size = Vector2(12, 12)
	plane.material = ShaderMaterial.new()
	plane.material.shader = floor_shader
	var ground := MeshInstance3D.new()
	ground.mesh = plane
	_room.add_child(ground)
	add_child(_room)


## The headset's own controller and hand models, when the plugin is there.
func _add_hand_models(hand: Hand) -> void:
	if ClassDB.class_exists("OpenXRFbRenderModel"):
		var node: Node3D = ClassDB.instantiate("OpenXRFbRenderModel")
		node.set("render_model_type", 0 if hand.is_left else 1)
		hand._grip_node.add_child(node)
	if ClassDB.class_exists("OpenXRFbHandTrackingMesh"):
		var tracker := "/user/hand_tracker/left" if hand.is_left else "/user/hand_tracker/right"
		var place := XRNode3D.new()
		place.tracker = tracker
		place.show_when_tracked = true
		origin.add_child(place)
		var skeleton: Node3D = ClassDB.instantiate("OpenXRFbHandTrackingMesh")
		skeleton.set("hand", 0 if hand.is_left else 1)
		place.add_child(skeleton)
		skeleton.connect("openxr_fb_hand_tracking_mesh_ready", func() -> void:
			var modifier := XRHandModifier3D.new()
			modifier.hand_tracker = tracker
			skeleton.add_child(modifier))


func set_passthrough(on: bool) -> void:
	if _xr:
		if on and XRInterface.XR_ENV_BLEND_MODE_ALPHA_BLEND not in _xr.get_supported_environment_blend_modes():
			menu_ui.say("This headset cannot show your room.")
			return
		_xr.environment_blend_mode = (
				XRInterface.XR_ENV_BLEND_MODE_ALPHA_BLEND if on
				else XRInterface.XR_ENV_BLEND_MODE_OPAQUE)
	get_viewport().transparent_bg = on
	_environment.background_color = Color(0, 0, 0, 0) if on else Color(0.13, 0.15, 0.18)
	_room.visible = not on


## Puts everything in front of the wearer, whichever way they face.
func place_around(head: Transform3D) -> void:
	var forward := -head.basis.z
	var turn := Basis(Vector3.UP, atan2(-forward.x, -forward.z))
	var here := Transform3D(turn, head.origin)
	screen.global_transform = here * SCREEN_SPOT
	menu.global_transform = here * MENU_SPOT
	keyboard.global_transform = screen.global_transform * Transform3D(
			Basis(Vector3.RIGHT, -0.6), Vector3(0.0, -screen.size.y / 2.0 - 0.2, 0.25))
	_room.global_position = Vector3(head.origin.x, origin.global_position.y, head.origin.z)
	fit_model()


## Scales the model to a comfortable size at its spot beside the screen.
func fit_model() -> void:
	if model.board.is_open:
		face_board()
		return
	var forward := -camera.global_basis.z
	var turn := Basis(Vector3.UP, atan2(-forward.x, -forward.z))
	var box := model.bounds()
	var side := box.get_longest_axis_size()
	var size := MODEL_SIZE / side if side > 0.0 else 1.0
	model.global_basis = turn.scaled(Vector3.ONE * size)
	model.global_position = (
			Transform3D(turn, camera.global_position) * MODEL_SPOT
			- model.global_basis * box.get_center())


## Turns the model so that the open sketch faces the wearer like a drawing board.
func face_board() -> void:
	if not model.board.is_open:
		return
	var forward := -camera.global_basis.z
	var turn := Basis(Vector3.UP, atan2(-forward.x, -forward.z))
	var spot := Transform3D(turn, camera.global_position) * BOARD_SPOT
	var wanted := Transform3D(
			Basis.looking_at(spot - camera.global_position)
					.scaled(Vector3.ONE * BOARD_REACH / model.board.extent()), spot)
	var in_model := model.global_transform.affine_inverse() * model.board.global_transform
	model.global_transform = wanted * in_model.affine_inverse()


func _show_sketch(data: Dictionary) -> void:
	var was_open := model.board.is_open
	if data.id == null:
		if was_open:
			_close_sketch()
		return
	model.board.open(data)
	if not was_open:
		_before_sketch = model.global_transform
		face_board()
		for pointer in pointers:
			pointer.model = null  # hands draw now and pick nothing


func _close_sketch() -> void:
	model.board.close()
	model.global_transform = _before_sketch
	for pointer in pointers:
		pointer.model = model


func _process(delta: float) -> void:
	if _xr and not _placed and XRServer.get_tracker("head") and camera.global_position.y > 0.3:
		_placed = true
		place_around(camera.global_transform)
	left.update()
	right.update()
	_place_toolbar()
	_update_grips()
	for pointer in pointers:
		pointer.update(delta)
	_show_marks()


func _place_toolbar() -> void:
	var arm := left if toolbar_on_left else right
	toolbar.global_transform = arm.forearm
	var to_eye := (camera.global_position - arm.forearm.origin).normalized()
	var facing := arm.forearm.basis.z.dot(to_eye)
	var wanted := (
			link.is_paired and arm.tracked and not _gripping.has(arm)
			and facing > (LOOK_OFF if toolbar.visible else LOOK_ON))
	if wanted != toolbar.visible:
		toolbar.visible = wanted
	for pointer in pointers:
		pointer.own_panel = toolbar if pointer.hand == arm else null
		# The arm being read should not also shine a ray around.
		pointer.busy = _gripping.has(pointer.hand) or (pointer.hand == arm and wanted)


## A grip moves the screen when the hand points at it, and else the model.
func _update_grips() -> void:
	for pointer in pointers:
		var hand := pointer.hand
		if not hand.grip or not hand.tracked:
			_gripping.erase(hand)
		elif not _gripping.has(hand):
			_gripping[hand] = _screen_mover if pointer.current_panel() == screen else _model_mover
	for mover: Mover in [_screen_mover, _model_mover]:
		var hands: Array[Hand] = []
		for hand: Hand in _gripping:
			if _gripping[hand] == mover:
				hands.append(hand)
		mover.update(hands)


func _show_marks() -> void:
	var marks := []
	for entry: Dictionary in _selection:
		if entry.parts.is_empty():
			marks.append([entry.id, "", CadModel.SELECTED])
		for part: String in entry.parts:
			marks.append([entry.id, part, CadModel.SELECTED])
	for pointer in pointers:
		if not pointer.hover.is_empty():
			var key := [pointer.hover.id, pointer.hover.part, CadModel.SELECTED]
			if key not in marks:
				key[2] = CadModel.HOVER
				marks.append(key)
	model.mark(marks)


func _on_picked(hit: Dictionary, add: bool) -> void:
	if model.board.is_open:
		return
	link.send({
		"t": "select", "id": hit.get("id", ""), "part": hit.get("part", ""), "add": add,
	})


func _on_connected(laptop: String) -> void:
	_fitted = false
	model.clear()
	menu_ui.set_linked(laptop)
	menu_ui.say("Connected to %s. Look at the back of your forearm for the toolbar." % laptop)
	menu.hide()
	_settings.set_value("laptop", "address", menu_ui.address)
	_settings.save(SETTINGS)


func _on_disconnected(reason: String) -> void:
	if model.board.is_open:
		_close_sketch()
	menu_ui.set_linked("")
	menu_ui.say(reason)
	menu.show()
	keyboard.hide()


func _on_message(data: Dictionary) -> void:
	match data.get("t"):
		"toolbar":
			toolbar_ui.load_catalog(data)
		"state":
			_selection = data.selection
			toolbar_ui.set_enabled(data.enabled)
			toolbar_ui.set_feature(data.feature if data.feature else {})
			toolbar_ui.set_sketching(data.sketching, data.active if data.active else "")
			model.board.set_hint(data.hint)
			keyboard.visible = data.typing
		"sketch":
			_show_sketch(data)
		"remove":
			model.remove(data.id)
		"scene_done":
			if not _fitted and not model.parts.is_empty():
				_fitted = true
				fit_model()
		"error":
			push_warning("Laptop: %s" % data.text)


func _input(event: InputEvent) -> void:
	var key := event as InputEventKey
	if not key or not key.pressed or not link.is_paired:
		return
	const NAMES := {
		KEY_ENTER: "Enter", KEY_KP_ENTER: "Enter", KEY_ESCAPE: "Escape", KEY_TAB: "Tab",
		KEY_BACKSPACE: "Backspace", KEY_DELETE: "Delete", KEY_LEFT: "Left",
		KEY_RIGHT: "Right", KEY_UP: "Up", KEY_DOWN: "Down", KEY_HOME: "Home", KEY_END: "End",
	}
	if NAMES.has(key.keycode):
		link.send({"t": "key", "key": NAMES[key.keycode]})
	elif key.unicode >= 32:
		link.send({"t": "key", "text": String.chr(key.unicode)})
