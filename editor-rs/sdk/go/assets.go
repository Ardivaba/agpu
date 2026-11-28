package editor

// Asset sources and importers (CONTRACT.md, "Asset sources and importers (v0.1)"): write only your logic.
//
// A source is a value with a Kind method and the hooks it needs (Go's optional interfaces, as io.WriterTo):
//
//	type Notes struct{}
//
//	func (Notes) Kind() string { return "notes" }
//	func (Notes) Items(s *editor.Session) ([]editor.Item, error) { ... editor.NewItem("a.txt") ... }
//	func (Notes) FetchItem(s *editor.Session, item editor.Item, into string, job *editor.Job) ([]string, error) { ... }
//
//	p.Source(Notes{})
//
// The SDK does the rest of the contract: handles (not-found for one it does not know), list with folders derived
// from the items' paths, the query, the types filter and paging, describe, the shape of fetch's answer, the licence
// object, params checks (bad-params), a missing location (unavailable), and long work: every call runs as a job that
// answers in place when it is quick and {pending, job} when it is not, with poll and cancel.

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// Types are the asset browser's words for what an item is.
var Types = []string{"model", "texture", "material", "sound", "scene", "shader", "component", "font", "text", "other"}

var (
	sourceMethods   = []string{"open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"}
	importerMethods = []string{"probe", "import", "poll", "cancel"}
)

// PageSize is how many items a list answer holds when the caller gives no limit.
const PageSize = 200

// QuickDefault: a call that takes longer answers {pending, job}; well under the bus timeout (10 s).
const QuickDefault = 1500 * time.Millisecond

var byType = map[string]string{
	"model":     "glb gltf fbx obj dae blend ply stl 3ds usd usda usdc usdz abc",
	"texture":   "png jpg jpeg tga bmp gif psd hdr exr tif tiff webp dds ktx ktx2 svg",
	"sound":     "wav mp3 ogg flac aiff aif m4a opus",
	"material":  "mtl mat",
	"scene":     "prefab unity scene",
	"shader":    "glsl vert frag comp hlsl wgsl shader",
	"component": "gs",
	"font":      "ttf otf woff woff2",
	"text":      "txt md json yaml yml xml csv",
}

var typeOf = func() map[string]string {
	made := map[string]string{}
	for kind, extensions := range byType {
		for _, extension := range strings.Fields(extensions) {
			made[extension] = kind
		}
	}
	return made
}()

func lastPart(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	return name[strings.LastIndex(name, "/")+1:]
}

func hasExtension(base string) bool { return strings.Contains(strings.Trim(base, "."), ".") }

// FormatOf is the format token of a file name: its extension in lower case without the dot ("bin" when it has none).
func FormatOf(name string) string {
	base := lastPart(name)
	if !hasExtension(base) {
		return "bin"
	}
	return strings.ToLower(base[strings.LastIndex(base, ".")+1:])
}

// TypeOf is the asset type usual for a format (png -> texture), "other" when unknown. The same table in every SDK.
func TypeOf(format string) string {
	format = strings.ToLower(format)
	if kind, ok := typeOf[format]; ok {
		return kind
	}
	if kind, ok := typeOf[format[strings.LastIndex(format, ".")+1:]]; ok {
		return kind
	}
	return "other"
}

// License is a licence object. ID: an SPDX id where one exists (CC0-1.0, CC-BY-4.0), else a name of your own.
// Redistributable false: the files may ship inside a built game but must not be passed on as assets. Attribution:
// the line a credits list must show.
type License struct {
	ID              string `json:"id"`
	Name            string `json:"name,omitempty"`
	URL             string `json:"url,omitempty"`
	Text            string `json:"text,omitempty"`
	Redistributable bool   `json:"redistributable"`
	Attribution     string `json:"attribution,omitempty"`
}

// MakeLicense is a redistributable licence with this id; set the other fields as needed.
func MakeLicense(id string) License { return License{ID: id, Redistributable: true} }

// CC0 is Creative Commons Zero 1.0.
var CC0 = License{ID: "CC0-1.0", Name: "Creative Commons Zero 1.0", URL: "https://creativecommons.org/publicdomain/zero/1.0/", Redistributable: true}

// Item is one item of a source. Only ID is required (stable: a path inside the pack, a GUID; never a counter).
type Item struct {
	ID        string
	Name      string // the display name, also the default file name: no extension
	Path      string // the folder it is listed in
	Type      string
	Format    string // of its main raw file
	Size      *int64
	DependsOn []string // ids of other items of the same source it needs; nil = not given
	Revision  string   // changes when this item's content changes
	License   *License // only when it differs from the source's
	Thumbnail *bool    // false: do not ask for one
	More      map[string]any
}

// NewItem makes an item from its id. Left out: Format = the id's extension, Type = the usual one for that format,
// Name = the id's last part without its extension, Path = the id's folder.
func NewItem(id string) Item {
	slashed := strings.ReplaceAll(id, "\\", "/")
	last := lastPart(id)
	item := Item{ID: id, Name: last, Format: FormatOf(last)}
	if hasExtension(last) {
		item.Name = last[:strings.LastIndex(last, ".")]
	}
	if cut := strings.LastIndex(slashed, "/"); cut >= 0 {
		item.Path = slashed[:cut]
	}
	item.Type = TypeOf(item.Format)
	return item
}

func (i Item) WithName(name string) Item     { i.Name = name; return i }
func (i Item) WithPath(path string) Item     { i.Path = path; return i }
func (i Item) WithType(typeName string) Item { i.Type = typeName; return i }

// WithFormat sets the format, and the type with it unless WithType said otherwise later.
func (i Item) WithFormat(format string) Item { i.Format = format; i.Type = TypeOf(format); return i }
func (i Item) WithSize(size int64) Item      { i.Size = &size; return i }
func (i Item) WithDependsOn(ids ...string) Item {
	i.DependsOn = append([]string{}, ids...)
	return i
}
func (i Item) WithRevision(revision string) Item { i.Revision = revision; return i }
func (i Item) WithLicense(license License) Item  { i.License = &license; return i }
func (i Item) WithThumbnail(thumbnail bool) Item { i.Thumbnail = &thumbnail; return i }

// With sets any other member (metadata, files, ...).
func (i Item) With(key string, value any) Item {
	more := map[string]any{}
	for k, v := range i.More {
		more[k] = v
	}
	more[key] = value
	i.More = more
	return i
}

