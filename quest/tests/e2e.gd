extends SceneTree
## The whole headset app against the real laptop app, with simulated hands.
## Started by test/headset.test.ts, which runs the laptop app first.

const APART := Vector3(0, -5, 0)
const NAME_FIELD := Vector2(-85, 20)  # the document's name, in the top right corner

var app: Node3D
var failures := 0
var shots := OS.get_environment("VRCAD_SHOTS")


func check(ok: bool, what: String) -> void:
	print("  ok   " if ok else "  FAIL ", what)
	if not ok:
		failures += 1


func until(condition: Callable, what: String, seconds := 15.0) -> bool:
	var end := Time.get_ticks_msec() + int(seconds * 1000)
	while not condition.call():
		if Time.get_ticks_msec() > end:
			check(false, what)
			return false
		await process_frame
	check(true, what)
	return true


func wait(seconds: float) -> void:
	await create_timer(seconds).timeout


func shot(name_: String) -> void:
	if shots:
		await wait(0.3)
		await RenderingServer.frame_post_draw
		root.get_texture().get_image().save_png(shots.path_join(name_ + ".png"))


func aim(hand: Hand, at: Vector3) -> void:
	var from: Vector3 = app.camera.global_position + Vector3(0.18, -0.3, -0.25)
	hand.tracked = true
	hand.aim = Transform3D(Basis.looking_at(at - from), from)
	hand.grip_pose = hand.aim


func click(hand: Hand, at: Vector3) -> void:
	aim(hand, at)
	await wait(0.15)
	hand.trigger = true
	await wait(0.1)
	hand.trigger = false
	await wait(0.1)


func button_at(panel: UiPanel, button: Control) -> Vector3:
	var pixels: Vector2 = panel._view.viewport_size
	var middle := button.get_global_rect().get_center()
	return panel.global_transform * Vector3(
			(middle.x / pixels.x - 0.5) * panel.size.x, (0.5 - middle.y / pixels.y) * panel.size.y, 0)


func top_of(id: String) -> float:
	var top := -INF
	for point in app.model.parts[id].data.points:
		top = maxf(top, point.z)
	return top


func face_count() -> int:
	return app.model.parts["body"].data.face_start.size() - 1


func on_body(millimetres: Vector3) -> Vector3:
	return app.model.parts["body"].global_transform * millimetres


## A point on the laptop's window in its pixels; a negative x counts from the right.
func on_screen(pixel: Vector2) -> Vector3:
	var pixels: Vector2 = app.screen._texture.get_size()
	var x := pixel.x + (pixels.x if pixel.x < 0 else 0.0)
	return app.screen.global_transform * Vector3(
			(x / pixels.x - 0.5) * app.screen.size.x, (0.5 - pixel.y / pixels.y) * app.screen.size.y, 0)


func _initialize() -> void:
	app = load("res://main.tscn").instantiate()
	root.add_child(app)
	await process_frame
	for hand: Hand in [app.left, app.right]:
		hand.simulated = true
	app.camera.position = Vector3(0, 1.5, 0)
	app.camera.fov = 80
	app.place_around(app.camera.global_transform)
	await wait(0.5)
	await _run()
	print("app test: %s" % ("ok" if failures == 0 else "%d failed" % failures))
	quit(1 if failures else 0)


func on_board(at: Vector2) -> Vector3:
	return app.model.board.global_transform * Vector3(at.x, at.y, 0)


func press(ui: ToolbarUi, hand: Hand, name_: String) -> void:
	var button: Button = ui._buttons[name_][0]
	await until(func() -> bool: return button.is_visible_in_tree(), "%s is on the open tab" % name_)
	await until(func() -> bool: return not button.disabled, "%s can be pressed" % name_)
	await click(hand, button_at(app.toolbar, button))


func open_tab(ui: ToolbarUi, hand: Hand, title: String) -> void:
	for tab: Button in ui._tabs.find_children("", "Button", true, false):
		if tab.text == title:
			await click(hand, button_at(app.toolbar, tab))


