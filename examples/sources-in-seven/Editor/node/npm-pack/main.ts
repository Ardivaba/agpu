// npm-pack: an asset source for npm package tarballs (what `npm pack` writes, what the registry serves). Mount a
// `.tgz` and its files are items: textures, sounds, shaders, text. The whole source, written with the Node SDK's
// helper (`plugin.source`): the SDK serves `open list describe thumbnail fetch close poll cancel` from it.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { BusError, assets, definePlugin } from "@agpu/editor";
import * as tar from "tar";                      // a real package from npm, pinned in package-lock.json

/** Every file below `root`, as `/` paths relative to it. */
function walk(root: string, below = ""): string[] {
  return readdirSync(path.join(root, below), { withFileTypes: true }).flatMap((entry) => {
    const relative = below ? `${below}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walk(root, relative) : [relative];
  });
}

export default definePlugin((plugin) => {
  plugin.source({
    kind: "npm-pack",
    title: "npm package tarball",
    locations: ["file:.tgz"],
    conformance: { location: "fixture/tiny-pack-1.0.0.tgz" },

    /** Unpack the tarball once into the mount's cache (it survives sessions); say what the package is. */
    async open(session) {
      const packed = statSync(session.location);                  // a missing file answers `unavailable` by itself
      session.revision = `${packed.size}-${Math.trunc(packed.mtimeMs)}`;
      session.files = path.join(session.cache, "unpacked", session.revision);     // kept on the session for the other hooks
      if (!existsSync(path.join(session.files, "package.json"))) {
        const fresh = session.files + ".part";
        rmSync(fresh, { recursive: true, force: true });
        mkdirSync(fresh, { recursive: true });
        try {
          await tar.extract({ file: session.location, cwd: fresh, strip: 1 });     // entries are `package/<path>`
        } catch (error) {
          throw new BusError("unavailable", `${path.basename(session.location)} is not a package tarball: ${(error as Error).message}`);
        }
        if (!existsSync(path.join(fresh, "package.json"))) throw new BusError("unavailable", `${path.basename(session.location)} has no package.json: not an npm package`);
        rmSync(session.files, { recursive: true, force: true });
        renameSync(fresh, session.files);
      }
      const about = JSON.parse(readFileSync(path.join(session.files, "package.json"), "utf8"));
      session.title = about.version ? `${about.name}@${about.version}` : String(about.name);
      if (typeof about.license === "string") {
        session.license = assets.license(about.license, { redistributable: about.license !== "UNLICENSED", attribution: about.author ? `${about.name} by ${about.author?.name ?? about.author}` : undefined });
      }
    },

    /** Every file of the package; its path inside the package is its id, its folder is where it is listed. */
    items(session) {
      return walk(session.files).map((file) => {
        const size = statSync(path.join(session.files, file)).size;
        return assets.item(file, { size, revision: size, thumbnail: assets.typeOf(file) === "texture" && /\.(png|jpe?g)$/i.test(file) });
      });
    },

    /** A PNG or JPEG is its own thumbnail. */
    thumbnail(session, item, _size, into) {
      const target = path.join(into, `thumb.${item.format}`);
      copyFileSync(path.join(session.files, item.id), target);
      return target;
    },

    fetchItem(session, item, into, job) {
      const target = path.join(into, item.id);
      mkdirSync(path.dirname(target), { recursive: true });
      copyFileSync(path.join(session.files, item.id), job.wrote(target));
      return target;
    },
  });
});
