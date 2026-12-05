# Fork-only: the dotfiles' herdr-app package builds with `make install`. It is `just install`
# plus the vendor/ghostty submodule, which a plain clone does not have yet.
.PHONY: install
install:
	git submodule update --init --recursive
	bash scripts/install-$(if $(filter Darwin,$(shell uname -s)),macos,linux)