## Draws a hole freehand on top of the plate and gives it a size.
func _sketch(ui: ToolbarUi, hand: Hand) -> void:
	var board: SketchBoard = app.model.board
	var before: Transform3D = app.model.global_transform
	var faces := face_count()
	await click(hand, on_body(Vector3(-22, -10, 9)))
	await until(func() -> bool: return app._selection.size() == 1, "the top face can be picked")
	await open_tab(ui, hand, "Cut")
	await press(ui, hand, "cut-sketch")
	if not await until(func() -> bool: return board.is_open, "Draw opens a sketch on the picked face"):
		return
	check(board.global_basis.z.normalized().dot((app.camera.global_position - board.global_position).normalized()) > 0.99,
			"the sketch faces the wearer")
	await until(func() -> bool: return ui._buttons["tool-pen"][0].is_visible_in_tree(), "the toolbar changes to drawing tools")

	# A wobbly circle around -22, 0 with a radius of about 5.
	var spots: Array[Vector2] = []
	for i in 49:
		var turn := TAU * i / 48.0
		spots.append(Vector2(-22, 0) + Vector2.from_angle(turn) * (5.0 + 0.25 * sin(turn * 3.0)))
	aim(hand, on_board(spots[0]))
	await wait(0.1)
	hand.trigger = true
	for spot in spots:
		aim(hand, on_board(spot))
		await wait(0.02)
	await shot("5-stroke")
	hand.trigger = false
	await until(func() -> bool: return "Press and draw" not in board.hint and board._view.dots.size() >= 2, "the stroke becomes a shape")

	await press(ui, hand, "tool-select")
	await wait(0.2)
	await click(hand, on_board(Vector2(-22, 0) + Vector2.from_angle(2.0) * 5.0))
	await open_tab(ui, hand, "Constrain")
	await press(ui, hand, "rule-dimension")
	await until(func() -> bool: return ui._current().get("name") == "Diameter 1", "Size measures the circle")
	await until(func() -> bool: return app.keyboard.visible, "its size can be typed")
	app.link.send({"t": "key", "text": "7"})
	app.link.send({"t": "key", "key": "Enter"})
	await until(func() -> bool: return is_equal_approx(ui._current().get("value", 0.0), 7.0), "typing sets the size")
	await click(hand, button_at(app.toolbar, ui._dimension_buttons[2]))
	await until(func() -> bool:
		return board._view.labels.any(func(label: Dictionary) -> bool: return label.text == "Ø8"), "+ on the forearm makes it 8 mm")
	await shot("6-sketch")
	await open_tab(ui, hand, "Draw")
	await press(ui, hand, "sketch-finish")
	await until(func() -> bool: return not board.is_open, "Finish closes the sketch")
	await until(func() -> bool: return face_count() == faces + 1, "the drawn circle is a hole in the plate: %d" % face_count())
	check(app.model.global_transform.is_equal_approx(before), "the model is back where it was")
	await shot("7-hole")


