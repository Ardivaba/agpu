package dev.agpu.editor;

/** An error answered over the bus. {@link #code} is one of the protocol's error codes ({@code not-found}, {@code denied}, ...). */
public class BusException extends RuntimeException {
    public final String code;

    public BusException(String code, String message) {
        super(message);
        this.code = code;
    }
}
