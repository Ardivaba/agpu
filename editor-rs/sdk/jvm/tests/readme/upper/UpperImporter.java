package upper;

import dev.agpu.editor.*;
import java.nio.file.*;
import java.util.List;
import java.util.Locale;

public class UpperImporter extends Plugin {
    @Override public void start() { importer(new Upper()); }

    static class Upper extends Assets.Importer {
        @Override public String id() { return "upper"; }                     // its full name is "<plugin id>/upper"
        @Override public String title() { return "Upper-case text"; }
        @Override public List<String> formats() { return List.of("txt"); }  // file extensions, or "<family>.<ext>"
        @Override public String produces() { return "text"; }               // the main asset type
        @Override public String version() { return "1"; }                   // change it and old imports are offered again

        @Override public Assets.Probe probe(Path file, String format) throws Exception {   // optional and cheap: is this a file for me?
            byte[] head = Files.readAllBytes(file);
            for (int i = 0; i < Math.min(head.length, 512); i++) if (head[i] == 0) return Assets.Probe.no("binary");
            return Assets.Probe.yes();
        }

        @Override public void importFile(Assets.ImportJob job) throws Exception {
            String text = Files.readString(job.file);
            job.write(".txt", text.toUpperCase(Locale.ROOT), "text", true);    // <into>/<item name>.txt, named in the answer
            if (text.isEmpty()) job.warn("the file is empty");
        }
    }
}