func (i Item) MarshalJSON() ([]byte, error) {
	made := map[string]any{"id": i.ID, "name": i.Name, "path": i.Path, "type": i.Type, "format": i.Format}
	if i.Size != nil {
		made["size"] = *i.Size
	}
	if i.DependsOn != nil {
		made["dependsOn"] = i.DependsOn
	}
	if i.Revision != "" {
		made["revision"] = i.Revision
	}
	if i.License != nil {
		made["license"] = i.License
	}
	if i.Thumbnail != nil {
		made["thumbnail"] = *i.Thumbnail
	}
	for k, v := range i.More {
		made[k] = v
	}
	return json.Marshal(made)
}

// Folder is a folder of a source's own tree, with the number of items below it.
type Folder struct {
	Path  string `json:"path"`
	Name  string `json:"name"`
	Count *int   `json:"count,omitempty"`
}

// SourceFile is one fetched file: Path relative to into (or absolute under it), Role "main" or "sidecar".
type SourceFile struct {
	ID     string `json:"id"`
	Path   string `json:"path"`
	Format string `json:"format,omitempty"`
	Role   string `json:"role,omitempty"`
}

// ---- long work: {pending, job}, poll, cancel ----

func errCancelled() *BusError { return Errorf("cancelled", "the job was cancelled") }

// Job is what long work is given: report with Progress, look at Cancelled (or return Check's error) between steps,
// pass Context to anything that takes one, and name the files it writes with Wrote so that a cancel removes them.
type Job struct {
	id       string
	ctx      context.Context
	stop     context.CancelFunc
	done     chan struct{}
	mu       sync.Mutex
	result   any
	err      *BusError
	progress map[string]any
	files    []string
	editor   *Editor
}

// NewJob makes a job by itself (Jobs.Run makes one for each call).
func NewJob() *Job {
	ctx, stop := context.WithCancel(context.Background())
	return &Job{id: randomHex(6), ctx: ctx, stop: stop, done: make(chan struct{})}
}

func randomHex(bytes int) string {
	b := make([]byte, bytes)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func (j *Job) ID() string               { return j.id }
func (j *Job) Context() context.Context { return j.ctx }
func (j *Job) Cancelled() bool          { return j.ctx.Err() != nil }
func (j *Job) Cancel()                  { j.stop() }
func (j *Job) Editor() *Editor          { return j.editor }

// Check is the cancelled error once the job was cancelled, else nil: `if err := job.Check(); err != nil { return err }`.
func (j *Job) Check() error {
	if j.Cancelled() {
		return errCancelled()
	}
	return nil
}

// Progress reports how far the work is; poll answers it.
func (j *Job) Progress(done, total float64, message string) { j.report(done, total, message) }

func (j *Job) report(done, total float64, message string) {
	state := map[string]any{"done": done, "total": total}
	if message != "" {
		state["message"] = message
	}
	j.mu.Lock()
	j.progress = state
	j.mu.Unlock()
}

// Wrote names a file the work writes: a cancel removes it. It returns the path.
func (j *Job) Wrote(path string) string {
	j.mu.Lock()
	j.files = append(j.files, path)
	j.mu.Unlock()
	return path
}

// failure maps an error to the contract's code: a BusError as it is, a cancelled context to cancelled, a missing file
// to `missing` (unavailable in open, not-found elsewhere), anything else to plugin-error.
func failure(err error, missing string) *BusError {
	var bus *BusError
	if errors.As(err, &bus) {
		return bus
	}
	if errors.Is(err, context.Canceled) {
		return errCancelled()
	}
	if errors.Is(err, fs.ErrNotExist) || errors.Is(err, syscall.ENOTDIR) {
		return Errorf(missing, "%v", err)
	}
	return Errorf("plugin-error", "%v", err)
}

// Jobs runs work on a goroutine of its own, so a long import never blocks probe or poll of the same plugin. Run
// answers the work's result when it finishes within Quick, else {pending, job}.
type Jobs struct {
	Quick time.Duration
	mu    sync.Mutex
	jobs  map[string]*Job
}

func NewJobs() *Jobs { return &Jobs{Quick: QuickDefault, jobs: map[string]*Job{}} }

// Run runs work as a new job.
func (j *Jobs) Run(work func(job *Job) (any, error)) (any, error) {
	return j.RunJob(NewJob(), "not-found", work)
}

// RunJob runs work as this job; missing is the code for a file that is not there.
func (j *Jobs) RunJob(job *Job, missing string, work func(job *Job) (any, error)) (any, error) {
	go func() {
		var result any
		var err error
		func() {
			defer func() {
				if r := recover(); r != nil {
					err = Errorf("plugin-error", "panic: %v", r)
				}
			}()
			result, err = work(job)
		}()
		if err == nil && job.Cancelled() {
			err = errCancelled()
		}
		job.mu.Lock()
		if err != nil {
			job.err = failure(err, missing)
			if job.err.Code == "cancelled" {
				for _, path := range job.files { // remove what was half written
					os.Remove(path)
				}
			} else if job.err.Code == "plugin-error" {
				fmt.Fprintf(os.Stderr, "agpu editor sdk: job failed: %s\n", job.err.Message)
			}
		} else {
			job.result = result
		}
		job.mu.Unlock()
		close(job.done)
	}()
	quick := j.Quick
	if quick == 0 {
		quick = QuickDefault
	}
	select {
	case <-job.done:
		return job.outcome()
	case <-time.After(quick):
	}
	j.mu.Lock()
	if j.jobs == nil {
		j.jobs = map[string]*Job{}
	}
	j.jobs[job.id] = job
	j.mu.Unlock()
	return map[string]any{"pending": true, "job": job.id}, nil
}

func (job *Job) outcome() (any, error) {
	job.mu.Lock()
	defer job.mu.Unlock()
	if job.err != nil {
		return nil, job.err
	}
	return job.result, nil
}

func (j *Jobs) find(params map[string]any) (*Job, error) {
	id, _ := params["job"].(string)
	j.mu.Lock()
	job := j.jobs[id]
	j.mu.Unlock()
	if job == nil {
		return nil, Errorf("not-found", "unknown job %q", id)
	}
	return job, nil
}

// Poll is the contract's poll: {done: false, progress?}, or {done: true, result}, or the work's error.
func (j *Jobs) Poll(params map[string]any) (any, error) {
	job, err := j.find(params)
	if err != nil {
		return nil, err
	}
	select {
	case <-job.done:
	default:
		job.mu.Lock()
		defer job.mu.Unlock()
		if job.progress != nil {
			return map[string]any{"done": false, "progress": job.progress}, nil
		}
		return map[string]any{"done": false}, nil
	}
	j.mu.Lock()
	delete(j.jobs, job.id)
	j.mu.Unlock()
	result, err := job.outcome()
	if err != nil {
		return nil, err
	}
	return map[string]any{"done": true, "result": result}, nil
}

// Cancel is the contract's cancel: the job stops at its next check, removes what it wrote, and its next poll
// answers cancelled.
func (j *Jobs) Cancel(params map[string]any) (any, error) {
	job, err := j.find(params)
	if err != nil {
		return nil, err
	}
	job.Cancel()
	return map[string]any{}, nil
}

func need(params map[string]any, name string) (string, error) {
	value, present := params[name]
	text, ok := value.(string)
	if !present || value == nil {
		return "", Errorf("bad-params", "%s: is missing", name)
	}
	if !ok || text == "" {
		return "", Errorf("bad-params", "%s: has the wrong type", name)
	}
	return text, nil
}

// inside is path (absolute, or relative to base) as a "/" path relative to base; one outside it is refused.
func inside(base, path, what string) (string, error) {
	full := path
	if !filepath.IsAbs(full) {
		full = filepath.Join(base, path)
	}
	real := func(p string) string {
		if resolved, err := filepath.EvalSymlinks(p); err == nil {
			return resolved
		}
		if parent, err := filepath.EvalSymlinks(filepath.Dir(p)); err == nil {
			return filepath.Join(parent, filepath.Base(p))
		}
		return filepath.Clean(p)
	}
	relative, err := filepath.Rel(real(base), real(full))
	if err != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) || filepath.IsAbs(relative) {
		return "", Errorf("plugin-error", "%s wrote outside its folder: %s", what, path)
	}
	return filepath.ToSlash(relative), nil
}

