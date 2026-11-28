"""A plugin for the host's own tests: it throws, it is slow, and it calls a service of its neighbour in the same host."""
import time
import agpu
from agpu import ui

plugin = agpu.plugin()
state = plugin.state(relay="")


@plugin.view("main")
def main():
    return ui.column(ui.text("relay: " + state.relay), ui.button("b", "inline", on_click=inline))


def inline():
    state.relay = "inline"


@plugin.command("probe.throw")
def throw():
    raise ValueError("thrown on purpose")


@plugin.command("probe.slow")
def slow():
    end = time.time() + 1.5
    while time.time() < end:        # busy, not sleeping: the host must answer pings regardless
        pass


@plugin.command("probe.relay")
def relay():
    state.relay = plugin.editor.call("echo-python", "shout", text="relay")["text"]
