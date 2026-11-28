package dev.agpu.editor.hosting;

import java.util.Map;
import java.util.concurrent.CompletableFuture;

/** What the extension host gives the SDK: the connection to the editor. Plugin authors don't use this. */
public interface BusLink {
    String project();

    /** Sends a request and returns at once; the future ends with the answer or a BusException. */
    CompletableFuture<Object> requestAsync(String method, Map<String, Object> params);

    /** Sends a request and waits for the answer. Throws BusException when the editor answers an error. */
    Object request(String method, Map<String, Object> params);

    /** Sends a notification. */
    void send(String method, Map<String, Object> params);
}
