/* Copyright © 2021-2026 Voxgig Ltd, MIT License. */

package model

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func writeFile(t *testing.T, dir, name, content string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func containsErr(errs []error, sub string) bool {
	for _, e := range errs {
		if strings.Contains(e.Error(), sub) {
			return true
		}
	}
	return false
}

// End-to-end: New().Run() unifies the model, writes the JSON, and runs a
// registered action that sees the resolved model.
func TestModelRun(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, "m.aontu", "service: { name: 'orders', port: *8080 | integer }\n")

	var saw string
	m := New(ModelSpec{
		Path: filepath.Join(dir, "m.aontu"),
		Base: dir,
		Actions: map[string]ActionDef{
			"env": {Run: func(model map[string]any, b *Build, ctx *BuildContext) ActionResult {
				svc := model["service"].(map[string]any)
				saw = fmt.Sprintf("PORT=%v", svc["port"])
				return ActionResult{OK: true}
			}},
		},
	})
	br := m.Run()
	if !br.OK {
		t.Fatalf("model run failed: %v", br.Errs)
	}
	if saw != "PORT=8080" {
		t.Fatalf("action saw %q", saw)
	}
	if _, err := os.Stat(filepath.Join(dir, "m.json")); err != nil {
		t.Fatalf("model JSON not written: %v", err)
	}
}

// Watch mode rebuilds when an imported source file changes.
func TestWatchRebuild(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, "m.aontu", "val: @\"./zed.aontu\"\n")
	writeFile(t, dir, "zed.aontu", "2")

	var mu sync.Mutex
	var last any
	m := New(ModelSpec{
		Path: filepath.Join(dir, "m.aontu"),
		Base: dir,
		Idle: 60 * time.Millisecond,
		Actions: map[string]ActionDef{
			"capture": {Step: StepPost, Run: func(model map[string]any, b *Build, ctx *BuildContext) ActionResult {
				mu.Lock()
				last = model["val"]
				mu.Unlock()
				return ActionResult{OK: true}
			}},
		},
	})

	br := m.Start()
	defer m.Stop()
	if !br.OK {
		t.Fatalf("initial build failed: %v", br.Errs)
	}

	read := func() any { mu.Lock(); defer mu.Unlock(); return last }
	if read() != int64(2) {
		t.Fatalf("initial val = %#v", read())
	}

	// Let the watcher settle, then change the imported file.
	time.Sleep(120 * time.Millisecond)
	writeFile(t, dir, "zed.aontu", "7")

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		if read() == int64(7) {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}
	if read() != int64(7) {
		t.Fatalf("after change val = %#v", read())
	}
}

// Adding a new model source file under the base directory changes the watch
// snapshot and triggers a rebuild.
func TestWatchDetectsNewFile(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, "m.aontu", "x: 1\n")

	var mu sync.Mutex
	var runs int
	m := New(ModelSpec{
		Path: filepath.Join(dir, "m.aontu"),
		Base: dir,
		Idle: 60 * time.Millisecond,
		Actions: map[string]ActionDef{
			"count": {Step: StepPost, Run: func(_ map[string]any, _ *Build, _ *BuildContext) ActionResult {
				mu.Lock()
				runs++
				mu.Unlock()
				return ActionResult{OK: true}
			}},
		},
	})

	br := m.Start()
	defer m.Stop()
	if !br.OK {
		t.Fatalf("initial build failed: %v", br.Errs)
	}

	read := func() int { mu.Lock(); defer mu.Unlock(); return runs }
	initial := read()

	// Let the watcher settle, then add a new source file.
	time.Sleep(120 * time.Millisecond)
	writeFile(t, dir, "extra.aontu", "y: 2\n")

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		if read() > initial {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}
	if read() <= initial {
		t.Fatalf("adding a source file did not trigger a rebuild (runs=%d)", read())
	}
}

