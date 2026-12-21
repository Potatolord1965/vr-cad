class_name Look
extends RefCounted
## Shared look of the 2D panels.

const BACK := Color(0.09, 0.12, 0.16, 0.96)
const BUTTON := Color(0.17, 0.22, 0.29)
const ACCENT := Color(0.16, 0.45, 0.72)


static func box(color: Color, radius := 14, margin := 10) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = color
	style.set_corner_radius_all(radius)
	style.set_content_margin_all(margin)
	return style


static func theme(font_size: int) -> Theme:
	var theme := Theme.new()
	theme.default_font_size = font_size
	theme.set_stylebox("normal", "Button", box(BUTTON))
	theme.set_stylebox("hover", "Button", box(BUTTON.lightened(0.15)))
	theme.set_stylebox("pressed", "Button", box(ACCENT))
	theme.set_stylebox("hover_pressed", "Button", box(ACCENT))
	theme.set_stylebox("disabled", "Button", box(Color(BUTTON, 0.35)))
	theme.set_stylebox("focus", "Button", StyleBoxEmpty.new())
	theme.set_color("font_disabled_color", "Button", Color(1, 1, 1, 0.3))
	theme.set_color("icon_disabled_color", "Button", Color(1, 1, 1, 0.25))
	theme.set_stylebox("panel", "PanelContainer", box(BACK, 28, 22))
	return theme


static func button(text: String, width := 0.0) -> Button:
	var node := Button.new()
	node.text = text
	node.focus_mode = Control.FOCUS_NONE
	node.custom_minimum_size = Vector2(width, 64)
	return node
