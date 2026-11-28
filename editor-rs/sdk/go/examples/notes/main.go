// An asset source in 20 lines: a folder of .txt notes.
package main

import (
	"os"
	"path/filepath"
	"strings"

	"agpu.dev/editor"
)

type Notes struct{}

func (Notes) Kind() string  { return "notes" }           // unique among running plugins
func (Notes) Title() string { return "Folder of notes" } // Locations(): "folder" unless you say "file:.zip" or "url"

// Open is optional: check the location, say what it is.
func (Notes) Open(s *editor.Session) error {
	if info, err := os.Stat(s.Location); err != nil || !info.IsDir() {
		return editor.Errorf("unavailable", "%s is not a folder", s.Location)
	}
	s.License = &editor.CC0 // or &editor.License{ID: "CC-BY-4.0", Redistributable: true, Attribution: "..."}
	return nil
}

// Items is every item; the id must be stable across opens and machines.
func (Notes) Items(s *editor.Session) ([]editor.Item, error) {
	entries, err := os.ReadDir(s.Location)
	items := []editor.Item{}
	for _, entry := range entries {
		if info, e := entry.Info(); e == nil && strings.HasSuffix(entry.Name(), ".txt") {
			items = append(items, editor.NewItem(entry.Name()).WithSize(info.Size()).WithThumbnail(false))
		}
	}
	return items, err
}

// FetchItem writes the raw file under into and returns its path.
func (Notes) FetchItem(s *editor.Session, item editor.Item, into string, job *editor.Job) ([]string, error) {
	data, err := os.ReadFile(filepath.Join(s.Location, item.ID))
	if err != nil {
		return nil, err
	}
	target := job.Wrote(filepath.Join(into, item.ID))
	return []string{target}, os.WriteFile(target, data, 0o644)
}

func plugin() *editor.Plugin[struct{}] { return editor.New(&struct{}{}).Source(Notes{}) }

func main() { plugin().Run() }
