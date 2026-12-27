//go:build workbench_native_test && (darwin || windows)

// Package scripts provides fixtures only for the native window tests.
package scripts

import _ "embed"

//go:embed check-native-window.js
var NativeCheck string

//go:embed workbench-metrics.mjs
var NativeMetrics string
