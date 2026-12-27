//go:build !windows

package main

import (
	"os"
	"testing"
)

func checkPrivateFile(t *testing.T, path string) {
	t.Helper()
	if info, err := os.Stat(path); err != nil || info.Mode().Perm()&0077 != 0 {
		t.Fatal("unexpected permissions on private file", err)
	}
}