// ---- sources ----

// Session is one opened location: what open was given, what it answers (Title, Revision, License, Counts), and
// anything the source keeps for it (State).
type Session struct {
	Handle   string
	Kind     string
	Location string // as the registry resolved it: an absolute path or a URL
	Options  map[string]any
	Cache    string // a folder of this mount on this machine that survives sessions
	Title    string // default: the location's last part
	Revision string // changes when the source's content may have changed
	License  *License
	Counts   map[string]any // {items: n, byType?: {model: 3}}
	State    any            // whatever the source keeps for this session

	job   *Job
	mu    sync.Mutex
	items []Item
	index map[string]int
}

// Path is the location as a path.
func (s *Session) Path() string { return s.Location }

// Option is a mount option, or nil.
func (s *Session) Option(name string) any { return s.Options[name] }

// Job is the job while open runs (progress for a long open), else nil.
func (s *Session) Job() *Job { return s.job }

// CacheFile is a path inside this mount's cache folder (it survives sessions); its folders are made.
func (s *Session) CacheFile(parts ...string) (string, error) {
	path := filepath.Join(append([]string{s.Cache}, parts...)...)
	return path, os.MkdirAll(filepath.Dir(path), 0o755)
}

// Source is an asset source kind: a value with a Kind ([a-z0-9][a-z0-9-]*, unique among running plugins) and the
// hooks it needs, each an optional interface:
//
//   - Items (ItemLister): every item, for sources small enough to list whole; the SDK keeps the list for the session
//     and answers list and describe from it. A source with an index of its own implements List and Item (Indexer)
//     instead and still gets the SDK's paging.
//   - FetchItem (ItemFetcher): write the item's raw files under into; return their paths (the first is the main
//     file, the others sidecars). A source that must see the whole batch at once implements Fetch (BatchFetcher).
//   - Open (Opener): check the location, set Title / Revision / License / Counts, keep what you need in State.
//     Return Errorf("unavailable", ...) when it cannot be reached (an fs.ErrNotExist becomes that by itself) and
//     Errorf("denied", ...) when credentials are missing.
//   - Describe (Describer), Thumbnail (Thumbnailer), Close (SessionCloser).
//   - Title, Locations ("folder", "file:.<ext>", "url"), Options, Service (default "source-<kind>"), Conformance
//     ({"location": "<relative to the plugin folder>"}): the declaration.
type Source interface {
	Kind() string
}

type (
	Titled     interface{ Title() string }
	Located    interface{ Locations() []string }
	Optioned   interface{ Options() []map[string]any }
	Serviced   interface{ Service() string }
	Conformed  interface{ Conformance() map[string]any }
	Opener     interface{ Open(s *Session) error }
	ItemLister interface {
		Items(s *Session) ([]Item, error)
	}
	Indexer interface {
		List(s *Session, path, query string, types []string) ([]Item, []Folder, error)
		Item(s *Session, id string) (Item, error)
	}
	Describer interface {
		Describe(s *Session, item Item) (Item, error)
	}
	Thumbnailer interface {
		Thumbnail(s *Session, item Item, size int, into string) (string, error)
	}
	ItemFetcher interface {
		FetchItem(s *Session, item Item, into string, job *Job) ([]string, error)
	}
	BatchFetcher interface {
		Fetch(s *Session, items []Item, into string, job *Job) ([]SourceFile, error)
	}
	SessionCloser interface{ Close(s *Session) error }
)

func locationsOf(source Source) []string {
	if l, ok := source.(Located); ok {
		return l.Locations()
	}
	return []string{"folder"}
}

func sourceService(source Source) string {
	if s, ok := source.(Serviced); ok && s.Service() != "" {
		return s.Service()
	}
	return "source-" + source.Kind()
}

func sourceDeclaration(source Source) map[string]any {
	title := source.Kind()
	if t, ok := source.(Titled); ok && t.Title() != "" {
		title = t.Title()
	}
	made := map[string]any{"kind": source.Kind(), "title": title, "service": sourceService(source), "locations": locationsOf(source)}
	if o, ok := source.(Optioned); ok && len(o.Options()) > 0 {
		made["options"] = o.Options()
	}
	if c, ok := source.(Conformed); ok && c.Conformance() != nil {
		made["conformance"] = c.Conformance()
	}
	return made
}

