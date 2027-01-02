// Package dockerrepo resolves, PGP-verifies, SHA256-checks, and caches official Docker Engine packages.
package dockerrepo

import (
	"bufio"
	"bytes"
	"compress/bzip2"
	"compress/gzip"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ProtonMail/go-crypto/openpgp"
	"github.com/ProtonMail/go-crypto/openpgp/clearsign"
	"github.com/klauspost/compress/zstd"
)

//go:embed docker-release.asc
var builtinDockerKeys string

// KeyFingerprints are the expected primary fingerprints of Docker's official repository keys.
var KeyFingerprints = map[string]string{
	"deb": "9DC858229FC7DD38854AE2D88D81803C0EBFCD88",
	"rpm": "060A61C51B558A7F742B77AAC52FEB6B621E9F35",
}

// DefaultBaseURL is the official Docker Linux package repository.
const DefaultBaseURL = "https://download.docker.com/linux"

// Packages are the five official packages required for Docker Engine.
var Packages = []string{
	"docker-ce",
	"docker-ce-cli",
	"containerd.io",
	"docker-buildx-plugin",
	"docker-compose-plugin",
}

const (
	maxRepoMetaSize  = 4 << 20
	maxRepoIndexSize = 64 << 20
	maxRepoIndexOpen = 512 << 20
	maxPackageSize   = 512 << 20
	dockerComp       = "stable"
)

var (
	reDebSuite  = regexp.MustCompile(`^[a-z][a-z0-9-]{1,31}$`)
	reRPMRel    = regexp.MustCompile(`^[0-9]{1,3}$`)
	rePkgFile   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._+~-]*\.(deb|rpm)$`)
	reSHA256    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	reCacheSafe = regexp.MustCompile(`[^A-Za-z0-9._+-]`)
	reVer       = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+$`)
)

// Target identifies one Docker Linux package repository.
type Target struct {
	Format  string // deb or rpm
	Distro  string // ubuntu, debian, centos, rhel, fedora
	Release string // deb: codename; rpm: major version
	Arch    string // amd64 or arm64
}

func (t Target) String() string { return t.Distro + "/" + t.Release + "/" + t.Arch }

// Validate checks that t refers to a supported Docker repository.
func (t Target) Validate() error {
	if t.Arch != "amd64" && t.Arch != "arm64" {
		return fmt.Errorf("Docker 官方仓库不支持架构 %q", t.Arch)
	}
	switch t.Format {
	case "deb":
		if t.Distro != "ubuntu" && t.Distro != "debian" {
			return fmt.Errorf("deb 仓库不支持发行版 %q", t.Distro)
		}
		if !reDebSuite.MatchString(t.Release) {
			return fmt.Errorf("发行版代号 %q 不合法", t.Release)
		}
	case "rpm":
		if t.Distro != "centos" && t.Distro != "rhel" && t.Distro != "fedora" {
			return fmt.Errorf("rpm 仓库不支持发行版 %q", t.Distro)
		}
		if !reRPMRel.MatchString(t.Release) {
			return fmt.Errorf("发行版版本 %q 不合法", t.Release)
		}
	default:
		return fmt.Errorf("不支持的包格式 %q", t.Format)
	}
	return nil
}

func (t Target) rpmArch() string {
	if t.Arch == "arm64" {
		return "aarch64"
	}
	return "x86_64"
}

// TargetFromProbe maps probed OS metadata to a Docker repository target.
func TargetFromProbe(osID, osVersionID, osCodename, arch string) (Target, error) {
	normArch := strings.ToLower(strings.TrimSpace(arch))
	switch normArch {
	case "x86_64", "amd64":
		normArch = "amd64"
	case "aarch64", "arm64":
		normArch = "arm64"
	}

	id := strings.ToLower(strings.TrimSpace(osID))
	major, _, _ := strings.Cut(strings.TrimSpace(osVersionID), ".")
	var t Target
	switch id {
	case "ubuntu", "debian":
		t = Target{Format: "deb", Distro: id, Release: strings.TrimSpace(osCodename)}
	case "rhel":
		t = Target{Format: "rpm", Distro: "rhel", Release: major}
	case "centos", "rocky", "almalinux":
		t = Target{Format: "rpm", Distro: "centos", Release: major}
	case "fedora":
		t = Target{Format: "rpm", Distro: "fedora", Release: major}
	default:
		return Target{}, fmt.Errorf("Docker 官方仓库暂不支持发行版 %q", id)
	}
	t.Arch = normArch
	return t, t.Validate()
}

