BUNDLE_DIR := src-tauri/target/release/bundle

.DEFAULT_GOAL := help
.PHONY: help dev app dmg

help: ## Show the available commands
	@awk -F ':.*## ' '/^[a-z]+:.*## / { printf "  make %-6s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

dev: node_modules ## Start the app in development mode
	pnpm tauri dev

app: node_modules ## Build the release app (.app)
	pnpm tauri build --bundles app
	@ls -d $(BUNDLE_DIR)/macos/*.app

# Without "app", Tauri deletes the .app after packing it into the disk image.
dmg: node_modules ## Build the app and the installer disk image (.dmg)
	pnpm tauri build --bundles app,dmg
	@ls $(BUNDLE_DIR)/dmg/*.dmg

# Reinstall packages only when the dependencies have changed.
node_modules: package.json pnpm-lock.yaml
	pnpm install --frozen-lockfile
	@touch $@