// Browse is the contract's list over a whole list of items: (items, folders) for the folder path. Folders come from
// the items' paths, each with the number of items below it; a query matches every word in the name, at any depth.
func Browse(items []Item, path, query string, types []string) ([]Item, []Folder) {
	path = strings.Trim(path, "/")
	prefix := ""
	if path != "" {
		prefix = path + "/"
	}
	wanted := func(item Item) bool {
		if len(types) == 0 {
			return true
		}
		for _, t := range types {
			if t == item.Type {
				return true
			}
		}
		return false
	}
	words := strings.Fields(strings.ToLower(query))
	here, counts := []Item{}, map[string]int{}
	for _, item := range items {
		if item.Path != path && !strings.HasPrefix(item.Path, prefix) {
			continue
		}
		if len(words) > 0 {
			name := strings.ToLower(item.Name)
			all := wanted(item)
			for _, w := range words {
				all = all && strings.Contains(name, w)
			}
			if all {
				here = append(here, item)
			}
			continue
		}
		if item.Path == path {
			if wanted(item) {
				here = append(here, item)
			}
		} else {
			first := strings.SplitN(item.Path[len(prefix):], "/", 2)[0]
			counts[first]++
		}
	}
	folders := []Folder{}
	if len(words) == 0 {
		names := make([]string, 0, len(counts))
		for name := range counts {
			names = append(names, name)
		}
		sort.Strings(names)
		for _, name := range names {
			count := counts[name]
			folders = append(folders, Folder{Path: prefix + name, Name: name, Count: &count})
		}
	}
	return here, folders
}

// Page is one page of a stable list: the cursor is the number of items already given (a string, as `next` was).
func Page[T any](items []T, cursor any, limit any) ([]T, string, error) {
	number := func(value any, fallback int) (int, error) {
		switch v := value.(type) {
		case nil:
			return fallback, nil
		case float64:
			return int(v), nil
		case int:
			return v, nil
		case string:
			if v == "" {
				return fallback, nil
			}
			return strconv.Atoi(v)
		}
		return 0, fmt.Errorf("not a number")
	}
	start, err1 := number(cursor, 0)
	size, err2 := number(limit, PageSize)
	if err1 != nil || err2 != nil {
		return nil, "", Errorf("bad-params", "cursor / limit: not a number")
	}
	if start < 0 || size < 1 {
		return nil, "", Errorf("bad-params", "cursor / limit: out of range")
	}
	if start > len(items) {
		start = len(items)
	}
	end := start + size
	if end >= len(items) {
		return items[start:], "", nil
	}
	return items[start:end], strconv.Itoa(end), nil
}

type sourceServer struct {
	name     string
	jobs     *Jobs
	mu       sync.Mutex
	kinds    map[string]Source
	sessions map[string]*sessionOf
}

type sessionOf struct {
	source  Source
	session *Session
}

func (s *sourceServer) call(method string, raw json.RawMessage, editor *Editor) (any, error) {
	params := map[string]any{}
	json.Unmarshal(raw, &params)
	if params == nil {
		params = map[string]any{}
	}
	switch method {
	case "poll":
		return s.jobs.Poll(params)
	case "cancel":
		return s.jobs.Cancel(params)
	}
	missing := "not-found"
	if method == "open" {
		missing = "unavailable"
	}
	job := NewJob()
	job.editor = editor
	return s.jobs.RunJob(job, missing, func(job *Job) (any, error) {
		switch method {
		case "open":
			return s.open(params, job)
		case "list":
			return s.list(params)
		case "describe":
			return s.describe(params)
		case "thumbnail":
			return s.thumbnail(params)
		case "fetch":
			return s.fetch(params, job)
		case "close":
			return s.close(params)
		}
		return nil, Errorf("unknown-method", "%s has no method %q", s.name, method)
	})
}

func (s *sourceServer) session(params map[string]any) (*sessionOf, error) {
	handle, err := need(params, "handle")
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	found := s.sessions[handle]
	s.mu.Unlock()
	if found == nil {
		return nil, Errorf("not-found", "unknown handle %q", handle)
	}
	return found, nil
}

func (s *sourceServer) open(params map[string]any, job *Job) (any, error) {
	var source Source
	kind, given := params["kind"].(string)
	s.mu.Lock()
	if given {
		source = s.kinds[kind]
	} else if len(s.kinds) == 1 {
		for _, only := range s.kinds {
			source = only
		}
	}
	kinds := make([]string, 0, len(s.kinds))
	for k := range s.kinds {
		kinds = append(kinds, k)
	}
	s.mu.Unlock()
	if source == nil {
		sort.Strings(kinds)
		return nil, Errorf("bad-params", "kind: %s offers %s, not %q", s.name, strings.Join(kinds, ", "), kind)
	}
	location, err := need(params, "location")
	if err != nil {
		return nil, err
	}
	options := map[string]any{}
	if raw, present := params["options"]; present && raw != nil {
		var ok bool
		if options, ok = raw.(map[string]any); !ok {
			return nil, Errorf("bad-params", "options: an object is needed")
		}
	}
	cache, err := need(params, "cache")
	if err != nil {
		return nil, err
	}
	if info, err := os.Stat(cache); err != nil || !info.IsDir() {
		return nil, Errorf("bad-params", "cache: must be an existing folder")
	}
	session := &Session{Handle: source.Kind() + "-" + randomHex(8), Kind: source.Kind(), Location: location, Options: options, Cache: cache, job: job}
	if opener, ok := source.(Opener); ok {
		if err := opener.Open(session); err != nil {
			return nil, err
		}
	} else {
		url := false
		for _, l := range locationsOf(source) {
			url = url || l == "url"
		}
		if _, err := os.Stat(location); !url && err != nil {
			return nil, Errorf("unavailable", "%s does not exist", location)
		}
	}
	session.job = nil
	if err := job.Check(); err != nil {
		return nil, err
	}
	s.mu.Lock()
	s.sessions[session.Handle] = &sessionOf{source, session}
	s.mu.Unlock()
	result := map[string]any{"handle": session.Handle, "title": session.Title}
	if session.Title == "" {
		result["title"] = lastPart(strings.TrimRight(location, "/"))
	}
	if session.Revision != "" {
		result["revision"] = session.Revision
	}
	if session.License != nil {
		result["license"] = session.License
	}
	if session.Counts != nil {
		result["counts"] = session.Counts
	} else if session.items != nil {
		byType := map[string]int{}
		for _, item := range session.items {
			byType[item.Type]++
		}
		result["counts"] = map[string]any{"items": len(session.items), "byType": byType}
	}
	return result, nil
}

