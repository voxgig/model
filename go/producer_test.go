/* Copyright © 2021-2026 Voxgig Ltd, MIT License. */

package model

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// ModelProducer writes the model JSON and skips the write when unchanged.
func TestModelProducerWritesAndSkips(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "m.aontu")
	writeFile(t, dir, "m.aontu", "a: 1\nb: 2\n")

	build := func() *Build {
		return NewBuild(BuildSpec{Path: path, Base: dir,
			Res: []ProducerDef{{Path: "/", Build: ModelProducer}}})
	}

	if br := build().Run(false); !br.OK {
		t.Fatalf("build failed: %v", br.Errs)
	}
	out := filepath.Join(dir, "m.json")
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatal(err)
	}
	if got["a"] != float64(1) || got["b"] != float64(2) {
		t.Fatalf("unexpected model.json: %s", data)
	}

	info1, _ := os.Stat(out)
	time.Sleep(15 * time.Millisecond)
	if br := build().Run(false); !br.OK {
		t.Fatalf("second build failed: %v", br.Errs)
	}
	info2, _ := os.Stat(out)
	if !info1.ModTime().Equal(info2.ModTime()) {
		t.Fatal("model.json rewritten despite unchanged content")
	}
}

// Actions run in the configured order.
func TestLocalProducerOrder(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "m.aontu")
	writeFile(t, dir, "m.aontu", "x: 1\n")

	var order []string
	mk := func(name string) ActionDef {
		return ActionDef{Run: func(model map[string]any, b *Build, ctx *BuildContext) ActionResult {
			order = append(order, name)
			return ActionResult{OK: true}
		}}
	}
	b := NewBuild(BuildSpec{
		Path: path, Base: dir,
		Actions: map[string]ActionDef{"a": mk("a"), "b": mk("b"), "c": mk("c")},
		Order:   []string{"c", "a", "b"},
		Res:     []ProducerDef{{Path: "/", Build: LocalProducer}},
	})
	if br := b.Run(false); !br.OK {
		t.Fatalf("build failed: %v", br.Errs)
	}
	if strings.Join(order, ",") != "c,a,b" {
		t.Fatalf("action order = %v", order)
	}
}

// An order entry naming an unregistered action fails clearly.
func TestUnknownAction(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "m.aontu")
	writeFile(t, dir, "m.aontu", "x: 1\n")

	b := NewBuild(BuildSpec{
		Path: path, Base: dir,
		Actions: map[string]ActionDef{
			"real": {Run: func(map[string]any, *Build, *BuildContext) ActionResult {
				return ActionResult{OK: true}
			}},
		},
		Order: []string{"real", "ghost"},
		Res:   []ProducerDef{{Path: "/", Build: LocalProducer}},
	})
	br := b.Run(false)
	if br.OK {
		t.Fatal("expected failure for unknown action")
	}
	if !containsErr(br.Errs, "ghost") {
		t.Fatalf("errors = %v", br.Errs)
	}
}

// A failed action names itself and its reason in the build's errors, and
// stops the actions after it.
func TestFailedActionIsRecorded(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, "m.aontu", "x: 1\n")

	boom := errors.New("boom")
	var ran []string
	act := func(name string, res ActionResult) ActionDef {
		return ActionDef{Run: func(map[string]any, *Build, *BuildContext) ActionResult {
			ran = append(ran, name)
			return res
		}}
	}
	b := NewBuild(BuildSpec{
		Path: filepath.Join(dir, "m.aontu"), Base: dir,
		Actions: map[string]ActionDef{
			"first": act("first", ActionResult{OK: true}),
			"gen":   act("gen", ActionResult{Why: "no definition", Err: boom}),
			"last":  act("last", ActionResult{OK: true}),
		},
		Order: []string{"first", "gen", "last"},
		Res:   []ProducerDef{{Path: "/", Build: LocalProducer}},
	})
	br := b.Run(false)
	if br.OK {
		t.Fatal("expected the build to fail")
	}
	if strings.Join(ran, ",") != "first,gen" {
		t.Fatalf("ran %v", ran)
	}
	if len(br.Errs) != 1 {
		t.Fatalf("errors = %v", br.Errs)
	}
	want := `model action "gen" returned ok: false: no definition: boom`
	if br.Errs[0].Error() != want {
		t.Fatalf("error = %q, want %q", br.Errs[0], want)
	}
	var ae *ActionError
	if !errors.As(br.Errs[0], &ae) || ae.Action != "gen" || ae.Why != "no definition" {
		t.Fatalf("not an ActionError naming gen: %#v", br.Errs[0])
	}
	if !errors.Is(br.Errs[0], boom) {
		t.Fatal("the action's own error should be wrapped")
	}

	bare := NewBuild(BuildSpec{
		Path: filepath.Join(dir, "m.aontu"), Base: dir,
		Actions: map[string]ActionDef{"gen": act("gen", ActionResult{})},
		Res:     []ProducerDef{{Path: "/", Build: LocalProducer}},
	})
	if br := bare.Run(false); br.OK || len(br.Errs) != 1 ||
		br.Errs[0].Error() != `model action "gen" returned ok: false` {
		t.Fatalf("bare failure: ok=%v errs=%v", br.OK, br.Errs)
	}
}

// A dry run redirects b.FS to memory and nothing else: an action writing
// with os.WriteFile still writes to disk.
func TestDryrunRedirectsBuildFSOnly(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, "m.aontu", "x: 1\n")

	viaFS := filepath.Join(dir, "via-build-fs.txt")
	viaOS := filepath.Join(dir, "via-os.txt")
	var dry bool
	b := NewBuild(BuildSpec{
		Path: filepath.Join(dir, "m.aontu"), Base: dir, Dryrun: true,
		Actions: map[string]ActionDef{
			"gen": {Run: func(_ map[string]any, b *Build, _ *BuildContext) ActionResult {
				dry = b.Dryrun
				if err := b.FS.WriteFile(viaFS, []byte("x"), 0o644); err != nil {
					return ActionResult{Err: err}
				}
				return ActionResult{OK: nil == os.WriteFile(viaOS, []byte("x"), 0o644)}
			}},
		},
		Order: []string{"gen"},
		Res:   []ProducerDef{{Path: "/", Build: LocalProducer}},
	})
	if br := b.Run(false); !br.OK {
		t.Fatalf("build failed: %v", br.Errs)
	}
	if !dry {
		t.Fatal("b.Dryrun should be true in a dry run")
	}
	if _, err := os.Stat(viaFS); !os.IsNotExist(err) {
		t.Fatal("b.FS wrote to disk in a dry run")
	}
	if _, err := os.Stat(viaOS); err != nil {
		t.Fatal("os.WriteFile should still reach disk in a dry run")
	}
	if data, err := b.FS.ReadFile(viaFS); err != nil || string(data) != "x" {
		t.Fatalf("b.FS should read back its own write: %q %v", data, err)
	}
}
