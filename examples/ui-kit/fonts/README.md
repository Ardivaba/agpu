# Fonts

Copied from `game/core/fonts` (s&box's shipped fonts):

* `Poppins-Bold.ttf`: Poppins by Indian Type Foundry, SIL Open Font License 1.1.
* `RobotoMono-Medium.ttf`: Roboto Mono by Christian Robertson, Apache License 2.0.

project.json lists them in `"sgpu": { "ui": { "fonts": [...] } }`; GPU# code picks one with `Ui.Font( "fonts/Poppins-Bold.ttf" )`.
