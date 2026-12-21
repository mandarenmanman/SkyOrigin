package main

import (
	"bytes"
	"net"
	"testing"
	"time"

	"github.com/pion/turn/v5"
)

func TestPrivateAllocations(t *testing.T) {
	ip := net.ParseIP("192.0.2.9")
	p := newPool(ip, 2)
	cfg := turn.AllocateListenerConfig{Network: "udp4"}
	if p.allowed(nil, local) || !p.allowed(nil, ip) {
		t.Fatal("peer boundary")
	}
	a, x, err := p.AllocatePacketConn(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	b, y, err := p.AllocatePacketConn(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	if _, _, err = p.AllocatePacketConn(cfg); err == nil {
		t.Fatal("allocation limit")
	}
	if _, _, err = p.AllocateListener(cfg); err == nil {
		t.Fatal("outgoing TCP listener")
	}
	if _, err = p.AllocateConn(turn.AllocateConnConfig{}); err == nil {
		t.Fatal("outgoing TCP")
	}
	// Exceed the burst limit for a valid destination. No packet should reach b.
	if _, err = a.WriteTo(make([]byte, p.limit.Burst()+1), y); err != nil || p.limited.Load() != 1 || p.unavailable.Load() != 0 {
		t.Fatal("rate limit classification")
	}
	data := []byte("fixture")
	for _, addr := range []net.Addr{x, &net.UDPAddr{IP: ip, Port: 9}, &net.UDPAddr{IP: local, Port: y.(*net.UDPAddr).Port}} {
		if _, err = a.WriteTo(data, addr); err == nil {
			t.Fatal("destination not in pool")
		}
	}
	if _, err = a.WriteTo(data, y); err != nil {
		t.Fatal(err)
	}
	if err = b.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 64)
	n, from, err := b.ReadFrom(buf)
	if err != nil || !bytes.Equal(data, buf[:n]) || from.String() != x.String() {
		t.Fatal("mapping", err)
	}
	if p.packets.Load() != 1 || p.bytes.Load() != uint64(len(data)) || p.unavailable.Load() != 3 || p.limited.Load() != 1 {
		t.Fatal("accounting")
	}
	if err = b.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err = a.WriteTo(data, y); err == nil {
		t.Fatal("closed endpoint")
	}
	if _, err = b.WriteTo(data, x); err == nil {
		t.Fatal("closed origin")
	}
}
func TestSession(t *testing.T) {
	for _, mode := range []string{"udp", "tcp", "both"} {
		s, err := start("127.0.0.1:0", "", mode, 4, time.Hour)
		if err != nil {
			t.Fatal(err)
		}
		if s.totals().Active != 0 || s.totals().Bytes != 0 || len(s.access.Credential) < 40 || len(s.access.URLs) == 0 {
			t.Fatal("bad initial state")
		}
		if mode == "both" && len(s.access.URLs) != 2 {
			t.Fatal("missing transport")
		}
		if err = s.server.Close(); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		addr, public, mode string
		max                int
		life               time.Duration
	}{
		{"0.0.0.0:0", "", "udp", 4, time.Hour},
		{"127.0.0.1:0", "not-an-address", "udp", 4, time.Hour},
		{"127.0.0.1:0", "", "udp", 0, time.Hour},
		{"127.0.0.1:0", "", "udp", 4, time.Minute / 2},
		{"127.0.0.1:0", "", "tcp", 4, 25 * time.Hour},
		{"127.0.0.1:0", "", "invalid", 4, time.Hour},
	} {
		if s, err := start(tc.addr, tc.public, tc.mode, tc.max, tc.life); err == nil {
			s.server.Close()
			t.Fatal("unsafe config")
		}
	}
}
