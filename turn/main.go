// SkyOrigin TURN is a small authenticated relay for a group of invited players.
package main

import (
	"bufio"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/pion/logging"
	"github.com/pion/turn/v5"
)

const realm = "skyorigin"

type profile struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username"`
	Credential string   `json:"credential"`
	Expires    int64    `json:"expires"`
}
type instance struct {
	server *turn.Server
	access profile
	pool   *pool
}
type counters struct {
	Active      int    `json:"active"`
	Created     uint64 `json:"created"`
	Packets     uint64 `json:"packets"`
	Bytes       uint64 `json:"bytes"`
	Dropped     uint64 `json:"dropped"`
	Unavailable uint64 `json:"unavailable"`
	Limited     uint64 `json:"limited"`
}

func (s *instance) totals() counters {
	p := s.pool
	unavailable, limited := p.unavailable.Load(), p.limited.Load()
	return counters{Active: s.server.AllocationCount(), Created: p.created.Load(),
		Packets: p.packets.Load(), Bytes: p.bytes.Load(), Dropped: unavailable + limited,
		Unavailable: unavailable, Limited: limited}
}
func random(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}
func start(listen, advertise, transport string, max int, life time.Duration) (*instance, error) {
	host, port, err := net.SplitHostPort(listen)
	ip := net.ParseIP(host).To4()
	n, portErr := strconv.Atoi(port)
	if err != nil || portErr != nil || n < 0 || n > 65535 || ip == nil || !(ip.IsLoopback() || ip.IsGlobalUnicast()) {
		return nil, errors.New("listen must name one IPv4 interface and port")
	}
	if advertise == "" {
		advertise = ip.String()
	}
	p := newPool(net.ParseIP(advertise), max)
	if err = p.Validate(); err != nil {
		return nil, err
	}
	if life < time.Minute || life > 24*time.Hour {
		return nil, errors.New("lifetime must be between 1m and 24h")
	}
	if transport != "udp" && transport != "tcp" && transport != "both" {
		return nil, errors.New("expected udp, tcp or both")
	}
	expires := time.Now().Add(life)
	access := profile{Username: "sky-" + random(12), Credential: random(32), Expires: expires.Unix()}
	key := turn.GenerateAuthKey(access.Username, realm, access.Credential)
	cfg := turn.ServerConfig{
		Realm:         realm,
		LoggerFactory: &logging.DefaultLoggerFactory{Writer: io.Discard, DefaultLogLevel: logging.LogLevelDisabled},
		AuthHandler: func(r *turn.RequestAttributes) (string, []byte, bool) {
			if r.Username != access.Username || r.Realm != realm || !time.Now().Before(expires) {
				return "", nil, false
			}
			return access.Username, key, true
		},
		StrictAddressFamily: true,
	}
	var opened []io.Closer
	ready := false
	defer func() {
		if !ready {
			for _, c := range opened {
				_ = c.Close()
			}
		}
	}()
	// Port zero requests a free port for each transport. Windows can reserve
	// a TCP range independently from available UDP ports.
	address := func(netType string, portNumber int) {
		access.URLs = append(access.URLs, "turn:"+net.JoinHostPort(p.ip.String(), strconv.Itoa(portNumber))+"?transport="+netType)
	}
	if transport != "tcp" {
		socket, err := net.ListenUDP("udp4", &net.UDPAddr{IP: ip, Port: n})
		if err != nil {
			return nil, err
		}
		opened = append(opened, socket)
		cfg.PacketConnConfigs = []turn.PacketConnConfig{{PacketConn: socket, RelayAddressGenerator: p, PermissionHandler: p.allowed}}
		address("udp", socket.LocalAddr().(*net.UDPAddr).Port)
	}
	if transport != "udp" {
		socket, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: ip, Port: n})
		if err != nil {
			return nil, err
		}
		opened = append(opened, socket)
		cfg.ListenerConfigs = []turn.ListenerConfig{{Listener: socket, RelayAddressGenerator: p, PermissionHandler: p.allowed}}
		address("tcp", socket.Addr().(*net.TCPAddr).Port)
	}
	srv, err := turn.NewServer(cfg)
	if err != nil {
		return nil, err
	}
	ready = true
	return &instance{srv, access, p}, nil
}

// For a player on the relay machine, avoid the public tunnel. The allocation
// address stays the same for both peers. Only the route to the server changes.
func (s *instance) hostProfile(listen string) profile {
	host, _, _ := net.SplitHostPort(listen)
	p := s.access
	// start adds UDP before TCP when both are available.
	p.URLs = []string{strings.Replace(p.URLs[0], "turn:"+s.pool.ip.String()+":", "turn:"+host+":", 1)}
	return p
}