// With config disabled, Start watches the model directly: the initial build
// writes the model JSON, no .model-config is created, and Stop releases the
// watcher cleanly.
func TestStartWithoutConfig(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, "m.aontu", "a: 1\n")

	disabled := false
	m := New(ModelSpec{
		Path:   filepath.Join(dir, "m.aontu"),
		Base:   dir,
		Config: &disabled,
		Idle:   60 * time.Millisecond,
	})

	br := m.Start()
	defer m.Stop()
	if !br.OK {
		t.Fatalf("start failed: %v", br.Errs)
	}
	if _, err := os.Stat(filepath.Join(dir, "m.json")); err != nil {
		t.Fatalf("model.json not written: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, ".model-config")); !os.IsNotExist(err) {
		t.Fatal(".model-config should not be created when config is disabled")
	}
	if m.Config() != nil {
		t.Fatal("Config() should be nil when config is disabled")
	}
}

// Without a Base, the model reads its config and writes its JSON beside the
// root file, and the config's actions run.
func TestModelBaseDefaultsFromPath(t *testing.T) {
	dir := t.TempDir()
	mdir := filepath.Join(dir, "model")
	cdir := filepath.Join(mdir, ".model-config")
	if err := os.MkdirAll(cdir, 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, mdir, "model.aontu", "a: 1\n")
	writeFile(t, cdir, "model-config.aontu", "sys: model: action: { hello: load: 'x' }\n")

	ran := false
	m := New(ModelSpec{
		Path: filepath.Join(mdir, "model.aontu"),
		Actions: map[string]ActionDef{"hello": {Run: func(map[string]any, *Build, *BuildContext) ActionResult {
			ran = true
			return ActionResult{OK: true}
		}}},
	})
	if br := m.Run(); !br.OK {
		t.Fatalf("run failed: %v", br.Errs)
	}
	if !ran {
		t.Fatal("the config's action did not run")
	}
	for _, f := range []string{"model.json", filepath.Join(".model-config", "model-config.json")} {
		if _, err := os.Stat(filepath.Join(mdir, f)); err != nil {
			t.Fatalf("%s not written beside the root file: %v", f, err)
		}
	}
	if m.Build().Base != mdir {
		t.Fatalf("base = %q, want %q", m.Build().Base, mdir)
	}
}

type recordLog struct {
	mu     sync.Mutex
	points []string
}

func (l *recordLog) add(point string) { l.mu.Lock(); l.points = append(l.points, point); l.mu.Unlock() }

func (l *recordLog) Info(point, _ string)                  { l.add(point) }
func (l *recordLog) Debug(point, _ string)                 { l.add(point) }
func (l *recordLog) Error(point string, _ error, _ string) { l.add(point) }

func (l *recordLog) has(point string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, p := range l.points {
		if p == point {
			return true
		}
	}
	return false
}

// A Log passed in the spec receives the build's output.
func TestModelUsesGivenLog(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, "m.aontu", "a: 1\n")
	log := &recordLog{}
	off := false
	m := New(ModelSpec{Path: filepath.Join(dir, "m.aontu"), Config: &off, Log: log})
	if br := m.Run(); !br.OK {
		t.Fatalf("run failed: %v", br.Errs)
	}
	if !log.has("write-model") {
		t.Fatalf("the given log saw %v", log.points)
	}
}

// The Idle option sets the quiet period the watcher waits for after a change.
func TestModelIdleDelaysRebuild(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, "m.aontu", "val: 1\n")

	var mu sync.Mutex
	var last any
	m := New(ModelSpec{
		Path: filepath.Join(dir, "m.aontu"),
		Idle: 800 * time.Millisecond,
		Actions: map[string]ActionDef{
			"capture": {Run: func(model map[string]any, _ *Build, _ *BuildContext) ActionResult {
				mu.Lock()
				last = model["val"]
				mu.Unlock()
				return ActionResult{OK: true}
			}},
		},
	})
	read := func() any { mu.Lock(); defer mu.Unlock(); return last }

	if br := m.Start(); !br.OK {
		t.Fatalf("initial build failed: %v", br.Errs)
	}
	defer m.Stop()

	writeFile(t, dir, "m.aontu", "val: 2\n")
	time.Sleep(400 * time.Millisecond)
	if read() != int64(1) {
		t.Fatalf("rebuilt before the idle period: val = %#v", read())
	}

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) && read() != int64(2) {
		time.Sleep(30 * time.Millisecond)
	}
	if read() != int64(2) {
		t.Fatalf("no rebuild after the idle period: val = %#v", read())
	}
}

