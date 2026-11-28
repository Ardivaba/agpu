package dev.agpu.editor;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Marks a method as a method of a service this plugin provides. The value is the service's name; the wire name of
 * the method is the Java name unless {@link #method} says otherwise. The method takes nothing or one parameter (the
 * call's params: a {@code Map<String, Object>}, or any record or class they are read into) and returns the answer
 * (a map, a record, any object {@link Json#tree} understands).
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
public @interface Service {
    String value();
    String method() default "";
}
