package main

import (
	"fmt"
	"io"
	"os"
	"strings"
	"testing"
	"time"
)

// The test binary doubles as a fake docker-agent for sub-commands that run it once (title, doctor,
// debug toolsets/skills/oauth): with DAD_FAKE_ENGINE set it acts as described there and exits.
//
//	DAD_FAKE_ENGINE=echo-args  writes its arguments to FAKE_ARGS_FILE, prints "title from fake"
//	DAD_FAKE_ENGINE=fail       prints "boom $FAKE_SECRET" to stderr, exits 3
//	DAD_FAKE_ENGINE=leak       prints "key=$FAKE_SECRET" and "Leaky title" to stdout
//	DAD_FAKE_ENGINE=sleep      sleeps 30 s
//	DAD_FAKE_ENGINE=stdout:<t> prints <t> (\n for newlines) and exits 0
//	DAD_FAKE_ENGINE=exit:<n>:<t> prints <t> to stdout and exits n
func TestMain(m *testing.M) {
	if uv := os.Getenv("FAKE_UV_MODE"); uv != "" {
		fakeUV(uv)
		return
	}
	mode := os.Getenv("DAD_FAKE_ENGINE")
	if mode == "" {
		os.Exit(m.Run())
	}
	secret := os.Getenv("FAKE_SECRET")
	switch {
	case mode == "echo-args":
		// Arguments and one variable go to FAKE_ARGS_FILE; stdout gets the title.
		rec := strings.Join(os.Args[1:], "\n") + "\nENV DOCKER_AGENT_DEFAULT_MODEL=" + os.Getenv("DOCKER_AGENT_DEFAULT_MODEL") + "\nCWD " + mustGetwd() + "\n"
		_ = os.WriteFile(os.Getenv("FAKE_ARGS_FILE"), []byte(rec), 0o600)
		fmt.Println("noise line")
		fmt.Println("title from fake")
	case mode == "fail":
		fmt.Fprintln(os.Stderr, "\x1b[31mboom\x1b[0m "+secret)
		os.Exit(3)
	case mode == "leak":
		fmt.Println("key=" + secret)
		fmt.Println("Leaky title")
	case mode == "sleep":
		time.Sleep(30 * time.Second)
	case strings.HasPrefix(mode, "stdout:"):
		fmt.Print(strings.ReplaceAll(strings.TrimPrefix(mode, "stdout:"), `\n`, "\n"))
	case strings.HasPrefix(mode, "exit:"):
		parts := strings.SplitN(mode, ":", 3)
		var n int
		fmt.Sscanf(parts[1], "%d", &n)
		fmt.Print(strings.ReplaceAll(parts[2], `\n`, "\n"))
		os.Exit(n)
	}
	os.Exit(0)
}

// fakeEngine makes the test binary the "runtime" of a request, in the given mode. It returns a
// request whose env file holds FAKE_SECRET-like key lines.
func fakeEngine(t *testing.T, mode string) engineRequest {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	env := dir + string(os.PathSeparator) + ".env"
	if err := os.WriteFile(env, []byte("ANTHROPIC_API_KEY=sk-test-secret-123456\nexport OTHER_KEY=\"quoted-secret-abcdef\"\nSHORT=abc\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("DAD_FAKE_ENGINE", mode)
	t.Setenv("FAKE_SECRET", "sk-test-secret-123456")
	t.Setenv("FAKE_ARGS_FILE", dir+string(os.PathSeparator)+"args.txt")
	return engineRequest{Runtime: exe, ConfigDir: dir, DataDir: dir, CacheDir: dir, EnvFile: env, Env: map[string]string{"DOCKER_AGENT_DEFAULT_MODEL": "endpoint/m"}}
}

func mustGetwd() string {
	d, _ := os.Getwd()
	return d
}

// fakeUV stands in for uv in script tool tests (FAKE_UV_MODE; DAD_* variables do not reach a tool):
//
//	echo   prints its arguments, stdin, TOOL_KEY, whether DAD_SECRET_LEAK is set and the folder
//	fail   prints "bad $TOOL_KEY" to stderr and exits 2
//	sleep  sleeps 30 s
//	big    prints 200 KB
//	script prints the text after "# fake-output: " in the script file (the last argument), or
//	       fails with the text after "# fake-fail: "
func fakeUV(mode string) {
	switch mode {
	case "script":
		raw, _ := os.ReadFile(os.Args[len(os.Args)-1])
		for _, l := range strings.Split(string(raw), "\n") {
			if v, ok := strings.CutPrefix(l, "# fake-fail: "); ok {
				fmt.Fprintln(os.Stderr, v)
				os.Exit(1)
			}
			if v, ok := strings.CutPrefix(l, "# fake-output: "); ok {
				fmt.Print(v)
			}
		}
	case "echo":
		in, _ := io.ReadAll(os.Stdin)
		fmt.Printf("args=%s\nstdin=%s\nkey=%s\nleak=%v\ncwd=%s\n", strings.Join(os.Args[1:], " "), in, os.Getenv("TOOL_KEY"), os.Getenv("DAD_SECRET_LEAK") != "", mustGetwd())
	case "fail":
		fmt.Fprintln(os.Stderr, "bad "+os.Getenv("TOOL_KEY"))
		os.Exit(2)
	case "sleep":
		time.Sleep(30 * time.Second)
	case "big":
		fmt.Print(strings.Repeat("x", 200*1024))
	}
	os.Exit(0)
}