// Package describes one verified package entry in a Docker repository index.
type Package struct {
	Name     string
	Version  string
	Upstream string
	Revision string
	Arch     string
	Filename string
	SHA256   string
	Size     int64
}

// Index holds the PGP-verified package list for one repository target.
type Index struct {
	Target   Target
	Packages []Package
	repoURL  string
}

// DownloadedPackage is a verified local package ready to upload and install.
type DownloadedPackage struct {
	Name      string
	Version   string
	FileName  string
	LocalPath string
	SHA256    string
	Size      int64
}

// Source downloads and caches verified Docker packages.
type Source struct {
	BaseURL     string
	CacheDir    string
	ArmoredKeys string

	mu sync.Mutex
}

func (s *Source) base() string {
	if s.BaseURL == "" {
		return DefaultBaseURL
	}
	return strings.TrimRight(s.BaseURL, "/")
}

// NewHTTPClient returns an HTTP client using proxyURL when non-empty, or environment proxy settings otherwise.
func NewHTTPClient(proxyURL string) (*http.Client, error) {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	proxyURL = strings.TrimSpace(proxyURL)
	if proxyURL != "" {
		u, err := url.Parse(proxyURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "socks5") || u.Host == "" {
			return nil, fmt.Errorf("下载代理地址格式不合法: %q", proxyURL)
		}
		tr.Proxy = http.ProxyURL(u)
	} else {
		tr.Proxy = http.ProxyFromEnvironment
	}
	return &http.Client{
		Transport: tr,
		Timeout:   10 * time.Minute,
	}, nil
}

// Keyring parses and verifies the configured (or embedded) Docker PGP keys.
func (s *Source) Keyring() (openpgp.EntityList, error) {
	armored := s.ArmoredKeys
	if armored == "" {
		armored = builtinDockerKeys
	}
	kr, err := readArmoredKeys(armored)
	if err != nil {
		return nil, fmt.Errorf("解析 Docker PGP 公钥失败: %w", err)
	}
	if s.ArmoredKeys == "" {
		have := map[string]bool{}
		for _, e := range kr {
			have[strings.ToUpper(hex.EncodeToString(e.PrimaryKey.Fingerprint))] = true
		}
		for kind, fp := range KeyFingerprints {
			if !have[fp] {
				return nil, fmt.Errorf("内置 Docker %s PGP 公钥指纹不匹配", kind)
			}
		}
	}
	return kr, nil
}

// ArmoredRPMKey returns the RPM signing key block for `rpm --import`.
func (s *Source) ArmoredRPMKey() (string, error) {
	const begin = "-----BEGIN PGP PUBLIC KEY BLOCK-----"
	if s.ArmoredKeys != "" {
		return s.ArmoredKeys, nil
	}
	for _, chunk := range strings.Split(builtinDockerKeys, begin)[1:] {
		block := begin + chunk
		kr, err := openpgp.ReadArmoredKeyRing(strings.NewReader(block))
		if err != nil {
			return "", err
		}
		for _, e := range kr {
			if strings.ToUpper(hex.EncodeToString(e.PrimaryKey.Fingerprint)) == KeyFingerprints["rpm"] {
				return strings.TrimSpace(block) + "\n", nil
			}
		}
	}
	return "", errors.New("未找到内置 Docker RPM 公钥")
}

func readArmoredKeys(s string) (openpgp.EntityList, error) {
	const begin = "-----BEGIN PGP PUBLIC KEY BLOCK-----"
	var out openpgp.EntityList
	for _, chunk := range strings.Split(s, begin)[1:] {
		kr, err := openpgp.ReadArmoredKeyRing(strings.NewReader(begin + chunk))
		if err != nil {
			return nil, err
		}
		out = append(out, kr...)
	}
	if len(out) == 0 {
		return nil, errors.New("未找到 PGP 公钥块")
	}
	return out, nil
}

