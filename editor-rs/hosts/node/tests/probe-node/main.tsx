// A plugin for the host's own tests, written with JSX: it throws, it is slow, and it calls a service of its
// neighbour in the same host. Its helper module (parts.ts) is reloaded with it.
import { definePlugin, h, Fragment } from "@agpu/editor";
import { Relay } from "./parts.ts";

export default definePlugin((plugin) => {
  const state = plugin.state({ relay: "" });

  plugin.view("main", () => (
    <column>
      <Relay value={state.relay} />
      <>
        <button id="b" onClick={() => { state.relay = "inline"; }}>inline</button>
      </>
    </column>
  ));

  plugin.command("probe.throw", () => { throw new RangeError("thrown on purpose"); });
  plugin.command("probe.slow", () => {
    const end = Date.now() + 1500;
    while (Date.now() < end) { /* busy, not sleeping: the host must answer pings regardless */ }
  });
  plugin.command("probe.relay", async () => {
    state.relay = (await plugin.editor.call<{ text: string }>("echo-node", "shout", { text: "relay" })).text;
  });
});
