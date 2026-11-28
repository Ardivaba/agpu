package dev.agpu.editor;

import java.lang.reflect.Array;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * JSON for the bus, without dependencies. A JSON value is a plain Java value: {@code Map<String, Object>} (insertion
 * ordered), {@code List<Object>}, {@code String}, {@code Long} or {@code Double}, {@code Boolean}, {@code null}.
 * {@link #tree} and {@link #as} convert between such values and ordinary objects (records, classes with fields,
 * enums, collections), which is how a plugin's state and its service parameters are read and written.
 */
public final class Json {
    private Json() {}

    // ---- text -> value

    /** Parses one JSON value. Throws IllegalArgumentException on malformed text. */
    public static Object parse(String text) {
        Parser p = new Parser(text);
        p.space();
        Object v = p.value();
        p.space();
        if (p.at < text.length()) throw p.error("unexpected text after the value");
        return v;
    }

    private static final class Parser {
        final String s;
        int at;

        Parser(String s) { this.s = s; }

        IllegalArgumentException error(String what) { return new IllegalArgumentException("JSON: " + what + " at " + at); }

        void space() {
            while (at < s.length()) {
                char c = s.charAt(at);
                if (c == ' ' || c == '\n' || c == '\t' || c == '\r') at++; else break;
            }
        }

        Object value() {
            if (at >= s.length()) throw error("unexpected end");
            char c = s.charAt(at);
            switch (c) {
                case '{': {
                    at++;
                    Map<String, Object> map = new LinkedHashMap<>();
                    space();
                    if (peek('}')) return map;
                    while (true) {
                        space();
                        if (at >= s.length() || s.charAt(at) != '"') throw error("expected a member name");
                        String key = string();
                        space();
                        if (!peek(':')) throw error("expected ':'");
                        space();
                        map.put(key, value());
                        space();
                        if (peek(',')) continue;
                        if (peek('}')) return map;
                        throw error("expected ',' or '}'");
                    }
                }
                case '[': {
                    at++;
                    List<Object> list = new ArrayList<>();
                    space();
                    if (peek(']')) return list;
                    while (true) {
                        space();
                        list.add(value());
                        space();
                        if (peek(',')) continue;
                        if (peek(']')) return list;
                        throw error("expected ',' or ']'");
                    }
                }
                case '"': return string();
                case 't': word("true"); return Boolean.TRUE;
                case 'f': word("false"); return Boolean.FALSE;
                case 'n': word("null"); return null;
                default: return number();
            }
        }

        boolean peek(char c) {
            if (at < s.length() && s.charAt(at) == c) { at++; return true; }
            return false;
        }

        void word(String w) {
            if (!s.startsWith(w, at)) throw error("unexpected text");
            at += w.length();
        }

        Object number() {
            int start = at;
            boolean real = false;
            while (at < s.length()) {
                char c = s.charAt(at);
                if (c == '.' || c == 'e' || c == 'E') real = true;
                else if (!(c == '-' || c == '+' || (c >= '0' && c <= '9'))) break;
                at++;
            }
            if (at == start) throw error("unexpected character '" + s.charAt(at) + "'");
            String text = s.substring(start, at);
            try {
                if (!real) return Long.parseLong(text);
            } catch (NumberFormatException e) { /* too large for a long: a double */ }
            try { return Double.parseDouble(text); }
            catch (NumberFormatException e) { throw error("bad number"); }
        }

        String string() {
            at++; // the opening quote
            int start = at;
            // The common case: no escapes.
            while (at < s.length()) {
                char c = s.charAt(at);
                if (c == '"') return s.substring(start, at++);
                if (c == '\\') break;
                at++;
            }
            StringBuilder b = new StringBuilder(s.substring(start, at));
            while (at < s.length()) {
                char c = s.charAt(at++);
                if (c == '"') return b.toString();
                if (c != '\\') { b.append(c); continue; }
                if (at >= s.length()) break;
                char e = s.charAt(at++);
                switch (e) {
                    case 'n': b.append('\n'); break;
                    case 't': b.append('\t'); break;
                    case 'r': b.append('\r'); break;
                    case 'b': b.append('\b'); break;
                    case 'f': b.append('\f'); break;
                    case 'u':
                        if (at + 4 > s.length()) throw error("bad \\u escape");
                        b.append((char) Integer.parseInt(s.substring(at, at + 4), 16));
                        at += 4;
                        break;
                    default: b.append(e);
                }
            }
            throw error("unterminated string");
        }
    }

    // ---- value -> text

