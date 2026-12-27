//go:build ignore

// Run after MyGo has assembled the Windows distribution. The ZIP uses the
// staged allowlist, keeping the installer and portable runner identical.
package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"debug/pe"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"
)

func main() {
	if err := packageWindows(os.Args[1], os.Args[2]); err != nil {
		log.Fatal(err)
	}
}
func packageWindows(dir, stage string) error {
	app := filepath.Join(dir, "Test.exe")
	executable, err := pe.Open(app)
	if err != nil {
		return err
	}
	executable.Close()
	if executable.Machine != pe.IMAGE_FILE_MACHINE_AMD64 || executable.Section(".rsrc") == nil {
		return fmt.Errorf("Test.exe 缺少 x64 程序或 Windows 资源")
	}
	name := "Test-windows-x64.zip"
	f, err := os.CreateTemp(dir, ".archive-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	archive := zip.NewWriter(f)
	paths := []string{"Test.exe", "icon.png", ".mygo-files"}
	if err = fs.WalkDir(os.DirFS(stage), ".", func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		if !entry.Type().IsRegular() {
			return fmt.Errorf("意外的安装资源 %s", path)
		}
		paths = append(paths, path)
		return nil
	}); err != nil {
		return err
	}
	for _, p := range paths {
		path := filepath.Join(dir, p)
		info, err := os.Lstat(path)
		if err != nil || !info.Mode().IsRegular() {
			return fmt.Errorf("缺少打包文件 %s", p)
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if strings.HasPrefix(p, "runner/") || strings.HasSuffix(p, ".html") {
			expected, err := os.ReadFile(filepath.Join(stage, p))
			if err != nil || !bytes.Equal(data, expected) {
				return fmt.Errorf("打包资源不匹配 %s", p)
			}
		}
		header, err := zip.FileInfoHeader(info)
		if err != nil {
			return err
		}
		header.Name, header.Method = p, zip.Deflate
		writer, err := archive.CreateHeader(header)
		if err != nil {
			return err
		}
		if _, err = writer.Write(data); err != nil {
			return err
		}
	}
	if err = archive.Close(); err != nil {
		return err
	}
	if err = f.Chmod(0644); err != nil {
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	if err = os.Rename(f.Name(), filepath.Join(dir, name)); err != nil {
		return err
	}
	installers, err := filepath.Glob(filepath.Join(dir, "*-setup-*-amd64.exe"))
	if err != nil {
		return err
	}
	var checksums strings.Builder
	for _, path := range append(installers, filepath.Join(dir, name), app) {
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		fmt.Fprintf(&checksums, "%x  %s\n", sha256.Sum256(data), filepath.Base(path))
	}
	fmt.Println("已验证 Windows x64 程序与执行资源，生成", filepath.Join(dir, name))
	return os.WriteFile(filepath.Join(dir, "SHA256SUMS.txt"), []byte(checksums.String()), 0644)
}
