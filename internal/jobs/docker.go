package jobs

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"ops-studio/internal/dockerrepo"
	"ops-studio/internal/remote"
)

type dockerPrepared struct {
	source          *dockerrepo.Source
	client          *http.Client
	index           *dockerrepo.Index
	pkgs            []dockerrepo.Package
	resolvedVersion string
	summary         string
}

func prepareDockerPlan(ctx context.Context, cacheDir string, values, params map[string]string) (*dockerPrepared, error) {
	target, err := dockerrepo.TargetFromProbe(
		values["os_id"],
		values["os_version_id"],
		values["os_codename"],
		values["arch"],
	)
	if err != nil {
		return nil, err
	}
	client, err := dockerrepo.NewHTTPClient(params["download_proxy"])
	if err != nil {
		return nil, err
	}
	src := &dockerrepo.Source{CacheDir: cacheDir}

	metaCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	ix, err := src.Index(metaCtx, client, target)
	if err != nil {
		return nil, err
	}
	resolvedVersion, pkgs, err := ix.Resolve(params["version"])
	if err != nil {
		return nil, err
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "[本地验签] Docker 官方仓库 (%s) GPG 签名校验通过，选中版本 %s：\n", target, resolvedVersion)
	for _, p := range pkgs {
		fmt.Fprintf(&sb, "  - %s %s (sha256: %s…)\n", p.Name, p.Version, p.SHA256[:12])
	}

	return &dockerPrepared{
		source:          src,
		client:          client,
		index:           ix,
		pkgs:            pkgs,
		resolvedVersion: resolvedVersion,
		summary:         sb.String(),
	}, nil
}

func (d *dockerPrepared) fetch(ctx context.Context) ([]remote.File, map[string]string, error) {
	fetchCtx, cancel := context.WithTimeout(ctx, 15*time.Minute)
	defer cancel()

	downloaded, err := d.source.Fetch(fetchCtx, d.client, d.index, d.pkgs)
	if err != nil {
		return nil, nil, err
	}

	localPaths := make(map[string]string, len(downloaded))
	for _, pkg := range downloaded {
		localPaths["files/pkgs/"+pkg.FileName] = pkg.LocalPath
	}

	var inline []remote.File
	if d.index.Target.Format == "rpm" {
		key, err := d.source.ArmoredRPMKey()
		if err != nil {
			return nil, nil, err
		}
		inline = append(inline, remote.File{Name: "files/pkgs/docker-rpm.asc", Content: key})
	}
	return inline, localPaths, nil
}
