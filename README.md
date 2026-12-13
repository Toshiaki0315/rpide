# rpide

Raspberry Pi Pico 向けのデスクトップ IDE（Tauri v2 + React + TypeScript）。
対象ボードは Pico / Pico W / Pico 2 / Pico 2 W です。

## 必要なツール

| 用途 | ツール |
| --- | --- |
| アプリ本体 | Xcode, Rust (stable), Node.js, pnpm |
| C/C++ ファームウェア | CMake, Ninja, Arm GNU Toolchain, picotool, Pico SDK |
| MicroPython | mpremote (`uv tool install mpremote`) |
| 連携 | git, gh, claude |
| 任意 | RISC-V GCC（Pico 2 系を RISC-V モードで使う場合のみ） |

揃っているかは次のコマンドで確認できます。

```bash
scripts/check-env.sh
```

環境変数 `PICO_SDK_PATH` に Pico SDK の場所を設定してください。
Arm GNU Toolchain は newlib を含む配布版が必要です（Homebrew の formula `arm-none-eabi-gcc` ではなく cask `gcc-arm-embedded`）。

## 開発

```bash
make dev
```

依存パッケージは、初回と更新があったときに自動でインストールされます。

## 使い方

起動するとローカルシェルのタブが開きます。「＋ シェル」「＋ シリアル」でタブを追加できます。

シリアルタブでは、ポートとボーレートを選んで「接続」を押します。
「BOOTSELで再起動」は、1200bps で接続し直して Pico を書き込みモードにします。
USB シリアルを有効にしたファームウェアか MicroPython が動いている必要があります。

## ビルドとチェック

```bash
pnpm build                                          # 型チェックとフロントエンドのビルド
cargo clippy --manifest-path src-tauri/Cargo.toml   # Rust のチェック
cargo test --manifest-path src-tauri/Cargo.toml     # Rust のテスト
```

## アプリの作成

```bash
make app   # src-tauri/target/release/bundle/macos/rpide.app
make dmg   # 上記に加えて src-tauri/target/release/bundle/dmg/ に .dmg を作成
```

Apple の開発者証明書による署名と公証には未対応です。ほかの Mac に配布すると、起動時に警告が出ます。

## 構成

- `src/` — フロントエンド（React, Tailwind CSS, xterm.js, Monaco Editor）
- `src-tauri/src/` — バックエンド（portable-pty, serialport, notify, tokio）
- `src-tauri/capabilities/` — フロントエンドに許可する Tauri の権限
- `scripts/check-env.sh` — 開発に必要なツールの確認
- `CLAUDE.md` — 設計方針と開発ルール

SSH は `portable-pty` から `ssh` を、Git/GitHub は `git` / `gh` を呼び出す方針のため、専用のクレートは入れていません。
