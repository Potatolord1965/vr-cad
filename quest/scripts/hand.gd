class_name Hand
extends Node3D
## One hand, whether it holds a controller or is tracked by the cameras.
## All transforms are in world space.

const PINCH_CLOSE := 0.018
const PINCH_OPEN := 0.03
const FOREARM_LENGTH := 0.26
## How far a controller's handle leans forward from upright in a relaxed grip.
const HANDLE_LEAN := deg_to_rad(25.0)

var is_left: bool
var tracked := false
var is_bare := false

var aim := Transform3D.IDENTITY
var grip_pose := Transform3D.IDENTITY
## Centre of the forearm's back. +Z points away from the arm, +X to the
## wearer's right when they look at it like at a watch.
var forearm := Transform3D.IDENTITY
var fingertip := Vector3.INF

var trigger := false
var grip := false
var second_button := false
var stick := Vector2.ZERO

## Tests and the desktop preview move the hand themselves.
var simulated := false

var _aim_node: XRController3D
var _grip_node: XRController3D
var _head: Node3D


func _init(left: bool, head: Node3D) -> void:
	is_left = left
	_head = head
	_aim_node = _controller("aim_pose")
	_grip_node = _controller("grip_pose")


func _controller(pose: String) -> XRController3D:
	var node := XRController3D.new()
	node.tracker = "left_hand" if is_left else "right_hand"
	node.pose = pose
	add_child(node)
	return node


func buzz(strength := 0.3) -> void:
	if not is_bare:
		_aim_node.trigger_haptic_pulse("haptic", 0.0, strength, 0.02, 0.0)


func update() -> void:
	if simulated:
		return
	var joints := XRServer.get_tracker(
			"/user/hand_tracker/left" if is_left else "/user/hand_tracker/right"
	) as XRHandTracker
	is_bare = (
			joints != null
			and joints.has_tracking_data
			and joints.hand_tracking_source != XRHandTracker.HAND_TRACKING_SOURCE_CONTROLLER
	)
	if is_bare:
		tracked = true
		_read_joints(joints)
	else:
		tracked = _grip_node.get_has_tracking_data()
		_read_controller()


func _read_controller() -> void:
	aim = _aim_node.global_transform
	grip_pose = _grip_node.global_transform
	fingertip = Vector3.INF
	trigger = tracked and _aim_node.is_button_pressed("trigger_click")
	grip = tracked and _aim_node.is_button_pressed("grip_click")
	second_button = tracked and _aim_node.is_button_pressed("by_button")
	stick = _aim_node.get_vector2("primary") if tracked else Vector2.ZERO
	forearm = forearm_from_grip(grip_pose, is_left)


func _read_joints(joints: XRHandTracker) -> void:
	var at := func(joint: XRHandTracker.HandJoint) -> Vector3:
		return get_parent_node_3d().global_transform * joints.get_hand_joint_transform(joint).origin
	var thumb: Vector3 = at.call(XRHandTracker.HAND_JOINT_THUMB_TIP)
	var index: Vector3 = at.call(XRHandTracker.HAND_JOINT_INDEX_FINGER_TIP)
	var knuckle: Vector3 = at.call(XRHandTracker.HAND_JOINT_INDEX_FINGER_PHALANX_PROXIMAL)
	var little: Vector3 = at.call(XRHandTracker.HAND_JOINT_PINKY_FINGER_PHALANX_PROXIMAL)
	var wrist: Vector3 = at.call(XRHandTracker.HAND_JOINT_WRIST)
	var middle: Vector3 = at.call(XRHandTracker.HAND_JOINT_MIDDLE_FINGER_PHALANX_PROXIMAL)

	fingertip = index
	trigger = thumb.distance_to(index) < (PINCH_OPEN if trigger else PINCH_CLOSE)
	# A fist: the other three fingertips are close to the palm.
	var palm := (wrist + middle) / 2.0
	var curl := 0.0
	for tip: XRHandTracker.HandJoint in [
		XRHandTracker.HAND_JOINT_MIDDLE_FINGER_TIP,
		XRHandTracker.HAND_JOINT_RING_FINGER_TIP,
		XRHandTracker.HAND_JOINT_PINKY_FINGER_TIP,
	]:
		curl = maxf(curl, palm.distance_to(at.call(tip)))
	grip = curl < (0.075 if grip else 0.06)
	second_button = false
	stick = Vector2.ZERO

	# Point from an estimated shoulder through the knuckle. That is steadier
	# than the finger itself, which moves during a pinch.
	var side := -1.0 if is_left else 1.0
	var shoulder := _head.global_position + Vector3(0, -0.2, 0) \
			+ _flat_right(_head.global_basis) * 0.16 * side
	aim = Transform3D(Basis.looking_at(knuckle - shoulder), knuckle)

	forearm = forearm_from_joints(wrist, middle, knuckle, little, is_left)
	grip_pose = Transform3D(forearm.basis, palm)


static func _flat_right(basis: Basis) -> Vector3:
	var right := Vector3(basis.x.x, 0, basis.x.z)
	return right.normalized() if right.length() > 0.01 else Vector3.RIGHT


## The OpenXR grip pose has X through the palm, towards the right for both
## hands held palms facing each other, and -Z along the handle to the thumb.
static func forearm_from_grip(pose: Transform3D, left: bool) -> Transform3D:
	var to_elbow := (pose.basis.y * cos(HANDLE_LEAN) + pose.basis.z * sin(HANDLE_LEAN)).normalized()
	var out := -pose.basis.x if left else pose.basis.x
	return _forearm(pose.origin + to_elbow * 0.09, to_elbow, out, left)


static func forearm_from_joints(
		wrist: Vector3, middle: Vector3, index: Vector3, little: Vector3, left: bool
) -> Transform3D:
	var to_elbow := (wrist - middle).normalized()
	var out := (little - wrist).cross(index - wrist).normalized()
	return _forearm(wrist, to_elbow, -out if left else out, left)


static func _forearm(wrist: Vector3, to_elbow: Vector3, out: Vector3, left: bool) -> Transform3D:
	var right := -to_elbow if left else to_elbow
	out = (out - right * out.dot(right)).normalized()
	return Transform3D(
			Basis(right, out.cross(right), out),
			wrist + to_elbow * (FOREARM_LENGTH / 2.0 + 0.01) + out * 0.05,
	)
