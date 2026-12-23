package main

// ag-tls: local TLS-shaping relay.
//
// Two client classes are supported, selected per request via X-TLS-Profile:
//
//   - "go" (default): Go crypto/tls + HTTP/2 via ALPN — the official
//     Antigravity client (language_server / agy CLI) TLS class.
//   - "node24": uTLS ClientHello matching Node.js 24.x — the official
//     Claude Code CLI TLS class (api.anthropic.com).
//
// This is why the relay is NOT a CONNECT proxy: with CONNECT the caller's own
// TLS stack still terminates the upstream connection and the relay would
// change nothing.
//
// Protocol: the client sends any request to the relay carrying
//
//	X-Target-Url:     full https URL of the upstream request (required)
//	X-TLS-Profile:    optional TLS client class: "go" (default) or "node24"
//	X-Upstream-Proxy: optional egress proxy for this request (e.g. a
//	                  per-account residential proxy)
//
// Those headers are stripped; the method, remaining headers and body are
// forwarded verbatim, and the upstream response is streamed back chunk by
// chunk (SSE-safe). On start the relay prints "AGTLS_READY <port>" on stdout
// and serves until its stdin closes or the process is killed.

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	utls "github.com/refraction-networking/utls"
)

// Headers that describe this hop, not the upstream one.
var stripRequest = []string{
	"X-Target-Url",
	"X-TLS-Profile",
	"X-Upstream-Proxy",
	"Host",
	"Connection",
	"Keep-Alive",
	"Proxy-Authenticate",
	"Proxy-Authorization",
	"Te",
	"Trailer",
	"Transfer-Encoding",
	"Upgrade",
	// Let Go's transport own content encoding: forwarding a caller-set
	// Accept-Encoding makes Go pass the compressed body through untouched,
	// which breaks streaming consumers that expect plain bytes.
	"Accept-Encoding",
}

var stripResponse = []string{
	"Connection",
	"Keep-Alive",
	"Proxy-Authenticate",
	"Proxy-Authorization",
	"Te",
	"Trailer",
	"Transfer-Encoding",
	"Upgrade",
}

func strip(h http.Header, names []string) {
	for _, n := range names {
		h.Del(n)
	}
	// Per-connection headers named via Connection must not be forwarded.
	if c := h.Get("Connection"); c != "" {
		for _, tok := range strings.Split(c, ",") {
			h.Del(strings.TrimSpace(tok))
		}
	}
}

var (
	clientMu    sync.Mutex
	clientCache = map[string]*http.Client{}
)

// Transport matching the official Go clients: HTTP/2 via ALPN, generous
// timeouts for long SSE bodies, no response-header stall tolerance.
func newGoTransport(proxyURL *url.URL) *http.Transport {
	t := &http.Transport{
		ForceAttemptHTTP2:     true,
		TLSHandshakeTimeout:   15 * time.Second,
		ResponseHeaderTimeout: 120 * time.Second,
		IdleConnTimeout:       90 * time.Second,
	}
	if proxyURL != nil {
		t.Proxy = http.ProxyURL(proxyURL)
	}
	return t
}

// --- node24 (uTLS) client class ---------------------------------------------

// Captured Node.js 24.x ClientHello values (Claude Code CLI's runtime class).
var (
	node24CipherSuites = []uint16{
		0x1301, 0x1302, 0x1303, // TLS 1.3 suites
		0xc02b, 0xc02f, 0xc02c, 0xc030,
		0xcca9, 0xcca8,
		0xc009, 0xc013, 0xc00a, 0xc014,
		0x009c, 0x009d,
		0x002f, 0x0035,
	}
	node24Curves = []utls.CurveID{
		utls.X25519,
		utls.CurveP256,
		utls.CurveP384,
	}
	node24SigAlgs = []utls.SignatureScheme{
		0x0403, 0x0804, 0x0401, 0x0503, 0x0805,
		0x0501, 0x0806, 0x0601, 0x0201,
	}
	node24ExtensionOrder = []uint16{
		0,     // server_name
		65037, // encrypted_client_hello (GREASE)
		23,    // extended_master_secret
		65281, // renegotiation_info
		10,    // supported_groups
		11,    // ec_point_formats
		35,    // session_ticket
		16,    // alpn
		5,     // status_request
		13,    // signature_algorithms
		18,    // signed_certificate_timestamp
		51,    // key_share
		45,    // psk_key_exchange_modes
		43,    // supported_versions
	}
)

