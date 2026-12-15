/* Copyright © 2021-2026 Voxgig Ltd, MIT License. */

package main

import (
	"bytes"
	"flag"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func write(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestCLIWritesModel(t *testing.T) {
	dir := t.TempDir()
	root := filepath.Join(dir, "m.aontu")
	write(t, root, "a: 1\nb: 2\n")

	var out bytes.Buffer
	if code := run([]string{"-g", "silent", root}, &out); code != 0 {
		t.Fatalf("exit %d: %s", code, out.String())
	}
	if _, err := os.Stat(filepath.Join(dir, "m.json")); err != nil {
		t.Fatalf("model JSON not written: %v", err)
	}
}

func TestCLINoConfigSkipsConfig(t *testing.T) {
	dir := t.TempDir()
	root := filepath.Join(dir, "m.aontu")
	write(t, root, "a: 1\n")

	var out bytes.Buffer
	if code := run([]string{"-no-config", "-g", "silent", root}, &out); code != 0 {
		t.Fatalf("exit %d: %s", code, out.String())
	}
	if _, err := os.Stat(filepath.Join(dir, "m.json")); err != nil {
		t.Fatalf("model JSON not written: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, ".model-config")); !os.IsNotExist(err) {
		t.Fatal("-no-config should not create .model-config")
	}
}

// -no-config writes a model built WITHOUT the configured actions, and a
// reduced model is still a valid one - nothing downstream fails on it. The
// warning is the only thing standing between that and a committed model
// missing whatever the actions contribute, so pin it.
func TestCLINoConfigWarnsWhenItWrites(t *testing.T) {
	dir := t.TempDir()
	root := filepath.Join(dir, "m.aontu")
	write(t, root, "a: 1\n")

	var out bytes.Buffer
	if code := run([]string{"-no-config", "-g", "silent", root}, &out); code != 0 {
		t.Fatalf("exit %d: %s", code, out.String())
	}
	if !strings.Contains(out.String(), "WARNING: -no-config") {
		t.Fatalf("writing with -no-config must warn, got: %s", out.String())
	}

	// ... and stays quiet when the run writes nothing, which is the mode
	// the warning points at.
	var dry bytes.Buffer
	if code := run([]string{"-no-config", "-y", "-g", "silent", root}, &dry); code != 0 {
		t.Fatalf("exit %d: %s", code, dry.String())
	}
	if strings.Contains(dry.String(), "WARNING") {
		t.Fatalf("-no-config -y writes nothing, so must not warn: %s", dry.String())
	}

	// No flag, no warning: it must not become noise on every build.
	var plain bytes.Buffer
	if code := run([]string{"-g", "silent", root}, &plain); code != 0 {
		t.Fatalf("exit %d: %s", code, plain.String())
	}
	if strings.Contains(plain.String(), "WARNING") {
		t.Fatalf("an ordinary build must not warn: %s", plain.String())
	}
}

func TestCLIDryrunWritesNothing(t *testing.T) {
	dir := t.TempDir()
	root := filepath.Join(dir, "m.aontu")
	write(t, root, "a: 1\n")

	var out bytes.Buffer
	if code := run([]string{"-y", "-g", "silent", root}, &out); code != 0 {
		t.Fatalf("exit %d: %s", code, out.String())
	}
	if _, err := os.Stat(filepath.Join(dir, "m.json")); !os.IsNotExist(err) {
		t.Fatal("dryrun wrote m.json to disk")
	}
}

func TestCLIMissingFile(t *testing.T) {
	var out bytes.Buffer
	code := run([]string{filepath.Join(t.TempDir(), "nope.aontu")}, &out)
	if code == 0 {
		t.Fatal("expected non-zero exit for missing file")
	}
	if !strings.Contains(out.String(), "does not exist") {
		t.Fatalf("stderr = %q", out.String())
	}
}

func TestCLINoArgs(t *testing.T) {
	var out bytes.Buffer
	if code := run(nil, &out); code != 1 {
		t.Fatalf("exit %d, want 1", code)
	}
}

func TestCLIBadModel(t *testing.T) {
	dir := t.TempDir()
	root := filepath.Join(dir, "m.aontu")
	write(t, root, "x: 1\nx: 2\n")

	var out bytes.Buffer
	code := run([]string{"-g", "silent", root}, &out)
	if code != 1 {
		t.Fatalf("exit %d, want 1", code)
	}
	if !strings.Contains(out.String(), "ERROR") {
		t.Fatalf("stderr = %q", out.String())
	}
}

func TestCLIInit(t *testing.T) {
	dir := t.TempDir()

	var out bytes.Buffer
	if code := run([]string{"init", dir}, &out); code != 0 {
		t.Fatalf("init exit %d: %s", code, out.String())
	}
	if !strings.Contains(out.String(), "created:") {
		t.Fatalf("init output = %q", out.String())
	}
	root := filepath.Join(dir, "model", "model.aontu")
	if _, err := os.Stat(root); err != nil {
		t.Fatalf("init did not scaffold the model: %v", err)
	}

	// The scaffold should then build through the CLI.
	var out2 bytes.Buffer
	if code := run([]string{"-g", "silent", root}, &out2); code != 0 {
		t.Fatalf("building the scaffold exit %d: %s", code, out2.String())
	}
}

// The usage line and the flag list name every flag the parser accepts.
func TestUsageNamesEveryFlag(t *testing.T) {
	var out bytes.Buffer
	fs, _ := newFlags(&out)
	fs.Usage()
	usage := out.String()
	line := strings.SplitN(usage, "\n", 2)[0]
	n := 0
	fs.VisitAll(func(f *flag.Flag) {
		n++
		if !strings.Contains(line, "[-"+f.Name) {
			t.Errorf("usage line omits -%s: %s", f.Name, line)
		}
		if !strings.Contains(usage, "  -"+f.Name) {
			t.Errorf("usage omits the description of -%s", f.Name)
		}
	})
	if n == 0 {
		t.Fatal("no flags visited")
	}
	if !strings.Contains(usage, docsURL) {
		t.Errorf("usage omits %s", docsURL)
	}

	var help bytes.Buffer
	run([]string{"-h"}, &help)
	if help.String() != usage {
		t.Errorf("-h prints something other than the usage:\n%s", help.String())
	}
}