// all is the whole list of a session, asked once and kept in the contract's order (path, name, id).
func all(source Source, session *Session) ([]Item, error) {
	session.mu.Lock()
	defer session.mu.Unlock()
	if session.items == nil {
		lister, ok := source.(ItemLister)
		if !ok {
			return nil, Errorf("plugin-error", "source %s: write Items(session), or List and Item", source.Kind())
		}
		found, err := lister.Items(session)
		if err != nil {
			return nil, err
		}
		sort.SliceStable(found, func(a, b int) bool {
			x, y := found[a], found[b]
			if x.Path != y.Path {
				return x.Path < y.Path
			}
			if nx, ny := strings.ToLower(x.Name), strings.ToLower(y.Name); nx != ny {
				return nx < ny
			}
			return x.ID < y.ID
		})
		session.index = map[string]int{}
		for at, item := range found {
			session.index[item.ID] = at
		}
		if found == nil {
			found = []Item{}
		}
		session.items = found
	}
	return session.items, nil
}

func item(source Source, session *Session, id string) (Item, error) {
	if indexer, ok := source.(Indexer); ok {
		return indexer.Item(session, id)
	}
	items, err := all(source, session)
	if err != nil {
		return Item{}, err
	}
	session.mu.Lock()
	at, found := session.index[id]
	session.mu.Unlock()
	if !found {
		return Item{}, Errorf("not-found", "no item %q in this source", id)
	}
	return items[at], nil
}

func (s *sourceServer) list(params map[string]any) (any, error) {
	found, err := s.session(params)
	if err != nil {
		return nil, err
	}
	path, ok := params["path"].(string)
	if raw, present := params["path"]; present && raw != nil && !ok {
		return nil, Errorf("bad-params", "path: a string, types: an array")
	}
	var types []string
	if raw, present := params["types"]; present && raw != nil {
		list, ok := raw.([]any)
		if !ok {
			return nil, Errorf("bad-params", "path: a string, types: an array")
		}
		for _, t := range list {
			if text, ok := t.(string); ok {
				types = append(types, text)
			}
		}
	}
	query, _ := params["query"].(string)
	path = strings.Trim(path, "/")
	var items []Item
	var folders []Folder
	if indexer, ok := found.source.(Indexer); ok {
		items, folders, err = indexer.List(found.session, path, query, types)
	} else {
		var everything []Item
		if everything, err = all(found.source, found.session); err == nil {
			items, folders = Browse(everything, path, query, types)
		}
	}
	if err != nil {
		return nil, err
	}
	paged, next, err := Page(items, params["cursor"], params["limit"])
	if err != nil {
		return nil, err
	}
	if folders == nil {
		folders = []Folder{}
	}
	if paged == nil {
		paged = []Item{}
	}
	answer := map[string]any{"items": paged, "folders": folders}
	if next != "" {
		answer["next"] = next
	}
	return answer, nil
}

func (s *sourceServer) describe(params map[string]any) (any, error) {
	found, err := s.session(params)
	if err != nil {
		return nil, err
	}
	id, err := need(params, "id")
	if err != nil {
		return nil, err
	}
	one, err := item(found.source, found.session, id)
	if err != nil {
		return nil, err
	}
	if describer, ok := found.source.(Describer); ok {
		if one, err = describer.Describe(found.session, one); err != nil {
			return nil, err
		}
	}
	if one.DependsOn == nil {
		one.DependsOn = []string{}
	}
	return one, nil
}

func (s *sourceServer) thumbnail(params map[string]any) (any, error) {
	found, err := s.session(params)
	if err != nil {
		return nil, err
	}
	id, err := need(params, "id")
	if err != nil {
		return nil, err
	}
	one, err := item(found.source, found.session, id)
	if err != nil {
		return nil, err
	}
	into, err := need(params, "into")
	if err != nil {
		return nil, err
	}
	thumbnailer, ok := found.source.(Thumbnailer)
	if (one.Thumbnail != nil && !*one.Thumbnail) || !ok {
		return map[string]any{"path": nil}, nil
	}
	size := 256
	if number, ok := params["size"].(float64); ok {
		size = int(number)
	}
	path, err := thumbnailer.Thumbnail(found.session, one, size, into)
	if err != nil {
		return nil, err
	}
	if path == "" {
		return map[string]any{"path": nil}, nil
	}
	if !filepath.IsAbs(path) {
		path = filepath.Join(into, path)
	}
	if _, err := inside(into, path, "thumbnail"); err != nil {
		return nil, err
	}
	return map[string]any{"path": path}, nil
}

func (s *sourceServer) fetch(params map[string]any, job *Job) (any, error) {
	found, err := s.session(params)
	if err != nil {
		return nil, err
	}
	raw, ok := params["ids"].([]any)
	if !ok {
		return nil, Errorf("bad-params", "ids: is missing")
	}
	into, err := need(params, "into")
	if err != nil {
		return nil, err
	}
	items := make([]Item, 0, len(raw))
	for _, value := range raw { // an unknown id fails before anything is written
		id, _ := value.(string)
		one, err := item(found.source, found.session, id)
		if err != nil {
			return nil, err
		}
		items = append(items, one)
	}
	if err := os.MkdirAll(into, 0o755); err != nil {
		return nil, err
	}
	var written []SourceFile
	if batch, ok := found.source.(BatchFetcher); ok {
		if written, err = batch.Fetch(found.session, items, into, job); err != nil {
			return nil, err
		}
	} else if fetcher, ok := found.source.(ItemFetcher); ok {
		for done, one := range items {
			job.Progress(float64(done), float64(len(items)), one.Name)
			if err := job.Check(); err != nil {
				return nil, err
			}
			paths, err := fetcher.FetchItem(found.session, one, into, job)
			if err != nil {
				return nil, err
			}
			for position, path := range paths {
				role := "main"
				if position > 0 {
					role = "sidecar"
				}
				written = append(written, SourceFile{ID: one.ID, Path: path, Role: role})
			}
		}
	} else {
		return nil, Errorf("plugin-error", "source %s: write FetchItem(session, item, into, job)", found.source.Kind())
	}
	files := []SourceFile{}
	for _, file := range written {
		relative, err := inside(into, file.Path, "fetch")
		if err != nil {
			return nil, err
		}
		job.Wrote(filepath.Join(into, relative))
		if file.Format == "" {
			file.Format = FormatOf(relative)
		}
		if file.Role == "" {
			file.Role = "main"
		}
		file.Path = relative
		files = append(files, file)
	}
	return map[string]any{"files": files}, nil
}