func buildNode24ClientHelloSpec() *utls.ClientHelloSpec {
	extensions := make([]utls.TLSExtension, 0, len(node24ExtensionOrder))
	for _, id := range node24ExtensionOrder {
		switch id {
		case 0:
			extensions = append(extensions, &utls.SNIExtension{})
		case 5:
			extensions = append(extensions, &utls.StatusRequestExtension{})
		case 10:
			extensions = append(extensions, &utls.SupportedCurvesExtension{Curves: node24Curves})
		case 11:
			extensions = append(extensions, &utls.SupportedPointsExtension{SupportedPoints: []uint8{0}})
		case 13:
			extensions = append(extensions, &utls.SignatureAlgorithmsExtension{
				SupportedSignatureAlgorithms: node24SigAlgs,
			})
		case 16:
			extensions = append(extensions, &utls.ALPNExtension{AlpnProtocols: []string{"http/1.1"}})
		case 18:
			extensions = append(extensions, &utls.SCTExtension{})
		case 23:
			extensions = append(extensions, &utls.ExtendedMasterSecretExtension{})
		case 35:
			extensions = append(extensions, &utls.SessionTicketExtension{})
		case 43:
			extensions = append(extensions, &utls.SupportedVersionsExtension{
				Versions: []uint16{utls.VersionTLS13, utls.VersionTLS12},
			})
		case 45:
			extensions = append(extensions, &utls.PSKKeyExchangeModesExtension{
				Modes: []uint8{uint8(utls.PskModeDHE)},
			})
		case 51:
			extensions = append(extensions, &utls.KeyShareExtension{
				KeyShares: []utls.KeyShare{{Group: utls.X25519}},
			})
		case 0xfe0d:
			// GREASE ECH with a random payload, mirroring Node's behaviour
			// when no real ECHConfig is available.
			extensions = append(extensions, &utls.GREASEEncryptedClientHelloExtension{})
		case 0xff01:
			extensions = append(extensions, &utls.RenegotiationInfoExtension{})
		default:
			extensions = append(extensions, &utls.GenericExtension{Id: id})
		}
	}
	return &utls.ClientHelloSpec{
		CipherSuites:       node24CipherSuites,
		CompressionMethods: []uint8{0},
		Extensions:         extensions,
		TLSVersMax:         utls.VersionTLS13,
		TLSVersMin:         utls.VersionTLS10,
	}
}

func node24Handshake(ctx context.Context, conn net.Conn, addr string) (net.Conn, error) {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		host = addr
	}
	uconn := utls.UClient(conn, &utls.Config{ServerName: host}, utls.HelloCustom)
	if err := uconn.ApplyPreset(buildNode24ClientHelloSpec()); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("apply node24 ClientHello: %w", err)
	}
	if err := uconn.HandshakeContext(ctx); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("node24 TLS handshake: %w", err)
	}
	return uconn, nil
}

// dialThroughHTTPProxy opens a TCP (or TLS-to-proxy) connection to the proxy
// and issues CONNECT for addr. Only http/https proxies are supported for the
// node24 class.
func dialThroughHTTPProxy(ctx context.Context, proxyURL *url.URL, addr string) (net.Conn, error) {
	proxyAddr := proxyURL.Host
	if proxyURL.Port() == "" {
		if proxyURL.Scheme == "https" {
			proxyAddr = net.JoinHostPort(proxyURL.Hostname(), "443")
		} else {
			proxyAddr = net.JoinHostPort(proxyURL.Hostname(), "80")
		}
	}
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", proxyAddr)
	if err != nil {
		return nil, fmt.Errorf("dial proxy: %w", err)
	}
	if proxyURL.Scheme == "https" {
		tlsConn := tls.Client(conn, &tls.Config{ServerName: proxyURL.Hostname()})
		if err := tlsConn.HandshakeContext(ctx); err != nil {
			_ = conn.Close()
			return nil, fmt.Errorf("proxy TLS handshake: %w", err)
		}
		conn = tlsConn
	}
	req := &http.Request{
		Method: "CONNECT",
		URL:    &url.URL{Opaque: addr},
		Host:   addr,
		Header: make(http.Header),
	}
	if proxyURL.User != nil {
		username := proxyURL.User.Username()
		password, _ := proxyURL.User.Password()
		auth := base64.StdEncoding.EncodeToString([]byte(username + ":" + password))
		req.Header.Set("Proxy-Authorization", "Basic "+auth)
	}
	if err := req.Write(conn); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("write CONNECT: %w", err)
	}
	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, req)
	if err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("read CONNECT response: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		_ = conn.Close()
		return nil, fmt.Errorf("proxy CONNECT failed: %s", resp.Status)
	}
	return conn, nil
}

