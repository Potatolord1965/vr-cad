class_name Link
extends Node
## Connection to VR CAD on the laptop.

signal found(laptops: Dictionary)
signal connected(laptop: String)
signal disconnected(reason: String)
signal message(data: Dictionary)
signal frame(image: Image)
signal mesh(data: Protocol.ObjectMesh)

const CONNECT_SECONDS := 8.0
const DISCOVERY_SECONDS := 2.0
## Bytes to take in before the picture gets drawn again.
const READ_PER_FRAME := 8 * 1024 * 1024

## Laptops that answered: address -> {name, port}.
var laptops := {}
var is_paired := false

var _tcp: StreamPeerTCP
var _udp := PacketPeerUDP.new()
var _code := ""
var _waited := 0.0
var _since_query := DISCOVERY_SECONDS
var _length := -1
var _body := PackedByteArray()
var _decoding := -1
var _decoded: Image
var _decoded_seq := 0


func _ready() -> void:
	_udp.set_broadcast_enabled(true)
	_udp.bind(0)


func _exit_tree() -> void:
	if _decoding >= 0:
		WorkerThreadPool.wait_for_task_completion(_decoding)


func open(address: String, port: int, code: String) -> void:
	close()
	_code = code
	_waited = 0.0
	_length = -1
	_tcp = StreamPeerTCP.new()
	if _tcp.connect_to_host(address, port) != OK:
		_fail("That address does not work.")


func close() -> void:
	if _tcp:
		_tcp.disconnect_from_host()
	_tcp = null
	is_paired = false


func is_open() -> bool:
	return _tcp != null


func send(data: Dictionary) -> void:
	if is_paired:
		_tcp.put_data(Protocol.pack(data))


func _fail(reason: String) -> void:
	close()
	disconnected.emit(reason)


func _process(delta: float) -> void:
	if not _tcp:
		_look_for_laptops(delta)
		return
	_tcp.poll()
	match _tcp.get_status():
		StreamPeerTCP.STATUS_CONNECTED:
			if not is_paired:
				_waited += delta
			_read()
		StreamPeerTCP.STATUS_CONNECTING:
			_waited += delta
		_:
			_read()  # a refusal can arrive together with the end of the connection
			if _tcp:
				_fail("The connection to the laptop was lost." if is_paired
						else "The laptop did not answer. Is Connect headset turned on?")
			return
	if _tcp and not is_paired and _waited > CONNECT_SECONDS:
		_fail("The laptop did not answer. Are both on the same Wi-Fi?")
	_finish_frame()


func _look_for_laptops(delta: float) -> void:
	_since_query += delta
	if _since_query >= DISCOVERY_SECONDS:
		_since_query = 0.0
		_udp.set_dest_address("255.255.255.255", Protocol.UDP_PORT)
		_udp.put_packet(Protocol.DISCOVERY_QUERY.to_utf8_buffer())
	while _udp.get_available_packet_count() > 0:
		var answer: Variant = JSON.parse_string(_udp.get_packet().get_string_from_utf8())
		if answer is Dictionary and answer.has("port"):
			var address := _udp.get_packet_ip()
			if not laptops.has(address):
				laptops[address] = {
					"name": str(answer.get("name", address)).left(40),
					"port": int(answer.port),
				}
				found.emit(laptops)


func _read() -> void:
	var budget := READ_PER_FRAME
	while _tcp and budget > 0:
		var available := _tcp.get_available_bytes()
		if _length < 0:
			if available < 4:
				return
			_length = _tcp.get_u32()
			if _length < 1 or _length > Protocol.MAX_INBOUND:
				_fail("The laptop sent something unexpected.")
				return
			_body = PackedByteArray()
			available -= 4
		if available <= 0:
			return
		var part: Array = _tcp.get_partial_data(mini(available, _length - _body.size()))
		if part[0] != OK:
			return
		_body.append_array(part[1])
		budget -= part[1].size()
		if _body.size() == _length:
			var body := _body
			_length = -1
			_body = PackedByteArray()
			_receive(body[0], body.slice(1))


func _receive(kind: int, payload: PackedByteArray) -> void:
	match kind:
		Protocol.JSON_MESSAGE:
			var data: Variant = JSON.parse_string(payload.get_string_from_utf8())
			if data is Dictionary:
				_receive_message(data)
		Protocol.FRAME:
			if payload.size() > 8:
				_decode_frame(payload.decode_u32(0), payload.slice(8))
		Protocol.MESH:
			var object := Protocol.decode_mesh(payload)
			if object:
				mesh.emit(object)


func _receive_message(data: Dictionary) -> void:
	match data.get("t"):
		"hello":
			_tcp.set_no_delay(true)
			_tcp.put_data(Protocol.pack({
				"t": "auth",
				"version": Protocol.VERSION,
				"proof": Protocol.proof(_code, str(data.get("nonce"))),
			}))
		"refused":
			_fail({
				"code": "That code is not right. Check the code on the laptop.",
				"busy": "The laptop is busy. Try again in a moment.",
				"version": "Update VR CAD on the headset and on the laptop.",
			}.get(data.get("reason"), "The laptop refused the connection."))
		"welcome":
			is_paired = true
			connected.emit(str(data.get("name")))
		_:
			message.emit(data)


## JPEG decoding takes longer than a headset frame, so it runs on a worker.
## The laptop sends the next picture only after the acknowledgement, which keeps
## the picture current on slow Wi-Fi.
func _decode_frame(seq: int, jpeg: PackedByteArray) -> void:
	if _decoding >= 0:
		WorkerThreadPool.wait_for_task_completion(_decoding)
		_deliver_frame()
	_decoded_seq = seq
	_decoding = WorkerThreadPool.add_task(func() -> void:
		var image := Image.new()
		if image.load_jpg_from_buffer(jpeg) == OK:
			image.generate_mipmaps()
			_decoded = image)


func _finish_frame() -> void:
	if _decoding >= 0 and WorkerThreadPool.is_task_completed(_decoding):
		WorkerThreadPool.wait_for_task_completion(_decoding)
		_deliver_frame()


func _deliver_frame() -> void:
	_decoding = -1
	send({"t": "ack", "seq": _decoded_seq})
	if _decoded:
		frame.emit(_decoded)
		_decoded = null