// Index fetches and verifies the PGP-signed Docker repository index for target.
func (s *Source) Index(ctx context.Context, client *http.Client, target Target) (*Index, error) {
	if err := target.Validate(); err != nil {
		return nil, err
	}
	kr, err := s.Keyring()
	if err != nil {
		return nil, err
	}
	if target.Format == "deb" {
		return s.debIndex(ctx, client, kr, target)
	}
	return s.rpmIndex(ctx, client, kr, target)
}

func (s *Source) debIndex(ctx context.Context, client *http.Client, kr openpgp.EntityList, target Target) (*Index, error) {
	distURL := fmt.Sprintf("%s/%s/dists/%s", s.base(), target.Distro, target.Release)
	raw, err := httpGet(ctx, client, distURL+"/InRelease", maxRepoMetaSize)
	if err != nil {
		return nil, fmt.Errorf("下载 Docker InRelease 失败: %w", err)
	}
	block, _ := clearsign.Decode(raw)
	if block == nil {
		return nil, errors.New("Docker InRelease 不是有效的明文签名")
	}
	if _, err := block.VerifySignature(kr, nil); err != nil {
		return nil, fmt.Errorf("Docker InRelease GPG 签名校验失败: %w", err)
	}
	rel := parseDebControl(block.Plaintext)
	if len(rel) == 0 {
		return nil, errors.New("Docker InRelease 内容为空")
	}
	if rel[0]["suite"] != target.Release && rel[0]["codename"] != target.Release {
		return nil, fmt.Errorf("Docker InRelease 版本不匹配: 收到 %q，期望 %q", rel[0]["suite"], target.Release)
	}
	sums := parseReleaseSHA256(rel[0]["sha256"])
	name := fmt.Sprintf("%s/binary-%s/Packages", dockerComp, target.Arch)
	var listPath string
	var entry releaseEntry
	for _, cand := range []string{name + ".gz", name} {
		if e, ok := sums[cand]; ok {
			listPath, entry = cand, e
			break
		}
	}
	if listPath == "" {
		return nil, fmt.Errorf("Docker InRelease 中缺少 %s", name)
	}
	body, err := getVerified(ctx, client, distURL+"/"+listPath, entry.sha256, entry.size, maxRepoIndexSize)
	if err != nil {
		return nil, fmt.Errorf("下载并校验 %s 失败: %w", listPath, err)
	}
	if strings.HasSuffix(listPath, ".gz") {
		if body, err = decompress(body, ".gz"); err != nil {
			return nil, err
		}
	}
	want := map[string]bool{}
	for _, p := range Packages {
		want[p] = true
	}
	ix := &Index{Target: target, repoURL: s.base() + "/" + target.Distro}
	for _, st := range parseDebControl(body) {
		pkgName := st["package"]
		if !want[pkgName] || (st["architecture"] != target.Arch && st["architecture"] != "all") {
			continue
		}
		upstream, revision := debVersionParts(st["version"])
		if !reVer.MatchString(upstream) {
			continue
		}
		size, _ := strconv.ParseInt(st["size"], 10, 64)
		p := Package{
			Name:     pkgName,
			Version:  st["version"],
			Upstream: upstream,
			Revision: revision,
			Arch:     st["architecture"],
			Filename: st["filename"],
			SHA256:   strings.ToLower(st["sha256"]),
			Size:     size,
		}
		if err := p.check(); err != nil {
			return nil, err
		}
		ix.Packages = append(ix.Packages, p)
	}
	return ix, nil
}

