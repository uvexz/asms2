#!/usr/bin/env bash
# 交叉编译 asms2 VPS Agent 静态二进制并打包为 linux/amd64、linux/arm64 tar.gz。
# 用法：bash scripts/build-vps-agent.sh [输出目录，默认 dist/vps-agent]
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${1:-$ROOT_DIR/dist/vps-agent}"
AGENT_DIR="$ROOT_DIR/agent"
PKG_DIR="$AGENT_DIR/packaging"
VERSION="${VERSION:-$(git -C "$ROOT_DIR" describe --tags --always --dirty 2>/dev/null || echo dev)}"

mkdir -p "$OUT_DIR"

for arch in amd64 arm64; do
  pkg_name="asms2-vps-agent-linux-${arch}"
  stage_root="$OUT_DIR/staging-${arch}"
  pkg_dir="$stage_root/$pkg_name"
  rm -rf "$stage_root"
  mkdir -p "$pkg_dir"

  echo "Building ${pkg_name} (${VERSION})..."
  (
    cd "$AGENT_DIR"
    CGO_ENABLED=0 GOOS=linux GOARCH="$arch" \
      go build -trimpath -ldflags="-s -w -X main.version=${VERSION}" \
      -o "$pkg_dir/asms2-vps-agent" ./cmd/asms2-vps-agent
  )

  cp "$PKG_DIR/asms2-vps-agent.service" "$pkg_dir/"
  cp "$PKG_DIR/config.example.json" "$pkg_dir/"
  cp "$PKG_DIR/README.md" "$pkg_dir/README.md"
  cp "$PKG_DIR/install.sh" "$pkg_dir/install.sh"
  chmod 0755 "$pkg_dir/install.sh" "$pkg_dir/asms2-vps-agent"

  tar -C "$stage_root" -czf "$OUT_DIR/${pkg_name}.tar.gz" "$pkg_name"
  rm -rf "$stage_root"
done

(
  cd "$OUT_DIR"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum asms2-vps-agent-linux-*.tar.gz > SHA256SUMS
  else
    shasum -a 256 asms2-vps-agent-linux-*.tar.gz > SHA256SUMS
  fi
)

echo "Artifacts written to $OUT_DIR:"
ls -lh "$OUT_DIR"/*.tar.gz "$OUT_DIR/SHA256SUMS"
