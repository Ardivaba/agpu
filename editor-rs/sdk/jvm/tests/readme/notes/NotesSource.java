package notes;

import dev.agpu.editor.*;
import java.nio.file.*;
import java.util.List;

public class NotesSource extends Plugin {
    @Override public void start() { source(new Notes()); }

    static class Notes extends Assets.Source {
        @Override public String kind() { return "notes"; }                 // unique among running plugins
        @Override public String title() { return "Folder of notes"; }      // locations(): "folder" unless you say "file:.zip" or "url"

        @Override public void open(Assets.Session s) {                     // optional: check the location, say what it is
            if (!Files.isDirectory(s.path())) throw new BusException("unavailable", s.location + " is not a folder");
            s.license = Assets.CC0;                                         // or Assets.license("CC-BY-4.0").withAttribution("...")
        }

        @Override public List<Assets.Item> items(Assets.Session s) throws Exception {   // every item; the id must be stable
            try (var files = Files.list(s.path())) {
                return files.filter(f -> f.toString().endsWith(".txt"))
                    .map(f -> Assets.item(f.getFileName().toString()).size(f.toFile().length()).thumbnail(false)).toList();
            }
        }

        @Override public List<Path> fetchItem(Assets.Session s, Assets.Item item, Path into, Assets.Job job) throws Exception {
            return List.of(Files.copy(s.path().resolve(item.id), job.wrote(into.resolve(item.id)), StandardCopyOption.REPLACE_EXISTING));
        }
    }
}