func (s *Source) rpmIndex(ctx context.Context, client *http.Client, kr openpgp.EntityList, target Target) (*Index, error) {
	repoURL := fmt.Sprintf("%s/%s/%s/%s/%s", s.base(), target.Distro, target.Release, target.rpmArch(), dockerComp)
	repomd, err := httpGet(ctx, client, repoURL+"/repodata/repomd.xml", maxRepoMetaSize)
	if err != nil {
		return nil, fmt.Errorf("下载 Docker repomd.xml 失败: %w", err)
	}
	sig, err := httpGet(ctx, client, repoURL+"/repodata/repomd.xml.asc", maxRepoMetaSize)
	if err != nil {
		return nil, fmt.Errorf("下载 Docker repomd.xml.asc 失败: %w", err)
	}
	if _, err := openpgp.CheckArmoredDetachedSignature(kr, bytes.NewReader(repomd), bytes.NewReader(sig), nil); err != nil {
		return nil, fmt.Errorf("Docker repomd.xml GPG 签名校验失败: %w", err)
	}
	var md struct {
		Data []struct {
			Type     string `xml:"type,attr"`
			Checksum struct {
				Type  string `xml:"type,attr"`
				Value string `xml:",chardata"`
			} `xml:"checksum"`
			OpenChecksum struct {
				Type  string `xml:"type,attr"`
				Value string `xml:",chardata"`
			} `xml:"open-checksum"`
			Location struct {
				Href string `xml:"href,attr"`
			} `xml:"location"`
			Size int64 `xml:"size"`
		} `xml:"data"`
	}
	if err := xml.Unmarshal(repomd, &md); err != nil {
		return nil, fmt.Errorf("解析 repomd.xml 失败: %w", err)
	}
	for _, data := range md.Data {
		if data.Type != "primary" {
			continue
		}
		if data.Checksum.Type != "sha256" || !reSHA256.MatchString(strings.TrimSpace(data.Checksum.Value)) {
			return nil, errors.New("repomd.xml primary 缺少 sha256 校验值")
		}
		href := data.Location.Href
		if err := checkRelPath(href); err != nil {
			return nil, err
		}
		body, err := getVerified(ctx, client, repoURL+"/"+href, strings.TrimSpace(data.Checksum.Value), data.Size, maxRepoIndexSize)
		if err != nil {
			return nil, err
		}
		if body, err = decompress(body, path.Ext(href)); err != nil {
			return nil, err
		}
		if oc := strings.TrimSpace(data.OpenChecksum.Value); oc != "" && data.OpenChecksum.Type == "sha256" {
			if got := sha256Hex(body); got != strings.ToLower(oc) {
				return nil, fmt.Errorf("primary 索引解压摘要不匹配: %s != %s", got, oc)
			}
		}
		pkgs, err := parsePrimary(body, target.rpmArch())
		if err != nil {
			return nil, err
		}
		return &Index{Target: target, Packages: pkgs, repoURL: repoURL}, nil
	}
	return nil, errors.New("repomd.xml 中未找到 primary 索引")
}

func parsePrimary(body []byte, arch string) ([]Package, error) {
	want := map[string]bool{}
	for _, p := range Packages {
		want[p] = true
	}
	dec := xml.NewDecoder(bytes.NewReader(body))
	var out []Package
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			return out, nil
		}
		if err != nil {
			return nil, fmt.Errorf("解析 primary XML 失败: %w", err)
		}
		se, ok := tok.(xml.StartElement)
		if !ok || se.Name.Local != "package" {
			continue
		}
		var rp struct {
			Name    string `xml:"name"`
			Arch    string `xml:"arch"`
			Version struct {
				Epoch string `xml:"epoch,attr"`
				Ver   string `xml:"ver,attr"`
				Rel   string `xml:"rel,attr"`
			} `xml:"version"`
			Checksum struct {
				Type  string `xml:"type,attr"`
				Value string `xml:",chardata"`
			} `xml:"checksum"`
			Size struct {
				Package int64 `xml:"package,attr"`
			} `xml:"size"`
			Location struct {
				Href string `xml:"href,attr"`
			} `xml:"location"`
		}
		if err := dec.DecodeElement(&rp, &se); err != nil {
			return nil, fmt.Errorf("解析 primary XML 条目失败: %w", err)
		}
		if !want[rp.Name] || (rp.Arch != arch && rp.Arch != "noarch") || !reVer.MatchString(rp.Version.Ver) {
			continue
		}
		if rp.Checksum.Type != "sha256" {
			return nil, fmt.Errorf("软件包 %s 缺少 sha256 校验值", rp.Name)
		}
		version := rp.Version.Ver + "-" + rp.Version.Rel
		if rp.Version.Epoch != "" && rp.Version.Epoch != "0" {
			version = rp.Version.Epoch + ":" + version
		}
		p := Package{
			Name:     rp.Name,
			Version:  version,
			Upstream: rp.Version.Ver,
			Revision: rp.Version.Rel,
			Arch:     rp.Arch,
			Filename: rp.Location.Href,
			SHA256:   strings.ToLower(strings.TrimSpace(rp.Checksum.Value)),
			Size:     rp.Size.Package,
		}
		if err := p.check(); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
}

