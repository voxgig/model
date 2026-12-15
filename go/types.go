/* Copyright © 2021-2026 Voxgig Ltd, MIT License. */

package model

import (
	"fmt"
	"time"
)

type Step string

const (
	StepPre  Step = "pre"
	StepPost Step = "post"
	StepAll  Step = "all"
)

// BuildContext carries the current phase and shared state through one build.
type BuildContext struct {
	Step  Step
	Watch bool
	State map[string]any
}

type ProducerResult struct {
	OK     bool
	Name   string
	Step   Step
	Active bool
	Reload bool
	Errs   []error
	Runlog []string
}

type Producer func(b *Build, ctx *BuildContext) ProducerResult

// ProducerDef pairs a producer with a (currently informational) path scope.
type ProducerDef struct {
	Path  string
	Build Producer
}

type BuildResult struct {
	OK        bool
	Errs      []error
	Runlog    []string
	Producers []ProducerResult

	build *Build
}

// Build returns the underlying Build (may be nil for a synthesized result).
func (r *BuildResult) Build() *Build {
	if r == nil {
		return nil
	}
	return r.build
}

// Action is a project-local generator run by LocalProducer. It receives the
// unified model and the build, and reports whether it succeeded and whether
// the model should be re-resolved.
type Action func(model map[string]any, b *Build, ctx *BuildContext) ActionResult

// ActionResult reports an action's outcome. When OK is false, Why and Err
// say why, and the build records an *ActionError carrying them.
type ActionResult struct {
	OK     bool
	Reload bool
	Why    string
	Err    error
}

// ActionError is the build error for an action that returned OK false.
type ActionError struct {
	Action string
	Why    string
	Err    error
}

func (e *ActionError) Error() string {
	msg := fmt.Sprintf("model action %q returned ok: false", e.Action)
	if e.Why != "" {
		msg += ": " + e.Why
	}
	if e.Err != nil {
		msg += ": " + e.Err.Error()
	}
	return msg
}

// Unwrap returns the error the action returned, if any.
func (e *ActionError) Unwrap() error { return e.Err }

// ActionDef registers an Action to run in a given step. Unlike the
// TypeScript port, which loads actions dynamically from a config file, Go
// actions are registered programmatically (Go cannot load code at runtime).
type ActionDef struct {
	Run  Action
	Step Step
}

type WatchModes struct {
	Mod bool
	Add bool
	Rem bool
}

type BuildSpec struct {
	Name     string
	Path     string
	Base     string
	Res      []ProducerDef
	Resolver Resolver
	Args     map[string]any
	Dryrun   bool
	FS       FS
	Actions  map[string]ActionDef
	Order    []string
	Idle     time.Duration
	Watch    WatchModes
	Log      Log
}

type ModelSpec struct {
	Path     string
	Base     string
	Args     map[string]any
	Dryrun   bool
	Resolver Resolver
	Actions  map[string]ActionDef
	Order    []string
	Idle     time.Duration
	Watch    WatchModes
	Log      Log

	Config *bool
}
