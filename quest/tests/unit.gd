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


func _panel() -> void:
	var panel := Panel3D.new()
	root.add_child(panel)
	panel.size = Vector2(2, 1)
	var hit := panel.hit(Vector3(0.5, 0.25, 1), Vector3.FORWARD)
	check(not hit.is_empty() and panel.to_uv(hit.at).is_equal_approx(Vector2(0.75, 0.25)), "uv from the top left")
	check(panel.hit(Vector3(0, 0, -1), Vector3.BACK).is_empty(), "the back is not a target")
	check(panel.hit(Vector3(1.5, 0, 1), Vector3.FORWARD).is_empty(), "beside the panel")
	panel.free()
