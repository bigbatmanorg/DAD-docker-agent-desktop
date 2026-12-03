package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// runFetch implements `dad-bridge fetch --url <https url> --sha256 <hex> --out <abs path> [--mode 755]`.
func runFetch(args []string, out *emitter) int {
	fs := flag.NewFlagSet("fetch", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	u := fs.String("url", "", "https URL")
	sum := fs.String("sha256", "", "expected SHA-256, hex")
	dest := fs.String("out", "", "absolute output path")
	mode := fs.String("mode", "", "octal file mode, e.g. 755 (ignored on Windows)")
	if err := fs.Parse(args); err != nil {
		return out.fail("fetch: %v", err)
	}
	var perm os.FileMode
	if *mode != "" {
		m, err := strconv.ParseUint(*mode, 8, 32)
		if err != nil {
			return out.fail("fetch: invalid --mode %q", *mode)
		}
		perm = os.FileMode(m)
	}
	err := fetchFile(context.Background(), httpsClient(nil), *u, *sum, *dest, perm, func(received, total int64) {
		out.emit(map[string]any{"event": "progress", "received": received, "total": total})
	})
	if err != nil {
		return out.fail("fetch: %v", err)
	}
	out.emit(map[string]any{"event": "done"})
	return 0
}

// httpsClient returns a client that follows only https redirects. base may carry a test transport.
func httpsClient(base *http.Client) *http.Client {
	c := &http.Client{}
	if base != nil {
		*c = *base
	}
	c.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if req.URL.Scheme != "https" {
			return fmt.Errorf("refusing redirect to non-https URL %s", req.URL.Redacted())
		}
		if len(via) >= 10 {
			return errors.New("too many redirects")
		}
		return nil
	}
	return c
}

// fetchFile downloads rawURL to dest+".part", checks the SHA-256, sets the mode and renames it to
// dest. progress is called at most 5 times per second. On failure no file is left behind.
func fetchFile(ctx context.Context, client *http.Client, rawURL, wantSum, dest string, perm os.FileMode,
	progress func(received, total int64)) (err error) {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" {
		return fmt.Errorf("only https URLs are allowed: %q", rawURL)
	}
	wantSum = strings.ToLower(strings.TrimSpace(wantSum))
	if len(wantSum) != 64 {
		return errors.New("--sha256 must be 64 hex characters")
	}
	if !filepath.IsAbs(dest) {
		return errors.New("--out must be an absolute path")
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}
	part := dest + ".part"
	defer func() {
		if err != nil {
			_ = os.Remove(part)
		}
	}()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d from %s", resp.StatusCode, parsed.Host)
	}
	total := resp.ContentLength
	if total < 0 {
		total = 0
	}

	f, err := os.OpenFile(part, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	h := sha256.New()
	var received int64
	last := time.Time{}
	buf := make([]byte, 256*1024)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := f.Write(buf[:n]); werr != nil {
				_ = f.Close()
				return werr
			}
			h.Write(buf[:n])
			received += int64(n)
			if progress != nil && time.Since(last) >= 200*time.Millisecond {
				last = time.Now()
				progress(received, total)
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			_ = f.Close()
			return rerr
		}
	}
	if err := f.Close(); err != nil {
		return err
	}
	if total > 0 && received != total {
		return fmt.Errorf("incomplete download: %d of %d bytes", received, total)
	}
	if got := hex.EncodeToString(h.Sum(nil)); got != wantSum {
		return fmt.Errorf("checksum mismatch: expected %s, got %s", wantSum, got)
	}
	if perm != 0 && !isWindows() {
		if err := os.Chmod(part, perm); err != nil {
			return err
		}
	}
	return os.Rename(part, dest)
}
