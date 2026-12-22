extends SceneTree
## Geometry that must hold without a headset. Run: godot --headless --xr-mode off --script tests/unit.gd

var failures := 0


func check(ok: bool, what: String) -> void:
	if not ok:
		failures += 1
		printerr("FAILED: ", what)


func near(a: Vector3, b: Vector3, slack := 0.01) -> bool:
	return a.distance_to(b) < slack


func _initialize() -> void:
	await process_frame  # nodes enter the tree with the first frame
	_forearm()
	_mover()
	_panel()
	_board()
	check(Protocol.proof("123456", "abc") == "f6ced6f4883ffc0981a6b9945819f680102b43097ad8ef7a0df9bde06fb3d2e4", "same proof as the laptop")
	print("unit tests: %s" % ("ok" if failures == 0 else "%d failed" % failures))
	quit(1 if failures else 0)


## Left arm held across the chest like reading a watch: elbow on the left, hand
## on the right, back of the arm towards the eyes (+Z), thumb down. And mirrored.
func _forearm() -> void:
	for left: bool in [true, false]:
		var side := 1.0 if left else -1.0
		var wrist := Vector3.ZERO
		var arm := Hand.forearm_from_joints(
				wrist, Vector3(0.09 * side, 0, 0), Vector3(0.09 * side, -0.03, 0),
				Vector3(0.08 * side, 0.04, 0), left)
		check(near(arm.basis.z, Vector3.BACK), "toolbar faces the eyes, joints, left=%s" % left)
		check(near(arm.basis.x, Vector3.RIGHT), "toolbar reads left to right, joints")
		check(near(arm.basis.y, Vector3.UP), "toolbar is upright, joints")
		check(arm.origin.x * side < -0.1, "toolbar is towards the elbow, joints")

		# The same pose with a controller: X to the wearer's right with the
		# palms facing each other, -Z to the thumb.
		var out := Vector3.BACK
		var x := -out if left else out
		var lean := Hand.HANDLE_LEAN
		var to_elbow := Vector3(-side, 0, 0)
		# The thumb end of the handle leans away from the elbow.
		var z := to_elbow * sin(lean) + Vector3.UP * cos(lean)
		var y := z.cross(x)
		var grip := Transform3D(Basis(x, y, z), Vector3.ZERO)
		check(absf(grip.basis.determinant() - 1.0) < 0.001, "grip pose is a rotation")
		arm = Hand.forearm_from_grip(grip, left)
		check(near(arm.basis.z, Vector3.BACK), "toolbar faces the eyes, grip, left=%s" % left)
		check(near(arm.basis.x, Vector3.RIGHT), "toolbar reads left to right, grip, left=%s" % left)
		check(arm.origin.x * side < -0.1, "toolbar is towards the elbow, grip, left=%s" % left)


func _mover() -> void:
	var node := Node3D.new()
	root.add_child(node)
	node.global_position = Vector3(0, 1, -1)
	var a := Hand.new(true, node)
	var b := Hand.new(false, node)
	var mover := Mover.new(node)
	a.grip_pose.origin = Vector3(-0.1, 1, -1)
	b.grip_pose.origin = Vector3(0.1, 1, -1)
	mover.update([a, b])
	a.grip_pose.origin = Vector3(-0.2, 1, -1)
	b.grip_pose.origin = Vector3(0.2, 1, -1)
	mover.update([a, b])
	check(is_equal_approx(node.global_basis.get_scale().x, 2.0), "hands twice as far apart: twice the size")
	check(near(node.global_position, Vector3(0, 1, -1)), "the centre stays between the hands")
	# A quarter turn: the left hand comes to the front.
	a.grip_pose.origin = Vector3(0, 1, -0.8)
	b.grip_pose.origin = Vector3(0, 1, -1.2)
	mover.update([a, b])
	check(near(node.global_basis.x.normalized(), Vector3.FORWARD), "the model turns with the hands")
	mover.update([a])
	mover.update([a])
	check(near(node.global_position, Vector3(0, 1, -1)), "letting go of one hand does not jump")
	a.grip_pose = Transform3D(a.grip_pose.basis, a.grip_pose.origin + Vector3(0.3, 0, 0))
	mover.update([a])
	check(near(node.global_position, Vector3(0.3, 1, -1)), "one hand moves the model")
	for thing: Node in [a, b, node]:
		thing.free()


## A sketch on top of a 60 mm body, shown ten times as large.
func _board() -> void:
	var model := CadModel.new()
	root.add_child(model)
	model.scale = Vector3.ONE * 10.0
	model.board.open({
		"extent": 40.0, "curves": [{"points": [0.0, 0.0, 10.0, 0.0], "color": "#ffffff", "width": 2.0}],
		"dots": [{"x": 1.0, "y": 2.0, "color": "#ffffff"}], "labels": [{"x": 0.0, "y": 0.0, "text": "5", "color": "#ffffff"}],
		"matrix": [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 8.0, 0.0, 0.0, 0.0, 1.0],
	})
	var sent := []
	model.board.input.connect(sent.append)
	var hand := Hand.new(false, model)
	hand.tracked = true
	var pointer := Pointer.new(hand)
	pointer.panels = [model.board]
	root.add_child(hand)
	root.add_child(pointer)
	# CAD x 20, y 10, z 8 is 0.2, 0.08, -0.1 in the room.
	hand.aim = Transform3D(Basis.looking_at(Vector3.DOWN, Vector3.FORWARD), Vector3(0.2, 0.58, -0.1))
	hand.trigger = true
	pointer.update(0.01)
	check(sent.size() == 2 and sent[1].action == "down", "a ray presses on the sketch: %s" % [sent])
	check(is_equal_approx(sent[1].x, 20.0) and is_equal_approx(sent[1].y, 10.0), "in the sketch's millimetres")
	check(is_equal_approx(sent[1].reach, 1.1), "reach shrinks as the model grows: %s" % sent[1].reach)
	hand.trigger = false
	pointer.update(0.01)
	check(sent[-1].action == "up", "letting go ends the stroke")
	# A finger draws while it touches. 2 cm above the board it does not.
	sent.clear()
	for height: float in [0.05, 0.02, -0.002, 0.03]:
		hand.fingertip = Vector3(0.1, 0.08 + height, 0.0)
		pointer.update(0.01)
	var actions := sent.map(func(message: Dictionary) -> String: return message.action)
	check(actions.count("down") == 1 and actions[-1] == "up", "a fingertip draws: %s" % [actions])
	for thing: Node in [pointer, hand, model]:
		thing.free()


func _panel() -> void:
	var panel := Panel3D.new()
	root.add_child(panel)
	panel.size = Vector2(2, 1)
	var hit := panel.hit(Vector3(0.5, 0.25, 1), Vector3.FORWARD)
	check(not hit.is_empty() and panel.to_uv(hit.at).is_equal_approx(Vector2(0.75, 0.25)), "uv from the top left")
	check(panel.hit(Vector3(0, 0, -1), Vector3.BACK).is_empty(), "the back is not a target")
	check(panel.hit(Vector3(1.5, 0, 1), Vector3.FORWARD).is_empty(), "beside the panel")
	panel.free()