func _run() -> void:
	var right: Hand = app.right
	var left: Hand = app.left
	# Connect by pressing the menu's own buttons.
	app.menu_ui.address = "127.0.0.1"
	app.menu_ui._port = OS.get_environment("VRCAD_TCP").to_int()
	for digit in "123456":
		for key: Button in app.menu_ui.find_children("", "Button", true, false):
			if key.text == digit:
				await click(right, button_at(app.menu, key))
	check(app.menu_ui.code == "123456", "the code can be typed with a pointer")
	await shot("1-connect")
	await click(right, button_at(app.menu, app.menu_ui._connect))
	if not await until(func() -> bool: return app.link.is_paired, "connects to the laptop"):
		return
	await until(func() -> bool: return app.model.parts.has("body"), "the model arrives")
	await until(func() -> bool: return app.screen._texture != null, "the laptop screen arrives")
	check(not app.menu.visible, "the menu closes")
	await wait(1.0)
	var box: AABB = app.model.bounds()
	check(box.size.is_equal_approx(Vector3(0.06, 0.02, 0.04)), "real size in metres, Y up: %s" % box.size)

	# The toolbar shows only when the wearer looks at the back of the forearm.
	check(not app.toolbar.visible, "no toolbar while the arm hangs down")
	var head: Vector3 = app.camera.global_position
	var arm := head + Vector3(-0.02, -0.2, -0.42)
	left.tracked = true
	left.forearm = Transform3D(Basis.looking_at(arm - head), arm)
	left.aim = Transform3D(Basis.IDENTITY, APART)
	left.grip_pose = left.aim
	await until(func() -> bool: return app.toolbar.visible, "toolbar on the back of the forearm")

	# Pick the front face on the 3D model.
	var ui: ToolbarUi = app.toolbar_ui
	await click(right, on_body(Vector3(5, -20, 4)))
	await until(func() -> bool: return app._selection.size() == 1, "picking on the model selects on the laptop")
	check(app._selection[0].parts[0].begins_with("Face"), "a face: %s" % str(app._selection[0].parts))
	check(ui._feature.get("label") == "Base", "the feature that made the face is selected")
	await shot("2-workspace")

	# Make it thicker with the + on the forearm.
	check(ui._current().get("name") == "Distance", "the toolbar offers its thickness")
	await click(right, button_at(app.toolbar, ui._dimension_buttons[2]))
	await until(func() -> bool: return is_equal_approx(top_of("body"), 21.0), "+ on the forearm makes the plate 9 mm")

	# Round an edge: pick it in 3D, then tap Fillet.
	await click(right, on_body(Vector3(5, -20, 9)))
	await until(func() -> bool:
		return app._selection.size() == 1 and app._selection[0].parts[0].begins_with("Edge"), "an edge can be picked")
	for tab: Button in ui._tabs.find_children("", "Button", true, false):
		if tab.text == "Modify":
			await click(right, button_at(app.toolbar, tab))
	await until(func() -> bool: return ui._buttons["fillet"][0].is_visible_in_tree(), "the Modify tab opens")
	await shot("3-toolbar")
	var faces := face_count()
	await click(right, button_at(app.toolbar, ui._buttons["fillet"][0]))
	await until(func() -> bool: return face_count() > faces, "Fillet rounds the picked edge")
	check(ui._feature.get("label") == "Fillet 6", "the new fillet is selected: %s" % ui._feature.get("label"))
	await wait(0.5)
	left.tracked = false
	await shot("4-fillet")

	# Use the laptop's own window: rename the document.
	await click(right, on_screen(NAME_FIELD))
	await until(func() -> bool: return app.keyboard.visible, "a text field on the laptop brings up the keyboard")
	app.link.send({"t": "key", "key": "End"})
	app.link.send({"t": "key", "text": "x"})
	app.link.send({"t": "key", "key": "Enter"})
	await until(func() -> bool: return app.model.parts["body"].data.label == "Bracketx", "typing reaches the laptop")
	await until(func() -> bool: return not app.keyboard.visible, "the keyboard goes away")
	app.link.send({"t": "command", "name": "undo"})

	# A bare fingertip works on the forearm too.
	left.tracked = true
	await wait(0.3)
	var undo: Vector3 = button_at(app.toolbar, ui._buttons["undo"][0])
	var out: Vector3 = app.toolbar.global_basis.z.normalized()
	for depth: float in [0.05, 0.02, -0.003, 0.02, 0.1]:
		right.fingertip = undo + out * depth
		await wait(0.12)
	right.fingertip = Vector3.INF
	await until(func() -> bool: return face_count() == faces, "a fingertip on Undo takes the fillet back")

	await _sketch(ui, right)

	# Grip moves the model.
	left.tracked = false
	aim(right, app.model.global_position + Vector3(0, 1.5, 0))
	await wait(0.1)
	var before: Vector3 = app.model.global_position
	right.grip = true
	await wait(0.1)
	right.grip_pose.origin += Vector3(0, 0.1, 0)
	await wait(0.1)
	right.grip = false
	check(app.model.global_position.is_equal_approx(before + Vector3(0, 0.1, 0)), "grip moves the model")
	await shot("8-after")
