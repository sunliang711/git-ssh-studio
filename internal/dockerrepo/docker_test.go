package dockerrepo

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/ProtonMail/go-crypto/openpgp"
	"github.com/ProtonMail/go-crypto/openpgp/armor"
	"github.com/ProtonMail/go-crypto/openpgp/clearsign"
)

func TestBuiltinKeyringAndTarget(t *testing.T) {
	s := &Source{}
	kr, err := s.Keyring()
	if err != nil || len(kr) < 2 {
		t.Fatalf("expected built-in keyring to verify, got %d keys, err=%v", len(kr), err)
	}
	if rpmKey, err := s.ArmoredRPMKey(); err != nil || !strings.Contains(rpmKey, "PGP PUBLIC KEY BLOCK") {
		t.Fatalf("ArmoredRPMKey failed: %v", err)
	}

	tgt, err := TargetFromProbe("debian", "13", "trixie", "x86_64")
	if err != nil || tgt.Format != "deb" || tgt.Arch != "amd64" || tgt.Release != "trixie" {
		t.Fatalf("unexpected debian target: %+v %v", tgt, err)
	}
	rpmTgt, err := TargetFromProbe("rocky", "9.4", "", "aarch64")
	if err != nil || rpmTgt.Format != "rpm" || rpmTgt.Distro != "centos" || rpmTgt.Release != "9" || rpmTgt.Arch != "arm64" {
		t.Fatalf("unexpected rocky target: %+v %v", rpmTgt, err)
	}
	if _, err := TargetFromProbe("alpine", "3.20", "", "x86_64"); err == nil {
		t.Fatal("expected unsupported distro error")
	}
}

func TestDebIndexVerifyAndFetch(t *testing.T) {
	entity, err := openpgp.NewEntity("Docker Test", "", "test@example.invalid", nil)
	if err != nil {
		t.Fatal(err)
	}
	var pubBuf bytes.Buffer
	aw, err := armor.Encode(&pubBuf, openpgp.PublicKeyType, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := entity.Serialize(aw); err != nil {
		t.Fatal(err)
	}
	_ = aw.Close()

	payloads := map[string][]byte{}
	var pkgControl strings.Builder
	for _, name := range Packages {
		data := []byte("fake-deb-" + name + "\n")
		sum := sha256.Sum256(data)
		hexSum := hex.EncodeToString(sum[:])
		relPath := fmt.Sprintf("pool/stable/amd64/%s_27.5.1-1_amd64.deb", name)
		payloads["/debian/"+relPath] = data
		fmt.Fprintf(&pkgControl, "Package: %s\nVersion: 5:27.5.1-1~debian.12~bookworm\nArchitecture: amd64\nFilename: %s\nSize: %d\nSHA256: %s\n\n",
			name, relPath, len(data), hexSum)
	}

	var gzBuf bytes.Buffer
	gw := gzip.NewWriter(&gzBuf)
	_, _ = gw.Write([]byte(pkgControl.String()))
	_ = gw.Close()
	gzBytes := gzBuf.Bytes()
	gzSum := sha256.Sum256(gzBytes)

	releaseBody := fmt.Sprintf("Suite: bookworm\nCodename: bookworm\nSHA256:\n %s %d stable/binary-amd64/Packages.gz\n",
		hex.EncodeToString(gzSum[:]), len(gzBytes))

	var signedBuf bytes.Buffer
	cw, err := clearsign.Encode(&signedBuf, entity.PrivateKey, nil)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = cw.Write([]byte(releaseBody))
	_ = cw.Close()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/debian/dists/bookworm/InRelease":
			_, _ = w.Write(signedBuf.Bytes())
		case "/debian/dists/bookworm/stable/binary-amd64/Packages.gz":
			_, _ = w.Write(gzBytes)
		default:
			if b, ok := payloads[r.URL.Path]; ok {
				_, _ = w.Write(b)
				return
			}
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cacheDir := t.TempDir()
	src := &Source{BaseURL: srv.URL, CacheDir: cacheDir, ArmoredKeys: pubBuf.String()}
	tgt := Target{Format: "deb", Distro: "debian", Release: "bookworm", Arch: "amd64"}

	ix, err := src.Index(context.Background(), srv.Client(), tgt)
	if err != nil {
		t.Fatalf("Index failed: %v", err)
	}
	ver, pkgs, err := ix.Resolve("latest")
	if err != nil || ver != "27.5.1" || len(pkgs) != len(Packages) {
		t.Fatalf("Resolve failed: ver=%q len=%d err=%v", ver, len(pkgs), err)
	}
	downloaded, err := src.Fetch(context.Background(), srv.Client(), ix, pkgs)
	if err != nil || len(downloaded) != len(Packages) {
		t.Fatalf("Fetch failed: %d err=%v", len(downloaded), err)
	}
	for _, dl := range downloaded {
		if _, err := os.Stat(dl.LocalPath); err != nil {
			t.Fatalf("missing cached package %s: %v", dl.LocalPath, err)
		}
	}

	// Second fetch should hit cache even after server closes.
	srv.Close()
	downloaded2, err := src.Fetch(context.Background(), srv.Client(), ix, pkgs)
	if err != nil || len(downloaded2) != len(Packages) {
		t.Fatalf("cached Fetch failed: %v", err)
	}
}
