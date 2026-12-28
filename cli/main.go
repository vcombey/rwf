// The installed executable carries the same framework and scripts as the checkout.
package main

import (
	"bytes"
	"crypto/sha256"
	_ "embed"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

//go:embed framework.tar.gz
var bundle []byte

//go:embed install.sh
var installer string

var version string

func unpack() (string, error) {
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	base := filepath.Join(cache, "rwf", "versions")
	dir := filepath.Join(base, fmt.Sprintf("%x", sha256.Sum256(bundle)))
	launcher := filepath.Join(dir, "rwf")
	if _, err := os.Stat(launcher); err == nil {
		return launcher, nil
	}
	if err := os.MkdirAll(base, 0700); err != nil {
		return "", err
	}
	tmp, err := os.MkdirTemp(base, ".unpack-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(tmp)
	cmd := exec.Command("tar", "-xzf", "-", "-C", tmp)
	cmd.Stdin, cmd.Stderr = bytes.NewReader(bundle), os.Stderr
	if err := cmd.Run(); err != nil {
		return "", err
	}
	// A concurrent first invocation can finish installing the same bundle.
	if err := os.Rename(tmp, dir); err != nil {
		if _, statErr := os.Stat(launcher); statErr != nil {
			return "", err
		}
	}
	return launcher, nil
}

func run() error {
	if len(os.Args) == 2 {
		switch os.Args[1] {
		case "version", "--version":
			fmt.Println("rwf", version)
			return nil
		case "update":
			exe, err := os.Executable()
			if err != nil {
				return err
			}
			return syscall.Exec("/bin/bash", []string{"bash", "-c", installer, "rwf", exe}, os.Environ())
		}
	}
	launcher, err := unpack()
	if err != nil {
		return err
	}
	return syscall.Exec(launcher, append([]string{launcher}, os.Args[1:]...), os.Environ())
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "rwf:", err)
		os.Exit(1)
	}
}
