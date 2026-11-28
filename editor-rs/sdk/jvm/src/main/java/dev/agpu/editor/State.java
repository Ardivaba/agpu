package dev.agpu.editor;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Marks the field of a plugin that holds its state: the SDK writes it as JSON before a hot reload and reads it back
 * into the new code. Any record, class with fields, map or list works. Without such a field, override
 * {@link Plugin#saveState} and {@link Plugin#restoreState}.
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.FIELD)
public @interface State {
}
