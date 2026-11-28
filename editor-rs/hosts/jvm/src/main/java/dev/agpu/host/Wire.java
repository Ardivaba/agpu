package dev.agpu.host;

import dev.agpu.editor.Json;
import java.io.BufferedReader;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/**
 * Framing: one UTF-8 JSON object per line, in on stdin, out on stdout. The only place that knows; a socket or
 * MessagePack transport replaces these two functions.
 */
final class Wire {
    private Wire() {}

    private static final BufferedReader IN = new BufferedReader(new InputStreamReader(new FileInputStream(FileDescriptor.in), StandardCharsets.UTF_8), 1 << 16);
    private static final OutputStream OUT = new FileOutputStream(FileDescriptor.out);
    private static final boolean TRACE = "1".equals(System.getenv("AGPU_BUS_TRACE"));

    /** The next message, or null at end of input. Lines that are not JSON objects are logged and skipped. */
    @SuppressWarnings("unchecked")
    static Map<String, Object> read() {
        while (true) {
            String line;
            try { line = IN.readLine(); }
            catch (IOException e) { return null; }
            if (line == null) return null;
            if (line.isEmpty()) continue;
            if (TRACE) System.err.println("[jvm host] <- " + line);
            try {
                if (Json.parse(line) instanceof Map<?, ?> m) return (Map<String, Object>) m;
                Main.log("a message must be a JSON object");
            } catch (IllegalArgumentException e) {
                Main.log("not JSON: " + e.getMessage());
            }
        }
    }

    /** Sends one message. Safe from any thread. */
    static void write(Map<String, Object> message) {
        String text = Json.write(message);
        if (TRACE) System.err.println("[jvm host] -> " + text);
        byte[] bytes = (text + "\n").getBytes(StandardCharsets.UTF_8);
        synchronized (OUT) {
            try {
                OUT.write(bytes);
                OUT.flush();
            } catch (IOException e) {
                // The editor is gone.
                System.exit(0);
            }
        }
    }
}