    /** Writes any value (a JSON value, or any object {@link #tree} understands) as one line of JSON. */
    public static String write(Object value) {
        StringBuilder b = new StringBuilder(128);
        write(b, value);
        return b.toString();
    }

    private static void write(StringBuilder b, Object v) {
        if (v == null) b.append("null");
        else if (v instanceof String s) quote(b, s);
        else if (v instanceof Boolean) b.append(v);
        else if (v instanceof Double || v instanceof Float) {
            double d = ((Number) v).doubleValue();
            if (Double.isNaN(d) || Double.isInfinite(d)) b.append("null");
            else if (d == Math.rint(d) && Math.abs(d) < 1e15) b.append((long) d);
            else b.append(d);
        }
        else if (v instanceof Number) b.append(v);
        else if (v instanceof Map<?, ?> m) {
            b.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> e : m.entrySet()) {
                if (!first) b.append(',');
                first = false;
                quote(b, String.valueOf(e.getKey()));
                b.append(':');
                write(b, e.getValue());
            }
            b.append('}');
        }
        else if (v instanceof Collection<?> c) {
            b.append('[');
            boolean first = true;
            for (Object o : c) {
                if (!first) b.append(',');
                first = false;
                write(b, o);
            }
            b.append(']');
        }
        else write(b, tree(v));
    }

    private static void quote(StringBuilder b, String s) {
        b.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default:
                    // Control characters, and the two line separators some readers split on.
                    if (c < 0x20 || c == 0x2028 || c == 0x2029) b.append(String.format("\\u%04x", (int) c));
                    else b.append(c);
            }
        }
        b.append('"');
    }

    // ---- objects <-> values

    /**
     * Turns any object into a JSON value: maps, collections, arrays, strings, numbers and booleans as themselves,
     * enums as their names, records by their components, other objects by their fields (private ones too; static
     * and transient ones are skipped).
     */
    public static Object tree(Object v) {
        if (v == null || v instanceof String || v instanceof Boolean) return v;
        if (v instanceof Double || v instanceof Float) return ((Number) v).doubleValue();
        if (v instanceof Number n) return n.longValue();
        if (v instanceof Character c) return String.valueOf(c);
        if (v instanceof Enum<?> e) return e.name();
        if (v instanceof Map<?, ?> m) {
            Map<String, Object> out = new LinkedHashMap<>();
            for (Map.Entry<?, ?> e : m.entrySet()) out.put(String.valueOf(e.getKey()), tree(e.getValue()));
            return out;
        }
        if (v instanceof Collection<?> c) {
            List<Object> out = new ArrayList<>(c.size());
            for (Object o : c) out.add(tree(o));
            return out;
        }
        Class<?> type = v.getClass();
        if (type.isArray()) {
            int n = Array.getLength(v);
            List<Object> out = new ArrayList<>(n);
            for (int i = 0; i < n; i++) out.add(tree(Array.get(v, i)));
            return out;
        }
        Map<String, Object> out = new LinkedHashMap<>();
        try {
            if (type.isRecord()) {
                for (RecordComponent rc : type.getRecordComponents()) {
                    var accessor = rc.getAccessor();
                    accessor.setAccessible(true);
                    out.put(rc.getName(), tree(accessor.invoke(v)));
                }
                return out;
            }
            for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass())
                for (Field f : c.getDeclaredFields()) {
                    if (Modifier.isStatic(f.getModifiers()) || Modifier.isTransient(f.getModifiers()) || f.isSynthetic()) continue;
                    f.setAccessible(true);
                    out.put(f.getName(), tree(f.get(v)));
                }
        } catch (ReflectiveOperationException | RuntimeException e) {
            throw new IllegalArgumentException("cannot write a " + type.getName() + " as JSON: " + e, e);
        }
        return out;
    }

    /**
     * Reads a JSON value into a type: the reverse of {@link #tree}. Members the type does not have are ignored;
     * fields the value does not have keep the value the no-argument constructor gave them.
     */
    public static <T> T as(Object value, Class<T> type) {
        @SuppressWarnings("unchecked")
        T t = (T) as(value, (Type) type);
        return t;
    }

    /** As {@link #as(Object, Class)} for generic types such as a field's {@code List<String>}. */
    @SuppressWarnings({"unchecked", "rawtypes"})
    public static Object as(Object v, Type type) {
        Class<?> raw = type instanceof Class<?> c ? c : type instanceof ParameterizedType p ? (Class<?>) p.getRawType() : Object.class;
        if (v == null) {
            if (!raw.isPrimitive()) return null;
            return raw == boolean.class ? (Object) false : raw == char.class ? (Object) '\0' : as(0L, raw);
        }
        if (raw == Object.class) return v;
        if (raw == String.class) return v instanceof String ? v : write(v);
        if (raw == boolean.class || raw == Boolean.class) return v instanceof Boolean ? v : Boolean.parseBoolean(String.valueOf(v));
        if (raw.isPrimitive() || Number.class.isAssignableFrom(raw)) {
            Number n = v instanceof Number num ? num : Double.valueOf(String.valueOf(v));
            if (raw == int.class || raw == Integer.class) return n.intValue();
            if (raw == long.class || raw == Long.class) return n.longValue();
            if (raw == double.class || raw == Double.class || raw == Number.class) return n.doubleValue();
            if (raw == float.class || raw == Float.class) return n.floatValue();
            if (raw == short.class || raw == Short.class) return n.shortValue();
            if (raw == byte.class || raw == Byte.class) return n.byteValue();
            if (raw == char.class) return (char) n.intValue();
            throw new IllegalArgumentException("cannot read a number into " + raw.getName());
        }
        if (raw == Character.class) return String.valueOf(v).charAt(0);
        if (raw.isEnum()) return Enum.valueOf((Class<Enum>) raw, String.valueOf(v));
        Type[] args = type instanceof ParameterizedType p ? p.getActualTypeArguments() : new Type[0];
        if (Map.class.isAssignableFrom(raw)) {
            if (!(v instanceof Map<?, ?> m)) throw new IllegalArgumentException("expected an object for " + raw.getSimpleName());
            Type of = args.length == 2 ? args[1] : Object.class;
            Map<String, Object> out = new LinkedHashMap<>();
            for (Map.Entry<?, ?> e : m.entrySet()) out.put(String.valueOf(e.getKey()), as(e.getValue(), of));
            return out;
        }
        if (Collection.class.isAssignableFrom(raw)) {
            if (!(v instanceof Collection<?> c)) throw new IllegalArgumentException("expected an array for " + raw.getSimpleName());
            Type of = args.length == 1 ? args[0] : Object.class;
            Collection<Object> out = java.util.Set.class.isAssignableFrom(raw) ? new java.util.LinkedHashSet<>() : new ArrayList<>(c.size());
            for (Object o : c) out.add(as(o, of));
            return out;
        }
        if (raw.isArray()) {
            if (!(v instanceof List<?> l)) throw new IllegalArgumentException("expected an array");
            Object out = Array.newInstance(raw.getComponentType(), l.size());
            for (int i = 0; i < l.size(); i++) Array.set(out, i, as(l.get(i), raw.getComponentType()));
            return out;
        }
        if (!(v instanceof Map<?, ?> m)) throw new IllegalArgumentException("expected an object for " + raw.getName() + ", got " + write(v));
        try {
            if (raw.isRecord()) {
                RecordComponent[] rcs = raw.getRecordComponents();
                Class<?>[] types = new Class<?>[rcs.length];
                Object[] values = new Object[rcs.length];
                for (int i = 0; i < rcs.length; i++) {
                    types[i] = rcs[i].getType();
                    values[i] = as(m.get(rcs[i].getName()), rcs[i].getGenericType());
                }
                Constructor<?> ctor = raw.getDeclaredConstructor(types);
                ctor.setAccessible(true);
                return ctor.newInstance(values);
            }
            Constructor<?> ctor = raw.getDeclaredConstructor();
            ctor.setAccessible(true);
            Object out = ctor.newInstance();
            for (Class<?> c = raw; c != null && c != Object.class; c = c.getSuperclass())
                for (Field f : c.getDeclaredFields()) {
                    if (Modifier.isStatic(f.getModifiers()) || Modifier.isTransient(f.getModifiers()) || f.isSynthetic()) continue;
                    if (!m.containsKey(f.getName())) continue;
                    f.setAccessible(true);
                    f.set(out, as(m.get(f.getName()), f.getGenericType()));
                }
            return out;
        } catch (NoSuchMethodException e) {
            throw new IllegalArgumentException(raw.getName() + " needs a constructor without parameters (or to be a record) to be read from JSON");
        } catch (ReflectiveOperationException e) {
            Throwable cause = e.getCause() != null ? e.getCause() : e;
            throw new IllegalArgumentException("cannot read a " + raw.getName() + " from JSON: " + cause, cause);
        }
    }

    /** A map from alternating keys and values: {@code Json.object("text", "hi", "n", 3)}. Null values are allowed. */
    public static Map<String, Object> object(Object... keysAndValues) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i + 1 < keysAndValues.length; i += 2) map.put(String.valueOf(keysAndValues[i]), keysAndValues[i + 1]);
        return map;
    }
}