func (s *sourceServer) close(params map[string]any) (any, error) {
	handle, _ := params["handle"].(string)
	s.mu.Lock()
	found := s.sessions[handle]
	delete(s.sessions, handle)
	s.mu.Unlock()
	if found != nil {
		if closer, ok := found.source.(SessionCloser); ok {
			if err := closer.Close(found.session); err != nil {
				return nil, err
			}
		}
	}
	return map[string]any{}, nil
}

// ---- importers ----

// RawFile is a raw file of an import: a sibling (sidecar) of the main file, or a dependency's.
type RawFile struct {
	Path   string `json:"path"`
	Format string `json:"format"`
	Role   string `json:"role,omitempty"`
}

// DepAsset is an imported file of a dependency: project-relative.
type DepAsset struct {
	Path string `json:"path"`
	Type string `json:"type"`
}

// Dep is what one dependency of the imported item became.
type Dep struct {
	ID     string     `json:"id"`
	Name   string     `json:"name"`
	Type   string     `json:"type"`
	Assets []DepAsset `json:"assets"`
	Raws   []RawFile  `json:"raw"`
}

// Asset is the project-relative path of its imported file of this type ("" = any), or "".
func (d *Dep) Asset(typeName string) string {
	for _, a := range d.Assets {
		if typeName == "" || a.Type == typeName {
			return a.Path
		}
	}
	return ""
}

// Raw is its fetched raw file with this role ("main" when empty; absolute, in the cache), or "".
func (d *Dep) Raw(role string) string {
	if role == "" {
		role = "main"
	}
	for _, r := range d.Raws {
		if r.Role == role || (r.Role == "" && role == "main") {
			return r.Path
		}
	}
	return ""
}

// ImportJob is what Import is given: the contract's params as fields, and helpers that build the answer.
type ImportJob struct {
	*Job
	Params   map[string]any
	Importer string
	File     string // the raw file (read-only: it lives in the cache)
	Format   string
	Into     string // write the engine files here
	Target   string // the project folder Into stands for
	Options  map[string]any
	Item     map[string]any
	Name     string // the item's name: every produced file is named after it
	Source   map[string]any
	Siblings []RawFile // the item's other raw files (sidecars)
	Deps     []Dep
	assets   []map[string]any
	warnings []string
}

func newImportJob(params map[string]any) *ImportJob {
	text := func(key string) string { s, _ := params[key].(string); return s }
	object := func(key string) map[string]any {
		if m, ok := params[key].(map[string]any); ok {
			return m
		}
		return map[string]any{}
	}
	job := &ImportJob{Job: NewJob(), Params: params, Importer: text("importer"), File: text("file"), Into: text("into"),
		Target: strings.Trim(text("target"), "/"), Options: object("options"), Item: object("item"), Source: object("source")}
	job.Format = strings.ToLower(text("format"))
	if job.Format == "" {
		job.Format = FormatOf(job.File)
	}
	job.Name, _ = job.Item["name"].(string)
	if job.Name == "" {
		base := filepath.Base(job.File)
		job.Name = strings.TrimSuffix(base, filepath.Ext(base))
	}
	recode := func(key string, out any) {
		if value, ok := params[key]; ok {
			encoded, _ := json.Marshal(value)
			json.Unmarshal(encoded, out)
		}
	}
	recode("siblings", &job.Siblings)
	recode("deps", &job.Deps)
	return job
}

// Option is an option of the project for this importer, or fallback.
func (j *ImportJob) Option(name string, fallback any) any {
	if value, ok := j.Options[name]; ok && value != nil {
		return value
	}
	return fallback
}

func (j *ImportJob) relative(name string) string {
	if strings.HasPrefix(name, ".") {
		return j.Name + name
	}
	return name
}

// Path is the absolute path of a file to write: Path(".png") is <into>/<item name>.png, Path("textures/a.png") a name
// of your own. It is removed if the job is cancelled. PathAs also names it in the answer.
func (j *ImportJob) Path(name string) (string, error) { return j.PathAs(name, "", false) }

// PathAs is Path that also names the file in the answer (main: the asset that stands for the item).
func (j *ImportJob) PathAs(name, typeName string, main bool) (string, error) {
	relative := j.relative(name)
	full := filepath.Join(j.Into, relative)
	if _, err := inside(j.Into, full, "import"); err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return "", err
	}
	j.Wrote(full)
	if typeName != "" {
		if err := j.Asset(relative, typeName, main); err != nil {
			return "", err
		}
	}
	return full, nil
}

// Write writes data as Path(name), named in the answer with the usual type for its extension.
func (j *ImportJob) Write(name string, data []byte) (string, error) {
	return j.WriteAs(name, data, TypeOf(FormatOf("x"+name)), false)
}

// WriteMain is Write for the asset that stands for the item.
func (j *ImportJob) WriteMain(name string, data []byte) (string, error) {
	return j.WriteAs(name, data, TypeOf(FormatOf("x"+name)), true)
}

// WriteAs writes data as Path(name) with this type.
func (j *ImportJob) WriteAs(name string, data []byte, typeName string, main bool) (string, error) {
	full, err := j.PathAs(name, typeName, main)
	if err != nil {
		return "", err
	}
	return full, os.WriteFile(full, data, 0o644)
}

// Asset names a produced file (absolute, or relative to Into) in the answer.
func (j *ImportJob) Asset(path, typeName string, main bool) error {
	relative, err := inside(j.Into, path, "import")
	if err != nil {
		return err
	}
	entry := map[string]any{"path": relative, "type": typeName}
	if main {
		entry["main"] = true
	}
	kept := j.assets[:0:0]
	for _, a := range j.assets {
		if a["path"] != relative {
			kept = append(kept, a)
		}
	}
	j.assets = append(kept, entry)
	return nil
}

// Warn adds a warning to the answer.
func (j *ImportJob) Warn(text string) { j.warnings = append(j.warnings, text) }

// TargetPath is how a produced file names another one: project-relative (<target>/wood.png).
func (j *ImportJob) TargetPath(relative string) string {
	relative = strings.TrimLeft(relative, "/")
	if j.Target == "" {
		return relative
	}
	return j.Target + "/" + relative
}