// Resolve picks the exact five Docker packages for requested version ("latest" or empty selects newest stable).
func (ix *Index) Resolve(requested string) (resolvedVersion string, pkgs []Package, err error) {
	req := strings.TrimSpace(requested)
	if req == "" || strings.EqualFold(req, "latest") {
		versions := ix.EngineVersions()
		if len(versions) == 0 {
			return "", nil, fmt.Errorf("%s 仓库中没有可用的 Docker 稳定版", ix.Target)
		}
		req = versions[0]
	} else if !reVer.MatchString(req) {
		return "", nil, fmt.Errorf("Docker 版本号格式不合法: %q（应如 27.5.1 或 latest）", req)
	}

	var out []Package
	for _, name := range Packages {
		var best *Package
		for i := range ix.Packages {
			p := &ix.Packages[i]
			if p.Name != name {
				continue
			}
			if (name == "docker-ce" || name == "docker-ce-cli") && p.Upstream != req {
				continue
			}
			if best == nil || comparePackage(*p, *best) > 0 {
				best = p
			}
		}
		if best == nil {
			if name == "docker-ce" || name == "docker-ce-cli" {
				return "", nil, fmt.Errorf("Docker %s 在 %s 仓库中缺少 %s", req, ix.Target, name)
			}
			return "", nil, fmt.Errorf("%s 仓库中缺少 %s", ix.Target, name)
		}
		out = append(out, *best)
	}
	return req, out, nil
}

// EngineVersions returns available Docker Engine versions (newest first) where both docker-ce and docker-ce-cli exist.
func (ix *Index) EngineVersions() []string {
	cli := map[string]bool{}
	for _, p := range ix.Packages {
		if p.Name == "docker-ce-cli" {
			cli[p.Upstream] = true
		}
	}
	seen := map[string]bool{}
	var out []string
	for _, p := range ix.Packages {
		if p.Name == "docker-ce" && cli[p.Upstream] && !seen[p.Upstream] {
			seen[p.Upstream] = true
			out = append(out, p.Upstream)
		}
	}
	sort.Slice(out, func(i, j int) bool { return compareVersions(out[i], out[j]) > 0 })
	return out
}

// Fetch downloads and verifies all resolved packages into CacheDir.
func (s *Source) Fetch(ctx context.Context, client *http.Client, ix *Index, pkgs []Package) ([]DownloadedPackage, error) {
	out := make([]DownloadedPackage, 0, len(pkgs))
	for _, p := range pkgs {
		dl, err := s.fetchOne(ctx, client, ix, p)
		if err != nil {
			return nil, err
		}
		out = append(out, dl)
	}
	return out, nil
}