func (s *instance) guestProfile(entry string) (profile, error) {
	if entry == "" {
		return s.access, nil
	}
	bad := errors.New("TCP entry requires a valid host:port and TCP listener")
	if !strings.HasSuffix(s.access.URLs[len(s.access.URLs)-1], "?transport=tcp") {
		return profile{}, bad
	}
	host, port, err := net.SplitHostPort(entry)
	n, e := strconv.ParseUint(port, 10, 16)
	if err != nil || e != nil || n == 0 || port[0] == '0' || len(host) > 253 || host+":"+port != entry {
		return profile{}, bad
	}
	for _, label := range strings.Split(host, ".") {
		if len(label) == 0 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return profile{}, bad
		}
		for _, r := range label {
			if r != '-' && !(r >= 'a' && r <= 'z') && !(r >= 'A' && r <= 'Z') && !(r >= '0' && r <= '9') {
				return profile{}, bad
			}
		}
	}
	if strings.Trim(host, "0123456789.") == "" && net.ParseIP(host).To4() == nil {
		return profile{}, bad
	}
	p := s.access
	p.URLs = []string{"turn:" + entry + "?transport=tcp"}
	return p, nil
}

func writeProfile(file string, p profile) error {
	f, err := os.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	err = json.NewEncoder(f).Encode(p)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		_ = os.Remove(file)
	}
	return err
}

func run() error {
	listen := flag.String("listen", "127.0.0.1:3478", "single IPv4 address and port, 0 chooses a free port")
	advertise := flag.String("advertise", "", "IPv4 seen by players, same port as listener")
	transport := flag.String("transport", "both", "browser transport: udp, tcp or both")
	max := flag.Int("capacity", 16, "max concurrent TURN allocations, 2 to 64")
	lifetime := flag.Duration("lifetime", 2*time.Hour, "session duration, 1m to 24h")
	pipe := flag.Bool("pipe", false, "private controller pipe; close stdin to stop")
	file := flag.String("access-file", "", "write private client profile to a new file instead of terminal")
	hostFile := flag.String("host-access-file", "", "also save the same-machine profile (use with -access-file)")
	entry := flag.String("tcp-entry", "", "external TCP tunnel host:port used by guests only")
	flag.Parse()
	if flag.NArg() != 0 || *pipe && *file != "" || *hostFile != "" && *file == "" {
		return errors.New("unexpected arguments")
	}
	s, err := start(*listen, *advertise, *transport, *max, *lifetime)
	if err != nil {
		return err
	}
	defer s.server.Close()
	guest, err := s.guestProfile(*entry)
	if err != nil {
		return err
	}
	host := s.hostProfile(*listen)
	encoder := json.NewEncoder(os.Stdout)
	if *file != "" {
		if err := writeProfile(*file, guest); err != nil {
			return err
		}
		if *hostFile != "" {
			if err := writeProfile(*hostFile, host); err != nil {
				_ = os.Remove(*file)
				return err
			}
		}
		fmt.Println("SkyOrigin TURN ready. Keep the access file private.")
	} else {
		if !*pipe {
			info, err := os.Stdout.Stat()
			if err != nil || info.Mode()&os.ModeCharDevice == 0 {
				return errors.New("use -access-file to avoid writing a private credential to logs")
			}
			fmt.Println("SkyOrigin TURN | Private profile for trusted players. Ctrl+C to stop.")
			fmt.Println("Listen", *listen, "| expires", time.Unix(s.access.Expires, 0).Format(time.RFC3339))
		}
		if err := encoder.Encode(guest); err != nil {
			return err
		}
	}
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(quit)
	timer := time.NewTimer(time.Until(time.Unix(s.access.Expires, 0)))
	defer timer.Stop()
	commands := make(chan string)
	if *pipe {
		go func() {
			defer close(commands)
			scan := bufio.NewScanner(os.Stdin)
			for scan.Scan() {
				commands <- scan.Text()
			}
		}()
	}
	for {
		select {
		case <-quit:
			return nil
		case <-timer.C:
			return nil
		case cmd, ok := <-commands:
			if !ok || cmd == "stop" {
				return nil
			}
			if cmd == "host" {
				if err := encoder.Encode(host); err != nil {
					return err
				}
				continue
			}
			if cmd != "stats" {
				return errors.New("unexpected control input")
			}
			if err := encoder.Encode(s.totals()); err != nil {
				return err
			}
		}
	}
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "SkyOrigin TURN:", err)
		os.Exit(1)
	}
}
