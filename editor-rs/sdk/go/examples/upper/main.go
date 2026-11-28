// An importer: upper-cases text files.
package main

import (
	"bytes"
	"os"
	"strings"

	"agpu.dev/editor"
)

type Upper struct{}

func (Upper) ID() string        { return "upper" } // its full name is "<plugin id>/upper"
func (Upper) Title() string     { return "Upper-case text" }
func (Upper) Formats() []string { return []string{"txt"} } // file extensions, or "<family>.<ext>"
func (Upper) Produces() string  { return "text" }          // the main asset type
func (Upper) Version() string   { return "1" }             // change it and old imports are offered again

// Probe is optional and cheap: is this a file for me?
func (Upper) Probe(file, format string) (editor.Probe, error) {
	data, err := os.ReadFile(file)
	return editor.Probe{OK: err == nil && !bytes.Contains(data[:min(len(data), 512)], []byte{0})}, err
}

func (Upper) Import(job *editor.ImportJob) error {
	data, err := os.ReadFile(job.File)
	if err != nil {
		return err
	}
	if _, err := job.WriteMain(".txt", []byte(strings.ToUpper(string(data)))); err != nil { // <into>/<item name>.txt
		return err
	}
	if len(data) == 0 {
		job.Warn("the file is empty")
	}
	return nil
}

func plugin() *editor.Plugin[struct{}] { return editor.New(&struct{}{}).Importer(Upper{}) }

func main() { plugin().Run() }