// The model file is written after the actions, so a failed action leaves the
// previous model file in place, with or without a pre reload.
func TestFailedBuildKeepsThePreviousModelFile(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, "m.aontu", "a: 1\n")
	out := filepath.Join(dir, "m.json")

	actions := map[string]ActionDef{
		"pre": {Step: StepPre, Run: func(map[string]any, *Build, *BuildContext) ActionResult {
			return ActionResult{OK: true, Reload: true}
		}},
		"gen": {Run: func(model map[string]any, _ *Build, _ *BuildContext) ActionResult {
			if model["a"] == int64(2) {
				return ActionResult{Why: "a is 2"}
			}
			return ActionResult{OK: true}
		}},
	}
	run := func() *BuildResult {
		return New(ModelSpec{Path: filepath.Join(dir, "m.aontu"), Actions: actions}).Run()
	}

	if br := run(); !br.OK {
		t.Fatalf("first run failed: %v", br.Errs)
	}
	before, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}

	writeFile(t, dir, "m.aontu", "a: 2\n")
	if br := run(); br.OK || !containsErr(br.Errs, "a is 2") {
		t.Fatalf("second run: ok=%v errs=%v", br.OK, br.Errs)
	}
	after, _ := os.ReadFile(out)
	if string(after) != string(before) {
		t.Fatalf("a failed build changed the model file:\n%s", after)
	}

	writeFile(t, dir, "m.aontu", "a: 3\n")
	if br := run(); !br.OK {
		t.Fatalf("third run failed: %v", br.Errs)
	}
	if now, _ := os.ReadFile(out); !strings.Contains(string(now), `"a": 3`) {
		t.Fatalf("model file not updated: %s", now)
	}
}

// An action may change the model it is handed, and a later action sees the
// change. The model file holds the model as resolved.
func TestModelFileHoldsTheModelAsResolved(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, "m.aontu", "a: 1\nb: c: 2\n")

	var seen string
	actions := map[string]ActionDef{
		"mark": {Run: func(model map[string]any, _ *Build, _ *BuildContext) ActionResult {
			model["added"] = 1
			delete(model, "a")
			model["b"].(map[string]any)["c"] = 9
			return ActionResult{OK: true}
		}},
		"read": {Run: func(model map[string]any, _ *Build, _ *BuildContext) ActionResult {
			data, _ := marshalModel(model)
			seen = string(data)
			return ActionResult{OK: true}
		}},
	}
	br := New(ModelSpec{
		Path: filepath.Join(dir, "m.aontu"), Actions: actions, Order: []string{"mark", "read"},
	}).Run()
	if !br.OK {
		t.Fatalf("run failed: %v", br.Errs)
	}

	if want := "{\n  \"added\": 1,\n  \"b\": {\n    \"c\": 9\n  }\n}"; seen != want {
		t.Fatalf("the second action saw:\n%s", seen)
	}
	file, err := os.ReadFile(filepath.Join(dir, "m.json"))
	if err != nil {
		t.Fatal(err)
	}
	if want := "{\n  \"a\": 1,\n  \"b\": {\n    \"c\": 2\n  }\n}"; string(file) != want {
		t.Fatalf("the model file holds:\n%s", file)
	}
}

// The state actions share is not where the build keeps the model's bytes.
func TestBuildStateCannotReplaceTheModelFile(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, "m.aontu", "a: 1\n")

	ran := false
	actions := map[string]ActionDef{
		"claim": {Run: func(_ map[string]any, _ *Build, ctx *BuildContext) ActionResult {
			ran = true
			ctx.State["snapshot"] = []byte("not json")
			return ActionResult{OK: true}
		}},
	}
	br := New(ModelSpec{Path: filepath.Join(dir, "m.aontu"), Actions: actions}).Run()
	if !br.OK || !ran {
		t.Fatalf("run failed: ok=%v ran=%v %v", br.OK, ran, br.Errs)
	}

	file, err := os.ReadFile(filepath.Join(dir, "m.json"))
	if err != nil {
		t.Fatal(err)
	}
	if want := "{\n  \"a\": 1\n}"; string(file) != want {
		t.Fatalf("the model file holds:\n%s", file)
	}
}
