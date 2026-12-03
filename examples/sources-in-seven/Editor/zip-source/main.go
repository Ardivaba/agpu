// zip-source: an asset source for zip archives (.zip). Mount one and its files are items: models, textures, sounds,
// text. The whole source, written with the Go SDK's helper (editor.Source): the SDK serves open list describe
// thumbnail fetch close poll cancel from it. A model's .mtl beside it in the archive is fetched as its sidecar.
package main

import (
	"archive/zip"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"

	"agpu.dev/editor"
	"github.com/dustin/go-humanize" // a module from the Go proxy, pinned in go.sum
)

type Zip struct{}

func (Zip) Kind() string        { return "zip" }
func (Zip) Title() string       { return "Zip archive" }
func (Zip) Locations() []string { return []string{"file:.zip"} }
func (Zip) Options() []map[string]any {
	return []map[string]any{{"name": "license", "type": "string", "default": "", "title": "Licence of the files (SPDX id)"}}
}
func (Zip) Conformance() map[string]any { return map[string]any{"location": "fixture/pack.zip"} }

// Open checks that the file is a zip archive; its size and time are the revision.
func (Zip) Open(s *editor.Session) error {
	info, err := os.Stat(s.Location)
	if err != nil {
		return err // a missing file answers unavailable by itself
	}
	archive, err := zip.OpenReader(s.Location)
	if err != nil {
		return editor.Errorf("unavailable", "%s is not a zip archive: %v", filepath.Base(s.Location), err)
	}
	defer archive.Close()
	s.Title = fmt.Sprintf("%s (%d files, %s)", filepath.Base(s.Location), len(entries(archive)), humanize.Bytes(uint64(info.Size())))
	s.Revision = fmt.Sprintf("%d-%d", info.Size(), info.ModTime().Unix())
	if id, _ := s.Option("license").(string); id != "" {
		license := editor.MakeLicense(id)
		s.License = &license
	}
	return nil
}

// entries are the archive's files by id: their path inside, without folders and without paths that would leave the
// folder they are written to.
func entries(archive *zip.ReadCloser) map[string]*zip.File {
	found := map[string]*zip.File{}
	for _, file := range archive.File {
		id := path.Clean(strings.TrimPrefix(file.Name, "./"))
		if file.FileInfo().IsDir() || strings.HasPrefix(id, "../") || id == ".." || path.IsAbs(id) {
			continue
		}
		found[id] = file
	}
	return found
}

func (Zip) Items(s *editor.Session) ([]editor.Item, error) {
	archive, err := zip.OpenReader(s.Location)
	if err != nil {
		return nil, err
	}
	defer archive.Close()
	items := []editor.Item{}
	for id, file := range entries(archive) {
		format := editor.FormatOf(id)
		items = append(items, editor.NewItem(id).WithSize(int64(file.UncompressedSize64)).
			WithRevision(fmt.Sprintf("%08x", file.CRC32)).WithThumbnail(format == "png" || format == "jpg" || format == "jpeg"))
	}
	return items, nil
}

// extract writes one file of the archive to target.
func extract(s *editor.Session, id, target string) error {
	archive, err := zip.OpenReader(s.Location)
	if err != nil {
		return err
	}
	defer archive.Close()
	file := entries(archive)[id]
	if file == nil {
		return editor.Errorf("not-found", "%s is no longer in the archive", id)
	}
	in, err := file.Open()
	if err != nil {
		return err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return err
	}
	out, err := os.Create(target)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

// Thumbnail: a PNG or JPEG is its own.
func (Zip) Thumbnail(s *editor.Session, item editor.Item, size int, into string) (string, error) {
	target := filepath.Join(into, "thumbnail."+item.Format)
	return target, extract(s, item.ID, target)
}

// FetchItem writes the item's file; a model's material library (crate.obj -> crate.mtl) comes with it as a sidecar.
func (Zip) FetchItem(s *editor.Session, item editor.Item, into string, job *editor.Job) ([]string, error) {
	target := job.Wrote(filepath.Join(into, filepath.FromSlash(item.ID)))
	if err := extract(s, item.ID, target); err != nil {
		return nil, err
	}
	written := []string{target}
	if item.Format == "obj" {
		sidecar := strings.TrimSuffix(item.ID, ".obj") + ".mtl"
		path := job.Wrote(filepath.Join(into, filepath.FromSlash(sidecar)))
		if err := extract(s, sidecar, path); err == nil {
			written = append(written, path)
		}
	}
	return written, nil
}

func main() {
	editor.New(&struct{}{}).Source(Zip{}).Run()
}
