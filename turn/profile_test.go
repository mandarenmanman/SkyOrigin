package main

import (
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestHostUsesLocalPortAndGuestsUseMappedPort(t *testing.T) {
	const listen = "127.0.0.1:0"
	for _, mode := range []string{"udp", "tcp", "both"} {
		s, err := start(listen, "192.0.2.1", mode, 4, time.Minute)
		if err != nil {
			t.Fatal(err)
		}
		defer s.server.Close()
		h := s.hostProfile(listen)
		expected := "udp"
		if mode == "tcp" {
			expected = "tcp"
		}
		if len(h.URLs) != 1 || !strings.HasPrefix(h.URLs[0], "turn:127.0.0.1:") || !strings.HasSuffix(h.URLs[0], "?transport="+expected) {
			t.Fatal(mode)
		}
		_, port, err := net.SplitHostPort(strings.Split(strings.TrimPrefix(h.URLs[0], "turn:"), "?")[0])
		if n, _ := strconv.Atoi(port); err != nil || n < 1 {
			t.Fatal("wrong local port")
		}
		remote, err := s.guestProfile("tunnel.example:54321")
		if mode == "udp" {
			if err == nil {
				t.Fatal("requires tcp")
			}
			continue
		}
		if err != nil || remote.URLs[0] != "turn:tunnel.example:54321?transport=tcp" || h.Username != remote.Username || h.Credential != remote.Credential || h.Expires != remote.Expires {
			t.Fatal("profile mismatch")
		}
		if !strings.HasPrefix(s.access.URLs[0], "turn:192.0.2.1:") {
			t.Fatal("changed allocation")
		}
		for _, entry := range []string{"bad", "host:0", "bad:01", ":345", "host:-1", "host:65536", "user@host:80", "host:443?transport=udp", "a.b.:123", "1.2.3.900:9", "bad/name:6", "[host]:9"} {
			if _, err = s.guestProfile(entry); err == nil {
				t.Fatal("invalid endpoint accepted")
			}
		}
	}
}
func TestWriteProfileWithoutOverwritingFiles(t *testing.T) {
	file := filepath.Join(t.TempDir(), "private.json")
	if err := writeProfile(file, profile{Username: "demo"}); err != nil {
		t.Fatal(err)
	}
	if err := writeProfile(file, profile{}); err == nil {
		t.Fatal("overwritten")
	}
	data, err := os.ReadFile(file)
	if err != nil || !strings.Contains(string(data), "demo") {
		t.Fatal("changed content")
	}
}