func newNode24Transport(proxyURL *url.URL) (*http.Transport, error) {
	if proxyURL != nil && proxyURL.Scheme != "http" && proxyURL.Scheme != "https" {
		return nil, fmt.Errorf("node24 TLS profile supports only http/https proxies, got %q", proxyURL.Scheme)
	}
	t := &http.Transport{
		ForceAttemptHTTP2:     false,
		TLSHandshakeTimeout:   15 * time.Second,
		ResponseHeaderTimeout: 120 * time.Second,
		IdleConnTimeout:       90 * time.Second,
		DialTLSContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			var (
				conn net.Conn
				err  error
			)
			if proxyURL != nil {
				conn, err = dialThroughHTTPProxy(ctx, proxyURL, addr)
			} else {
				conn, err = (&net.Dialer{}).DialContext(ctx, network, addr)
			}
			if err != nil {
				return nil, err
			}
			return node24Handshake(ctx, conn, addr)
		},
	}
	return t, nil
}

func clientFor(profile, proxyRaw string) (*http.Client, error) {
	clientMu.Lock()
	defer clientMu.Unlock()
	cacheKey := profile + "\x00" + proxyRaw
	if c, ok := clientCache[cacheKey]; ok {
		return c, nil
	}
	var proxyURL *url.URL
	if proxyRaw != "" {
		u, err := url.Parse(proxyRaw)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "socks5" && u.Scheme != "socks5h") {
			return nil, fmt.Errorf("invalid X-Upstream-Proxy %q", proxyRaw)
		}
		proxyURL = u
	}
	var transport http.RoundTripper
	switch profile {
	case "", "go":
		transport = newGoTransport(proxyURL)
	case "node24":
		t, err := newNode24Transport(proxyURL)
		if err != nil {
			return nil, err
		}
		transport = t
	default:
		return nil, fmt.Errorf("unknown X-TLS-Profile %q", profile)
	}
	c := &http.Client{
		Transport: transport,
		// No overall timeout: SSE streams legitimately outlive any budget.
		Timeout: 0,
	}
	clientCache[cacheKey] = c
	return c, nil
}

func relay(w http.ResponseWriter, r *http.Request) {
	targetRaw := r.Header.Get("X-Target-Url")
	if targetRaw == "" {
		http.Error(w, "missing X-Target-Url", http.StatusBadRequest)
		return
	}
	target, err := url.Parse(targetRaw)
	if err != nil || target.Scheme != "https" || target.Host == "" {
		http.Error(w, "X-Target-Url must be a valid https URL", http.StatusBadRequest)
		return
	}

	client, err := clientFor(strings.TrimSpace(r.Header.Get("X-TLS-Profile")), r.Header.Get("X-Upstream-Proxy"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	outReq := r.Clone(r.Context())
	outReq.URL = target
	outReq.Host = target.Host
	outReq.RequestURI = "" // client requests must not carry a RequestURI
	strip(outReq.Header, stripRequest)

	resp, err := client.Do(outReq)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	for k, vv := range resp.Header {
		for _, v := range vv {
			w.Header().Add(k, v)
		}
	}
	strip(w.Header(), stripResponse)
	w.WriteHeader(resp.StatusCode)

	// Stream chunk by chunk so SSE frames reach the caller as they arrive.
	rc := http.NewResponseController(w)
	buf := make([]byte, 32*1024)
	for {
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			if _, writeErr := w.Write(buf[:n]); writeErr != nil {
				return
			}
			_ = rc.Flush()
		}
		if readErr != nil {
			return
		}
	}
}

func main() {
	log.SetFlags(0)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatalf("listen: %v", err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	fmt.Printf("AGTLS_READY %d\n", port)

	srv := &http.Server{Handler: http.HandlerFunc(relay)}

	// The parent owns the lifecycle: closing our stdin (or killing us)
	// shuts the relay down.
	go func() {
		_, _ = io.Copy(io.Discard, os.Stdin)
		srv.Close()
		os.Exit(0)
	}()

	if err := srv.Serve(ln); err != nil && err != http.ErrServerClosed {
		log.Fatalf("serve: %v", err)
	}
}
