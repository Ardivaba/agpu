package probe;

import static dev.agpu.editor.Ui.*;

import dev.agpu.editor.Plugin;
import dev.agpu.editor.Service;
import java.util.Map;

/** A test plugin for the host's driver: slow code, code that throws, calls into a plugin of the same host. */
public class Probe extends Plugin {
    record Sleep(int ms) {}
    record Text(String text) {}

    @Override
    public Node render(String view) {
        return column(text("probe"));
    }

    /** Blocks: host.ping and other plugins must keep answering. */
    @Service("probe-jvm")
    Map<String, Object> sleep(Sleep p) throws InterruptedException {
        Thread.sleep(p.ms());
        return Map.of("slept", p.ms());
    }

    @Service("probe-jvm")
    Object fail(Text p) {
        throw new IllegalStateException("probe failed on purpose: " + p.text());
    }

    /** Calls echo-jvm, a service of another plugin in this same host, and waits for the answer. */
    @Service("probe-jvm")
    Text relay(Text p) {
        return new Text("relayed: " + editor.call("echo-jvm", "shout", p, Text.class).text());
    }

    /** The same through a future, waiting without telling the SDK (this plugin stays busy meanwhile). */
    @Service("probe-jvm")
    Text relayBlocking(Text p) {
        Object answer = editor.callAsync("echo-jvm", "shout", p).join();
        return new Text("relayed blocking: " + ((Map<?, ?>) answer).get("text"));
    }
}
