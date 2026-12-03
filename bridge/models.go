package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strings"
	"time"
)

// Limits of `dad-bridge list-models` (roadmap 0.5, milestone 1).
var (
	listModelsTimeout       = 10 * time.Second
	listModelsMaxBody int64 = 1 << 20
)

var envVarName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// runListModels implements `dad-bridge list-models`: one JSON line
// {"baseUrl","keyVar","envFile"} on stdin. It calls GET <baseUrl>/models (OpenAI-compatible) and
// prints {"event":"models","ids":[...]} or an error event. With keyVar the key is read from
// envFile here and sent only as Authorization: Bearer to baseUrl's host; it never reaches stdout.
func runListModels(stdin io.Reader, out *emitter) int {
	var req struct {
		BaseURL string  `json:"baseUrl"`
		KeyVar  *string `json:"keyVar"`
		EnvFile string  `json:"envFile"`
		// A key typed but not saved yet ("Test" in the provider form); only on stdin.
		Key string `json:"key"`
	}
	if err := readConfigLine(stdin, &req); err != nil {
		return out.fail("list-models: %v", err)
	}
	ids, err := listModels(req.BaseURL, req.KeyVar, req.EnvFile, req.Key)
	if err != nil {
		return out.fail("%v", err)
	}
	out.emit(map[string]any{"event": "models", "ids": ids})
	return 0
}

func listModels(baseURL string, keyVar *string, envFile, typedKey string) ([]string, error) {
	base, err := url.Parse(strings.TrimRight(strings.TrimSpace(baseURL), "/"))
	if err != nil || (base.Scheme != "http" && base.Scheme != "https") || base.Host == "" {
		return nil, errors.New("the endpoint URL must be an http or https address")
	}
	if base.User != nil {
		return nil, errors.New("the endpoint URL must not contain credentials")
	}
	key := typedKey
	if strings.ContainsAny(key, "\r\n") {
		return nil, errors.New("the key must be one line")
	}
	if key == "" && keyVar != nil && *keyVar != "" {
		if !envVarName.MatchString(*keyVar) {
			return nil, errors.New("invalid key variable name")
		}
		if envFile == "" {
			return nil, fmt.Errorf("no saved key %s", *keyVar)
		}
		key, err = readEnvValue(envFile, *keyVar)
		if err != nil {
			return nil, err
		}
	}
	target := *base
	target.Path = base.Path + "/models"
	target.RawPath = ""
	reqHTTP, err := http.NewRequest(http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, err
	}
	reqHTTP.Header.Set("Accept", "application/json")
	if key != "" {
		reqHTTP.Header.Set("Authorization", "Bearer "+key)
	}
	client := &http.Client{
		Timeout: listModelsTimeout,
		// The key must only go to baseUrl: refuse a redirect to another scheme, host or port.
		CheckRedirect: func(r *http.Request, via []*http.Request) error {
			if r.URL.Scheme != base.Scheme || !strings.EqualFold(r.URL.Host, base.Host) {
				return errors.New("the endpoint redirected to another host; refused")
			}
			if len(via) >= 5 {
				return errors.New("too many redirects")
			}
			return nil
		},
	}
	resp, err := client.Do(reqHTTP)
	if err != nil {
		return nil, fmt.Errorf("could not reach %s: %s", target.Redacted(), describeHTTPError(err))
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s answered %s", target.Redacted(), resp.Status)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, listModelsMaxBody+1))
	if err != nil {
		return nil, fmt.Errorf("reading the answer failed: %s", describeHTTPError(err))
	}
	if int64(len(body)) > listModelsMaxBody {
		return nil, errors.New("the answer is larger than 1 MB")
	}
	var parsed struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil || parsed.Data == nil {
		return nil, errors.New("the answer is not an OpenAI-compatible model list")
	}
	seen := map[string]bool{}
	ids := []string{}
	for _, m := range parsed.Data {
		if m.ID != "" && !seen[m.ID] {
			seen[m.ID] = true
			ids = append(ids, m.ID)
		}
	}
	sort.Strings(ids)
	return ids, nil
}

// describeHTTPError keeps the reason of a client error without repeating the request.
func describeHTTPError(err error) string {
	var ue *url.Error
	if errors.As(err, &ue) {
		if ue.Timeout() {
			return "no answer within 10 s"
		}
		err = ue.Err
	}
	return err.Error()
}

// readEnvValue returns the value of one variable from a KEY=value file (the format DAD writes
// and docker-agent's --env-from-file reads). Optional "export " and surrounding quotes are removed.
func readEnvValue(path, name string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", fmt.Errorf("the key file could not be read")
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64*1024), 1<<20)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		line = strings.TrimPrefix(line, "export ")
		eq := strings.IndexByte(line, '=')
		if eq <= 0 || strings.TrimSpace(line[:eq]) != name {
			continue
		}
		v := strings.TrimSpace(line[eq+1:])
		if len(v) >= 2 && (v[0] == '"' || v[0] == '\'') && v[len(v)-1] == v[0] {
			v = v[1 : len(v)-1]
		}
		if v == "" {
			break
		}
		if bytes.ContainsAny([]byte(v), "\r\n") {
			return "", errors.New("the saved key is not valid")
		}
		return v, nil
	}
	return "", fmt.Errorf("no saved key %s", name)
}