// Sibling is the path of the item's other raw file with this format and role ("" = any), or "".
func (j *ImportJob) Sibling(format, role string) string {
	for _, s := range j.Siblings {
		if (format == "" || s.Format == format) && (role == "" || s.Role == role) {
			return s.Path
		}
	}
	return ""
}

// Dep is the dependency with this item id, name (case-insensitive) and type ("" = any), or nil.
func (j *ImportJob) Dep(id, name, typeName string) *Dep {
	for i := range j.Deps {
		d := &j.Deps[i]
		if (id == "" || d.ID == id) && (typeName == "" || d.Type == typeName) && (name == "" || strings.EqualFold(d.Name, name)) {
			return d
		}
	}
	return nil
}

// Probe is the answer of probe: OK, and Type, Details or a Reason.
type Probe struct {
	OK      bool           `json:"ok"`
	Type    string         `json:"type,omitempty"`
	Details map[string]any `json:"details,omitempty"`
	Reason  string         `json:"reason,omitempty"`
}

// Yes and No are the usual probe answers.
func Yes() Probe             { return Probe{OK: true} }
func No(reason string) Probe { return Probe{Reason: reason} }

// Importer turns one foreign format into engine files: ID (unique within the plugin), Formats (file extensions, or
// "<family>.<ext>") and Import. Optional interfaces: Title, Produces (the main asset type, default "other"),
// Version (default "1": change it and assets imported with the old one are offered again), Priority, Service
// (default "import-<id>"), Conformance ({"files": {"<format>": "<relative path>"}}), Probe (cheap: look at the
// header; an error is a "no" with its text as the reason; default yes).
type Importer interface {
	ID() string
	Formats() []string
	Import(job *ImportJob) error
}

type (
	Producer    interface{ Produces() string }
	Versioned   interface{ Version() string }
	Prioritized interface{ Priority() int }
	Prober      interface {
		Probe(file, format string) (Probe, error)
	}
)

func importerService(importer Importer) string {
	if s, ok := importer.(Serviced); ok && s.Service() != "" {
		return s.Service()
	}
	return "import-" + importer.ID()
}

func producesOf(importer Importer) string {
	if p, ok := importer.(Producer); ok && p.Produces() != "" {
		return p.Produces()
	}
	return "other"
}

func importerDeclaration(importer Importer) map[string]any {
	title, version, priority := importer.ID(), "1", 0
	if t, ok := importer.(Titled); ok && t.Title() != "" {
		title = t.Title()
	}
	if v, ok := importer.(Versioned); ok && v.Version() != "" {
		version = v.Version()
	}
	if p, ok := importer.(Prioritized); ok {
		priority = p.Priority()
	}
	made := map[string]any{"id": importer.ID(), "title": title, "service": importerService(importer), "version": version,
		"formats": importer.Formats(), "produces": producesOf(importer), "priority": priority}
	if c, ok := importer.(Conformed); ok && c.Conformance() != nil {
		made["conformance"] = c.Conformance()
	}
	return made
}

type importerServer struct {
	name      string
	jobs      *Jobs
	mu        sync.Mutex
	importers map[string]Importer
}

func (s *importerServer) pick(params map[string]any) (Importer, error) {
	id, given := params["importer"].(string)
	s.mu.Lock()
	defer s.mu.Unlock()
	if given {
		if found := s.importers[id]; found != nil {
			return found, nil
		}
	} else if len(s.importers) == 1 {
		for _, only := range s.importers {
			return only, nil
		}
	}
	ids := make([]string, 0, len(s.importers))
	for k := range s.importers {
		ids = append(ids, k)
	}
	sort.Strings(ids)
	return nil, Errorf("bad-params", "importer: %s offers %s, not %q", s.name, strings.Join(ids, ", "), id)
}

func isFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

func (s *importerServer) call(method string, raw json.RawMessage, editor *Editor) (any, error) {
	params := map[string]any{}
	json.Unmarshal(raw, &params)
	if params == nil {
		params = map[string]any{}
	}
	switch method {
	case "poll":
		return s.jobs.Poll(params)
	case "cancel":
		return s.jobs.Cancel(params)
	case "probe":
		return s.probe(params)
	case "import":
		return s.run(params, editor)
	}
	return nil, Errorf("unknown-method", "%s has no method %q", s.name, method)
}

func (s *importerServer) probe(params map[string]any) (any, error) {
	importer, err := s.pick(params)
	if err != nil {
		return nil, err
	}
	file, err := need(params, "file")
	if err != nil {
		return nil, err
	}
	if !isFile(file) {
		return Probe{Reason: "no such file: " + file}, nil
	}
	answer := Yes()
	if prober, ok := importer.(Prober); ok {
		format, _ := params["format"].(string)
		if format == "" {
			format = FormatOf(file)
		}
		answer, err = func() (answer Probe, err error) {
			defer func() {
				if r := recover(); r != nil {
					answer, err = No(fmt.Sprint(r)), nil
				}
			}()
			return prober.Probe(file, strings.ToLower(format))
		}()
		if err != nil {
			var bus *BusError
			if errors.As(err, &bus) && bus.Code != "plugin-error" {
				return nil, bus
			}
			return Probe{Reason: err.Error()}, nil // a file the importer cannot read is a "no", not a failure
		}
	}
	if answer.OK && answer.Type == "" {
		answer.Type = producesOf(importer)
	}
	if !answer.OK && answer.Reason == "" {
		answer.Reason = "not a file this importer reads"
	}
	return answer, nil
}

func (s *importerServer) run(params map[string]any, editor *Editor) (any, error) {
	importer, err := s.pick(params)
	if err != nil {
		return nil, err
	}
	file, err := need(params, "file")
	if err != nil {
		return nil, err
	}
	into, err := need(params, "into")
	if err != nil {
		return nil, err
	}
	if !isFile(file) {
		return nil, Errorf("not-found", "no such file: %s", file)
	}
	if err := os.MkdirAll(into, 0o755); err != nil {
		return nil, err
	}
	job := newImportJob(params)
	job.editor = editor
	return s.jobs.RunJob(job.Job, "not-found", func(*Job) (any, error) {
		if err := importer.Import(job); err != nil {
			return nil, err
		}
		if len(job.assets) == 0 {
			return nil, Errorf("plugin-error", "importer %s produced no asset", importer.ID())
		}
		main := false
		for _, a := range job.assets {
			main = main || a["main"] == true
		}
		if !main {
			job.assets[0]["main"] = true
		}
		warnings := job.warnings
		if warnings == nil {
			warnings = []string{}
		}
		return map[string]any{"assets": job.assets, "warnings": warnings}, nil
	})
}

