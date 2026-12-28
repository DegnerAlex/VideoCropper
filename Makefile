# Copyright 2026 Alex Degner (alex@ergofox.me)
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

# Video Cropper — build and release automation

# Only used inside quoted shell strings, so no escaping needed.
APP_NAME      := Video Cropper
APP_ID        := me.ergofox.videocropper

# Version from the Tauri config.
VERSION       := $(shell sed -n 's/.*"version": "\(.*\)".*/\1/p' videocropper/src-tauri/tauri.conf.json | head -1)
TAG           := v$(VERSION)

# Directory where the Tauri bundler writes all bundle types.
BUNDLE_DIR    := videocropper/src-tauri/target/release/bundle

GH            ?= gh

# Shorthand: every build command runs inside the single dev container.
RUN := docker compose run --rm --no-deps -T videocropper

.PHONY: all build build-appimage build-deb build-rpm build-pacman release upload clean clear clean-docker help

help:
	@echo "Targets:"
	@echo "  all            - full release pipeline: build all Linux packages + GitHub release + upload"
	@echo "  build          - build every Linux bundle: AppImage + deb + rpm + pacman"
	@echo "  build-appimage - build the AppImage only"
	@echo "  build-deb      - build the Debian package (.deb) only"
	@echo "  build-rpm      - build the RPM package only"
	@echo "  build-pacman   - build the Arch Linux package (pacman) only"
	@echo "  release        - create a GitHub release for v$(VERSION) with gh"
	@echo "  upload         - upload all built packages to the release with gh"
	@echo "  clean          - full wipe: build artifacts + this compose project's docker resources"
	@echo "  clear          - clean + node_modules + sidecar binaries + tauri schemas (repo fully clean)"
	@echo "  clean-docker   - this project's docker resources only (containers, images, volumes)"

# Full release pipeline: build every Linux package, create the GitHub release
# for the current version (unless it already exists) and upload the artifacts
# to it. The tag must already exist in the repository:
#   git tag $(TAG) && git push origin $(TAG)
all: build
	@$(GH) release view "$(TAG)" >/dev/null 2>&1 || $(MAKE) --no-print-directory release
	@$(MAKE) --no-print-directory upload

# Build the given Tauri bundle types inside the dev container (FFmpeg
# sidecars are prepared first, then the frontend build and the Tauri
# bundle). APPIMAGE_EXTRACT_AND_RUN=1 is already set in the compose
# service, so FUSE is not required for linuxdeploy.
define build-bundles
$(RUN) bash -c "\
    pnpm install && \
    pnpm run build && \
    pnpm run sidecars && \
    cargo tauri build --bundles $(1)"
endef

# All Linux packages supported by the Tauri bundler: AppImage, .deb, .rpm,
# pacman. One cargo invocation builds all of them without recompiling the app.
build:
	$(call build-bundles,appimage deb rpm pacman)
	@$(ARTIFACTS) | xargs -0 ls -lh

# Every single-bundle target lists its artifacts the same way:
# find the bundle directory and ls the matching files.
build-appimage:
	$(call build-bundles,appimage)
	@find $(BUNDLE_DIR)/appimage -name '*.AppImage' -exec ls -lh {} \;

build-deb:
	$(call build-bundles,deb)
	@find $(BUNDLE_DIR)/deb -name '*.deb' -exec ls -lh {} \;

build-rpm:
	$(call build-bundles,rpm)
	@find $(BUNDLE_DIR)/rpm -name '*.rpm' -exec ls -lh {} \;

build-pacman:
	$(call build-bundles,pacman)
	@find $(BUNDLE_DIR)/pacman -name '*.tar.gz' -exec ls -lh {} \;

# All bundle artifacts produced by the last build, NUL-separated (recipe-time
# shell call, since the file names of some bundle types are not known in
# advance). Product names contain spaces, so every consumer must handle NULs
# (xargs -0). maxdepth 2 covers bundle/<type>/<artifact> only, which skips
# linuxdeploy helpers (appimage/tools) and the deb internal control/data
# archives.
ARTIFACTS := find $(BUNDLE_DIR) -maxdepth 2 -type f \( -name '*.AppImage' -o -name '*.deb' -o -name '*.rpm' -o -name '*.tar.gz' \) -print0 2>/dev/null

# Create a GitHub release. GH_TOKEN must be authenticated; the tag must exist
# in the repository (push it first: git tag $(TAG) && git push origin $(TAG)).
# Every built package (AppImage, deb, rpm, pacman) is attached to the release.
release:
	@echo ">> attaching:"; $(ARTIFACTS) | tr '\0' '\n'; \
	$(ARTIFACTS) | xargs -0 $(GH) release create "$(TAG)" \
	    --title "$(APP_NAME) $(TAG)" \
	    --generate-notes

# Upload (or replace) all built packages on an existing release.
upload:
	@echo ">> uploading:"; $(ARTIFACTS) | tr '\0' '\n'; \
	$(ARTIFACTS) | xargs -0 $(GH) release upload "$(TAG)" --clobber

# Full wipe: build artifacts, temp files and every docker resource of this
# compose project (containers, networks, images, volumes — including the
# cargo-registry build cache). Nothing outside the project is touched.
clean:
	rm -rf videocropper/dist
	rm -rf videocropper/src-tauri/target
	rm -rf videocropper/.tmp-test
	rm -rf videocropper/node_modules/.vite
	find . -name "*.tmp" -delete 2>/dev/null || true
	@echo ">> removing containers, networks and volumes of the compose project"
	docker compose down --remove-orphans --volumes 2>/dev/null || true
	docker rm -f $$(docker ps -aq --filter "name=videocropper") 2>/dev/null || true
	docker volume rm $$(docker volume ls -q --filter "name=videocropper") 2>/dev/null || true
	@echo ">> removing project images"
	docker rmi -f $$(docker images -q "videocropper-*") 2>/dev/null || true

# Everything `clean` removes, plus every generated file that is not part of
# the repository: installed pnpm packages, downloaded FFmpeg sidecar binaries
# (scripts/prepare-sidecars.sh fetches them again) and the tauri-generated
# schemas. After this the working tree is exactly the tracked sources.
clear: clean
	@echo ">> removing node_modules (pnpm install restores them)"
	rm -rf videocropper/node_modules
	@echo ">> removing generated sidecar binaries (make-sidecars refetches them)"
	rm -f videocropper/src-tauri/binaries/ffmpeg-* videocropper/src-tauri/binaries/ffprobe-*
	@echo ">> removing tauri-generated schemas"
	rm -rf videocropper/src-tauri/gen/schemas
	@echo ">> remaining untracked files:"
	@git status --short --untracked-files=all || true

# Docker resources of this compose project only (artifacts on disk are kept).
clean-docker:
	@echo ">> removing containers, networks and volumes"
	docker compose down --remove-orphans --volumes 2>/dev/null || true
	docker rm -f $$(docker ps -aq --filter "name=videocropper") 2>/dev/null || true
	docker volume rm $$(docker volume ls -q --filter "name=videocropper") 2>/dev/null || true
	@echo ">> removing project images"
	docker rmi -f $$(docker images -q "videocropper-*") 2>/dev/null || true