func (s *Source) fetchOne(ctx context.Context, client *http.Client, ix *Index, p Package) (DownloadedPackage, error) {
	t := ix.Target
	fileName := path.Base(p.Filename)
	dir := filepath.Join(s.CacheDir, "docker", t.Distro, t.Release, t.Arch, p.Name, reCacheSafe.ReplaceAllString(p.Version, "_"))
	dst := filepath.Join(dir, fileName)

	s.mu.Lock()
	defer s.mu.Unlock()

	if size, sum, err := fileSizeAndSHA256(dst); err == nil && sum == p.SHA256 && (p.Size <= 0 || size == p.Size) {
		return DownloadedPackage{
			Name:      p.Name,
			Version:   p.Version,
			FileName:  fileName,
			LocalPath: dst,
			SHA256:    sum,
			Size:      size,
		}, nil
	}

	if err := os.MkdirAll(dir, 0o700); err != nil {
		return DownloadedPackage{}, err
	}
	tmp, err := os.CreateTemp(dir, ".part-*")
	if err != nil {
		return DownloadedPackage{}, err
	}
	tmpPath := tmp.Name()
	cleanupTmp := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ix.repoURL+"/"+p.Filename, nil)
	if err != nil {
		cleanupTmp()
		return DownloadedPackage{}, err
	}
	resp, err := client.Do(req)
	if err != nil {
		cleanupTmp()
		return DownloadedPackage{}, fmt.Errorf("下载 %s 失败: %w", fileName, err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		cleanupTmp()
		return DownloadedPackage{}, fmt.Errorf("下载 %s 返回 HTTP %d", fileName, resp.StatusCode)
	}

	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, h), io.LimitReader(resp.Body, maxPackageSize+1))
	if err != nil {
		cleanupTmp()
		return DownloadedPackage{}, fmt.Errorf("写入 %s 失败: %w", fileName, err)
	}
	if n > maxPackageSize {
		cleanupTmp()
		return DownloadedPackage{}, fmt.Errorf("%s 超过大小限制", fileName)
	}
	if p.Size > 0 && n != p.Size {
		cleanupTmp()
		return DownloadedPackage{}, fmt.Errorf("%s 大小不一致: 收到 %d，期望 %d", fileName, n, p.Size)
	}
	sum := hex.EncodeToString(h.Sum(nil))
	if sum != p.SHA256 {
		cleanupTmp()
		return DownloadedPackage{}, fmt.Errorf("%s SHA256 校验失败: %s != %s", fileName, sum, p.SHA256)
	}
	if err := tmp.Chmod(0o600); err != nil {
		cleanupTmp()
		return DownloadedPackage{}, err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return DownloadedPackage{}, err
	}
	if err := os.Rename(tmpPath, dst); err != nil {
		_ = os.Remove(tmpPath)
		return DownloadedPackage{}, err
	}

	return DownloadedPackage{
		Name:      p.Name,
		Version:   p.Version,
		FileName:  fileName,
		LocalPath: dst,
		SHA256:    sum,
		Size:      n,
	}, nil
}

func (p Package) check() error {
	if !reSHA256.MatchString(p.SHA256) {
		return fmt.Errorf("软件包 %s %s 的 sha256 格式不合法", p.Name, p.Version)
	}
	if err := checkRelPath(p.Filename); err != nil {
		return err
	}
	if !rePkgFile.MatchString(path.Base(p.Filename)) {
		return fmt.Errorf("软件包 %s 文件名异常: %q", p.Name, path.Base(p.Filename))
	}
	return nil
}

func checkRelPath(p string) error {
	if p == "" || strings.HasPrefix(p, "/") || strings.ContainsAny(p, "\\?#%") || strings.Contains(p, "://") {
		return fmt.Errorf("仓库路径不合法: %q", p)
	}
	for _, seg := range strings.Split(p, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return fmt.Errorf("仓库路径不合法: %q", p)
		}
	}
	return nil
}

func comparePackage(a, b Package) int {
	if c := compareVersions(a.Upstream, b.Upstream); c != 0 {
		return c
	}
	ra, rb := leadingInt(a.Revision), leadingInt(b.Revision)
	switch {
	case ra > rb:
		return 1
	case ra < rb:
		return -1
	}
	return strings.Compare(a.Revision, b.Revision)
}

func compareVersions(a, b string) int {
	ap := strings.Split(a, ".")
	bp := strings.Split(b, ".")
	for i := 0; i < 3; i++ {
		var ai, bi int
		if i < len(ap) {
			ai, _ = strconv.Atoi(ap[i])
		}
		if i < len(bp) {
			bi, _ = strconv.Atoi(bp[i])
		}
		if ai != bi {
			if ai > bi {
				return 1
			}
			return -1
		}
	}
	return 0
}

func leadingInt(s string) int {
	i := 0
	for i < len(s) && s[i] >= '0' && s[i] <= '9' {
		i++
	}
	n, _ := strconv.Atoi(s[:i])
	return n
}

