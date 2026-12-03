package main

import (
	"context"
	"crypto/subtle"
	"errors"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"
)

// newProxy returns the handler that sits between the webview and docker-agent
// (docs/ARCHITECTURE.md section 3.1, "Proxy rules").
func newProxy(target *url.URL, runtimeToken, bridgeToken, allowedOrigin string) http.Handler {
	transport := &http.Transport{
		Proxy:                 nil, // never route loopback traffic through HTTP_PROXY
		DialContext:           (&net.Dialer{Timeout: 5 * time.Second}).DialContext,
		MaxIdleConnsPerHost:   16,
		IdleConnTimeout:       90 * time.Second,
		ResponseHeaderTimeout: 0, // a run request answers only when the model starts streaming
	}
	rp := &httputil.ReverseProxy{
		Transport:     transport,
		FlushInterval: -1, // flush every write: the run response is an event stream
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			h := pr.Out.Header
			h.Del("Origin")
			h.Del("Referer")
			h.Del("Cookie")
			for k := range h {
				if strings.HasPrefix(http.CanonicalHeaderKey(k), "Sec-Fetch-") {
					h.Del(k)
				}
			}
			h.Set("Authorization", "Bearer "+runtimeToken)
		},
		ModifyResponse: func(r *http.Response) error {
			r.Header.Set("Access-Control-Allow-Origin", allowedOrigin)
			r.Header.Add("Vary", "Origin")
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if errors.Is(err, context.Canceled) {
				// The client went away. Nobody reads this answer, but it must not look like a
				// successful empty response in logs or to a client that is still there.
				w.WriteHeader(499)
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", allowedOrigin)
			w.Header().Add("Vary", "Origin")
			http.Error(w, "dad-bridge: runtime unavailable: "+err.Error(), http.StatusBadGateway)
		},
	}
	want := []byte("Bearer " + bridgeToken)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if r.Method == http.MethodOptions && origin == allowedOrigin {
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", allowedOrigin)
			h.Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
			h.Set("Access-Control-Allow-Headers", "authorization, content-type, accept, idempotency-key")
			h.Set("Access-Control-Max-Age", "600")
			h.Add("Vary", "Origin")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if origin != "" && origin != allowedOrigin {
			http.Error(w, "forbidden origin", http.StatusForbidden)
			return
		}
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), want) != 1 {
			if origin != "" {
				// Let the webview read the status instead of seeing a CORS failure.
				w.Header().Set("Access-Control-Allow-Origin", allowedOrigin)
				w.Header().Add("Vary", "Origin")
			}
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		rp.ServeHTTP(w, r)
	})
}
