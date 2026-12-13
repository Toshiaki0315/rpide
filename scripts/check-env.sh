#!/usr/bin/env bash
# Report the development tools rpide depends on.
# Exits with 1 if a required tool is missing; optional tools never fail the check.
# When a tool is added to or removed from the project, update this list.
set -u

missing=0

# Print the path of the first command found on PATH, or in the toolchain
# directory used by the Raspberry Pi Pico VS Code extension.
find_tool() {
  local name path
  for name in "$@"; do
    if path=$(command -v "$name"); then
      echo "$path"
      return 0
    fi
    for path in "$HOME"/.pico-sdk/toolchain/*/bin/"$name"; do
      if [ -x "$path" ]; then
        echo "$path"
        return 0
      fi
    done
  done
  return 1
}

# check <required|optional> <label> <version argument> <command>...
check() {
  local level=$1 label=$2 version_arg=$3 path
  shift 3
  if path=$(find_tool "$@"); then
    printf '  ok       %-22s %s (%s)\n' "$label" "$("$path" "$version_arg" 2>&1 | head -n 1)" "$path"
  elif [ "$level" = required ]; then
    printf '  MISSING  %s\n' "$label"
    missing=1
  else
    printf '  -        %-22s not installed (optional)\n' "$label"
  fi
}

echo "App"
check required "Rust" --version rustc
check required "Cargo" --version cargo
check required "Node.js" --version node
check required "pnpm" --version pnpm

echo "C/C++ firmware"
check required "CMake" --version cmake
check required "Ninja" --version ninja
check required "picotool" version picotool
check required "Arm GCC" --version arm-none-eabi-gcc
if command -v arm-none-eabi-gcc >/dev/null &&
  [ "$(arm-none-eabi-gcc -print-file-name=nosys.specs)" = nosys.specs ]; then
  echo "  MISSING  newlib for Arm GCC (install the gcc-arm-embedded cask)"
  missing=1
fi

sdk_version_file="${PICO_SDK_PATH:-}/pico_sdk_version.cmake"
if [ -n "${PICO_SDK_PATH:-}" ] && [ -f "$sdk_version_file" ]; then
  sdk_version=$(sed -nE 's/^[[:space:]]*set\(PICO_SDK_VERSION_(MAJOR|MINOR|REVISION) ([0-9]+)\).*/\2/p' "$sdk_version_file" | paste -sd. -)
  printf '  ok       %-22s %s (%s)\n' "Pico SDK" "$sdk_version" "$PICO_SDK_PATH"
else
  echo "  MISSING  Pico SDK (PICO_SDK_PATH does not point to an SDK)"
  missing=1
fi

# Only needed to build for the RP2350 RISC-V cores.
# The names match PICO_DEFAULT_GCC_TRIPLE in the SDK's pico_riscv_gcc.cmake.
check optional "RISC-V GCC" --version \
  riscv32-pico-elf-gcc riscv32-unknown-elf-gcc riscv32-corev-elf-gcc riscv-none-elf-gcc

echo "MicroPython"
check required "mpremote" version mpremote

echo "Integrations"
check required "Git" --version git
check required "GitHub CLI" --version gh
check required "Claude Code" --version claude

exit "$missing"