func httpGet(ctx context.Context, client *http.Client, rawURL string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d (%s)", resp.StatusCode, rawURL)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(body)) > limit {
		return nil, fmt.Errorf("响应体超过限制 (%d 字节)", limit)
	}
	return body, nil
}

func getVerified(ctx context.Context, client *http.Client, rawURL, wantSHA string, wantSize, limit int64) ([]byte, error) {
	body, err := httpGet(ctx, client, rawURL, limit)
	if err != nil {
		return nil, err
	}
	if wantSize > 0 && int64(len(body)) != wantSize {
		return nil, fmt.Errorf("%s 大小不匹配: 收到 %d，期望 %d", path.Base(rawURL), len(body), wantSize)
	}
	if got := sha256Hex(body); got != strings.ToLower(wantSHA) {
		return nil, fmt.Errorf("%s sha256 不匹配: %s != %s", path.Base(rawURL), got, wantSHA)
	}
	return body, nil
}

func decompress(body []byte, ext string) ([]byte, error) {
	var r io.Reader
	switch ext {
	case ".gz":
		zr, err := gzip.NewReader(bytes.NewReader(body))
		if err != nil {
			return nil, err
		}
		defer func() { _ = zr.Close() }()
		r = zr
	case ".bz2":
		r = bzip2.NewReader(bytes.NewReader(body))
	case ".zst":
		zr, err := zstd.NewReader(bytes.NewReader(body))
		if err != nil {
			return nil, err
		}
		defer zr.Close()
		r = zr
	case ".xml":
		return body, nil
	default:
		return nil, fmt.Errorf("不支持的索引压缩格式 %q", ext)
	}
	out, err := io.ReadAll(io.LimitReader(r, maxRepoIndexOpen+1))
	if err != nil {
		return nil, err
	}
	if len(out) > maxRepoIndexOpen {
		return nil, errors.New("解压后索引超过大小限制")
	}
	return out, nil
}

func sha256Hex(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

func fileSizeAndSHA256(file string) (int64, string, error) {
	f, err := os.Open(file)
	if err != nil {
		return 0, "", err
	}
	defer func() { _ = f.Close() }()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return 0, "", err
	}
	return n, hex.EncodeToString(h.Sum(nil)), nil
}

func parseDebControl(b []byte) []map[string]string {
	var out []map[string]string
	cur := map[string]string{}
	last := ""
	sc := bufio.NewScanner(bytes.NewReader(b))
	sc.Buffer(make([]byte, 64<<10), 4<<20)
	for sc.Scan() {
		line := strings.TrimRight(sc.Text(), "\r")
		if strings.TrimSpace(line) == "" {
			if len(cur) > 0 {
				out = append(out, cur)
				cur, last = map[string]string{}, ""
			}
			continue
		}
		if line[0] == ' ' || line[0] == '\t' {
			if last != "" {
				cur[last] += "\n" + strings.TrimSpace(line)
			}
			continue
		}
		k, v, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		last = strings.ToLower(strings.TrimSpace(k))
		cur[last] = strings.TrimSpace(v)
	}
	if len(cur) > 0 {
		out = append(out, cur)
	}
	return out
}

type releaseEntry struct {
	sha256 string
	size   int64
}

func parseReleaseSHA256(field string) map[string]releaseEntry {
	out := map[string]releaseEntry{}
	for _, line := range strings.Split(field, "\n") {
		f := strings.Fields(line)
		if len(f) != 3 || !reSHA256.MatchString(strings.ToLower(f[0])) {
			continue
		}
		size, err := strconv.ParseInt(f[1], 10, 64)
		if err != nil {
			continue
		}
		out[f[2]] = releaseEntry{sha256: strings.ToLower(f[0]), size: size}
	}
	return out
}

func debVersionParts(v string) (upstream, revision string) {
	if _, rest, ok := strings.Cut(v, ":"); ok {
		v = rest
	}
	if i := strings.LastIndex(v, "-"); i >= 0 {
		return v[:i], v[i+1:]
	}
	return v, ""
}
