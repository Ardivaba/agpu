package jarsource;

import dev.agpu.editor.Assets;
import dev.agpu.editor.BusException;
import dev.agpu.editor.Plugin;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.jar.Attributes;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;

/**
 * jar-source: an asset source for Java archives (.jar), the packages of the Maven ecosystem. Mount one and its
 * resources are items: textures, sounds, models, text (classes and META-INF are left out). Its manifest names it
 * (Implementation-Title / Version) and its licence (Bundle-License). The whole source, written with the JVM SDK's
 * helper ({@link Assets.Source}): the SDK serves open list describe thumbnail fetch close poll cancel from it.
 */
public class JarSource extends Plugin {
    @Override public void start() { source(new Jar()); }

    static final class Jar extends Assets.Source {
        @Override public String kind() { return "jar"; }
        @Override public String title() { return "Java archive (resources)"; }
        @Override public List<String> locations() { return List.of("file:.jar"); }
        @Override public java.util.Map<String, Object> conformance() { return java.util.Map.of("location", "fixture/tiny-assets-1.0.0.jar"); }

        /** Read the manifest: the archive's name, version and licence; its size and time are the revision. */
        @Override public void open(Assets.Session s) throws Exception {
            Path file = s.path();
            if (!Files.isRegularFile(file)) throw new BusException("unavailable", s.location + " does not exist");
            try (JarFile jar = new JarFile(file.toFile())) {
                Attributes main = jar.getManifest() == null ? new Attributes() : jar.getManifest().getMainAttributes();
                String title = main.getValue(Attributes.Name.IMPLEMENTATION_TITLE), version = main.getValue(Attributes.Name.IMPLEMENTATION_VERSION);
                s.title = title == null ? file.getFileName().toString() : version == null ? title : title + " " + version;
                String license = main.getValue("Bundle-License");
                if (license != null && !license.isBlank()) s.license = Assets.license(license.trim());
            } catch (IOException e) {
                throw new BusException("unavailable", file.getFileName() + " is not a Java archive: " + e.getMessage());
            }
            s.revision = Files.size(file) + "-" + Files.getLastModifiedTime(file).toMillis();
        }

        /** Every resource of the archive; its path inside is the id. */
        @Override public List<Assets.Item> items(Assets.Session s) throws Exception {
            List<Assets.Item> items = new ArrayList<>();
            try (JarFile jar = new JarFile(s.path().toFile())) {
                for (JarEntry entry : java.util.Collections.list(jar.entries())) {
                    String id = entry.getName();
                    if (entry.isDirectory() || id.startsWith("META-INF/") || id.endsWith(".class") || id.contains("..") || id.startsWith("/")) continue;
                    String format = Assets.formatOf(id);
                    items.add(Assets.item(id).size(entry.getSize()).revision(Long.toHexString(entry.getCrc()))
                        .thumbnail(format.equals("png") || format.equals("jpg") || format.equals("jpeg")));
                }
            }
            return items;
        }

        /** A PNG or JPEG is its own thumbnail. */
        @Override public Path thumbnail(Assets.Session s, Assets.Item item, int size, Path into) throws Exception {
            return extract(s, item.id, into.resolve("thumbnail." + item.format));
        }

        @Override public List<Path> fetchItem(Assets.Session s, Assets.Item item, Path into, Assets.Job job) throws Exception {
            return List.of(extract(s, item.id, job.wrote(into.resolve(item.id))));
        }

        static Path extract(Assets.Session s, String id, Path target) throws IOException {
            try (JarFile jar = new JarFile(s.path().toFile())) {
                JarEntry entry = jar.getJarEntry(id);
                if (entry == null) throw new BusException("not-found", id + " is no longer in the archive");
                Files.createDirectories(target.getParent());
                try (InputStream in = jar.getInputStream(entry)) { Files.copy(in, target, StandardCopyOption.REPLACE_EXISTING); }
            }
            return target;
        }
    }
}
