package main

import (
	"errors"
	"net"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/turn/v5"
	"golang.org/x/time/rate"
)

// The two browsers must use this same instance. Peer sockets only ever send
// to other live allocations here, never to arbitrary IPs or local services.
type pool struct {
	ip                      net.IP
	max                     int
	limit                   *rate.Limiter
	mu                      sync.RWMutex
	members                 map[int]*relay
	created, packets, bytes atomic.Uint64
	unavailable, limited    atomic.Uint64
}

type relay struct {
	*net.UDPConn
	owner *pool
	port  int
}

var blocked = errors.New("relay destination unavailable")
var local = net.IPv4(127, 0, 0, 1)

func newPool(ip net.IP, max int) *pool {
	return &pool{ip: ip.To4(), max: max, members: make(map[int]*relay), limit: rate.NewLimiter(1024*1024, 256*1024)}
}
func (p *pool) Validate() error {
	if p.ip == nil || !(p.ip.IsGlobalUnicast() || p.ip.IsLoopback()) || p.max < 2 || p.max > 64 {
		return errors.New("invalid IPv4 or capacity")
	}
	return nil
}
func (p *pool) allowed(_ net.Addr, ip net.IP) bool { return p.ip.Equal(ip) }
func (p *pool) AllocatePacketConn(cfg turn.AllocateListenerConfig) (net.PacketConn, net.Addr, error) {
	if cfg.Network != "udp4" || cfg.RequestedPort != 0 {
		return nil, nil, blocked
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.members) >= p.max {
		return nil, nil, errors.New("capacity reached")
	}
	c, err := net.ListenUDP("udp4", &net.UDPAddr{IP: local})
	if err != nil {
		return nil, nil, err
	}
	port := c.LocalAddr().(*net.UDPAddr).Port
	s := &relay{UDPConn: c, owner: p, port: port}
	p.members[port] = s
	p.created.Add(1)
	return s, &net.UDPAddr{IP: p.ip, Port: port}, nil
}

// TCP is available as client-to-server transport, not as an outbound proxy.
func (*pool) AllocateListener(turn.AllocateListenerConfig) (net.Listener, net.Addr, error) {
	return nil, nil, blocked
}
func (*pool) AllocateConn(turn.AllocateConnConfig) (net.Conn, error) { return nil, blocked }

func (s *relay) Close() error {
	p := s.owner
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.members[s.port] != s {
		return nil
	}
	delete(p.members, s.port)
	return s.UDPConn.Close()
}
func (s *relay) WriteTo(b []byte, addr net.Addr) (int, error) {
	dest, ok := addr.(*net.UDPAddr)
	p := s.owner
	p.mu.RLock()
	defer p.mu.RUnlock()
	if !ok || !dest.IP.Equal(p.ip) || p.members[s.port] != s || p.members[dest.Port] == nil || dest.Port == s.port {
		p.unavailable.Add(1)
		return 0, blocked
	}
	if !p.limit.AllowN(time.Now(), len(b)) {
		p.limited.Add(1)
		return len(b), nil
	}
	n, err := s.UDPConn.WriteToUDP(b, &net.UDPAddr{IP: local, Port: dest.Port})
	if n > 0 {
		p.packets.Add(1)
		p.bytes.Add(uint64(n))
	}
	return n, err
}
func (s *relay) ReadFrom(buf []byte) (int, net.Addr, error) {
	p := s.owner
	for {
		n, a, err := s.UDPConn.ReadFromUDP(buf)
		if err != nil {
			return 0, nil, err
		}
		p.mu.RLock()
		ok := a.IP.Equal(local) && a.Port != s.port && p.members[a.Port] != nil
		p.mu.RUnlock()
		if ok {
			return n, &net.UDPAddr{IP: p.ip, Port: a.Port}, nil
		}
	}
}