// ---- registering on a plugin, and plugin.json ----

type registry struct {
	jobs      *Jobs
	sources   []*sourceServer
	importers []*importerServer
}

func newRegistry() *registry { return &registry{jobs: NewJobs()} }

func (r *registry) addSource(source Source) (*sourceServer, bool) {
	if source.Kind() == "" {
		panic("editor: a source needs a Kind")
	}
	_, lists := source.(ItemLister)
	_, indexes := source.(Indexer)
	_, fetches := source.(ItemFetcher)
	_, batches := source.(BatchFetcher)
	if !lists && !indexes {
		panic(fmt.Sprintf("editor: source %s: write Items(session), or List(session, path, query, types) and Item(session, id)", source.Kind()))
	}
	if !fetches && !batches {
		panic(fmt.Sprintf("editor: source %s: write FetchItem(session, item, into, job) or Fetch(session, items, into, job)", source.Kind()))
	}
	name := sourceService(source)
	for _, s := range r.sources {
		if s.name == name {
			s.mu.Lock()
			s.kinds[source.Kind()] = source
			s.mu.Unlock()
			return s, false
		}
	}
	s := &sourceServer{name: name, jobs: r.jobs, kinds: map[string]Source{source.Kind(): source}, sessions: map[string]*sessionOf{}}
	r.sources = append(r.sources, s)
	return s, true
}

func (r *registry) addImporter(importer Importer) (*importerServer, bool) {
	if importer.ID() == "" || len(importer.Formats()) == 0 {
		panic("editor: an importer needs an ID and Formats")
	}
	name := importerService(importer)
	for _, s := range r.importers {
		if s.name == name {
			s.mu.Lock()
			s.importers[importer.ID()] = importer
			s.mu.Unlock()
			return s, false
		}
	}
	s := &importerServer{name: name, jobs: r.jobs, importers: map[string]Importer{importer.ID(): importer}}
	r.importers = append(r.importers, s)
	return s, true
}

func (r *registry) declarations() map[string][]map[string]any {
	provides, sources, importers := []map[string]any{}, []map[string]any{}, []map[string]any{}
	for _, s := range r.sources {
		provides = append(provides, map[string]any{"service": s.name, "methods": sourceMethods})
		kinds := make([]string, 0, len(s.kinds))
		for k := range s.kinds {
			kinds = append(kinds, k)
		}
		sort.Strings(kinds)
		for _, k := range kinds {
			sources = append(sources, sourceDeclaration(s.kinds[k]))
		}
	}
	for _, s := range r.importers {
		provides = append(provides, map[string]any{"service": s.name, "methods": importerMethods})
		ids := make([]string, 0, len(s.importers))
		for k := range s.importers {
			ids = append(ids, k)
		}
		sort.Strings(ids)
		for _, id := range ids {
			importers = append(importers, importerDeclaration(s.importers[id]))
		}
	}
	return map[string][]map[string]any{"provides": provides, "assetSources": sources, "importers": importers}
}

// Missing is what plugin.json (manifest) lacks or says differently from the declarations, one line each.
func Missing(declarations map[string][]map[string]any, manifest json.RawMessage) []string {
	return missing(declarations, manifest)
}

func missing(wanted map[string][]map[string]any, manifest json.RawMessage) []string {
	var m struct {
		Provides []struct {
			Service string   `json:"service"`
			Methods []string `json:"methods"`
		} `json:"provides"`
		AssetSources []map[string]any `json:"assetSources"`
		Importers    []map[string]any `json:"importers"`
	}
	json.Unmarshal(manifest, &m)
	show := func(v any) string { encoded, _ := json.Marshal(v); return string(encoded) }
	problems := []string{}
	provided := map[string]map[string]bool{}
	for _, p := range m.Provides {
		methods := map[string]bool{}
		for _, name := range p.Methods {
			methods[name] = true
		}
		provided[p.Service] = methods
	}
	for _, entry := range wanted["provides"] {
		service := entry["service"].(string)
		have, ok := provided[service]
		if !ok {
			problems = append(problems, `"provides" needs `+show(entry))
			continue
		}
		var lacking []string
		for _, method := range entry["methods"].([]string) {
			if !have[method] {
				lacking = append(lacking, method)
			}
		}
		if len(lacking) > 0 {
			problems = append(problems, fmt.Sprintf(`"provides": service %s needs the methods %s`, service, strings.Join(lacking, ", ")))
		}
	}
	declared := map[string]map[string]any{}
	for _, s := range m.AssetSources {
		if kind, ok := s["kind"].(string); ok {
			declared[kind] = s
		}
	}
	for _, entry := range wanted["assetSources"] {
		have := declared[entry["kind"].(string)]
		if have == nil {
			problems = append(problems, `"assetSources" needs `+show(entry))
		} else if have["service"] != entry["service"] {
			problems = append(problems, fmt.Sprintf(`"assetSources": kind %s must name the service %s`, entry["kind"], entry["service"]))
		}
	}
	declared = map[string]map[string]any{}
	for _, i := range m.Importers {
		if id, ok := i["id"].(string); ok {
			declared[id] = i
		}
	}
	for _, entry := range wanted["importers"] {
		have := declared[entry["id"].(string)]
		if have == nil {
			problems = append(problems, `"importers" needs `+show(entry))
			continue
		}
		if _, ok := have["version"]; !ok {
			have["version"] = "1"
		}
		for _, key := range []string{"service", "version", "formats", "produces"} {
			if key == "formats" {
				want := append([]string{}, entry["formats"].([]string)...)
				var got []string
				for _, f := range have["formats"].([]any) {
					got = append(got, fmt.Sprint(f))
				}
				sort.Strings(want)
				sort.Strings(got)
				if strings.Join(want, ",") == strings.Join(got, ",") {
					continue
				}
			} else if fmt.Sprint(have[key]) == fmt.Sprint(entry[key]) {
				continue
			}
			problems = append(problems, fmt.Sprintf(`"importers": %s must say "%s": %s`, entry["id"], key, show(entry[key])))
		}
	}
	return problems
}
