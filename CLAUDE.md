# rpide

Raspberry Pi Pico 向けのデスクトップ IDE。Tauri v2（Rust）+ React + TypeScript 製で、macOS を対象とする。
対象ボードは Pico / Pico W / Pico 2 / Pico 2 W、ファームウェアは C/C++（Pico SDK）と MicroPython の両方を扱う。

このファイルは、方針・コマンド・構成が変わったら同じ変更の中で更新する。

## コマンド

```bash
scripts/check-env.sh                                # 必要なツールの確認（不足があれば終了コード 1）
make dev                                            # 開発起動
make app                                            # リリース版の .app を作成
make dmg                                            # .app と .dmg を作成
pnpm build                                          # 型チェックとフロントエンドのビルド
cargo clippy --manifest-path src-tauri/Cargo.toml   # Rust のチェック
cargo test --manifest-path src-tauri/Cargo.toml     # Rust のテスト（実機不要）
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored   # 全ボードの実ビルド（Pico SDK が必要）
```

変更後は `pnpm build`、`cargo clippy`、`cargo test` を通す。フロントエンドの自動テストはまだない。

## 構成

- `src/` — フロントエンド（React, Tailwind CSS v4, xterm.js, Monaco Editor）
  - `src/console/` — 統合コンソール。`session.ts` がバックエンドとの通信をまとめ、`TerminalView.tsx` が表示を担当する
  - `src/project/` — プロジェクトとボードの選択、ビルドと書き込みの進行（`useBuild.ts`）
- `src-tauri/src/` — バックエンド。Tauri コマンドは `lib.rs` の `generate_handler!` に登録する
  - `session.rs` — タブ 1 つ分の入出力。接続先の種類によらず共通で、`shell.rs` と `serial.rs` が接続先を開く
  - `project.rs` — プロジェクトの設定と UF2 の一覧。`firmware.rs` — ビルドと書き込みのコマンド
- `src-tauri/capabilities/` — フロントエンドに許可する Tauri の権限
- `scripts/check-env.sh` — 開発に必要なツールの一覧と確認

## 設計方針

- Tauri は v2 系を使う。crates.io には v3 のアルファ版もあるため、バージョンを上げるときは注意する。
- ローカルシェルは `portable-pty` で起動する。SSH は専用クレートを使わず、PTY 上で `ssh` を実行する（`~/.ssh/config` と SSH Agent をそのまま使うため）。
- コンソールの出力は `Channel` で生のバイト列として送り、終了だけを JSON で通知する。画面側は描画した分を `session_acknowledge` で返し、未描画が 512 KB を超えると読み取りを止める（大量出力で固まるのを防ぐため）。
- Git / GitHub の操作は `git` / `gh` コマンドを呼び出す。認証は `gh` に任せ、アプリではトークンを保持しない。
- AI 連携は `claude -p --output-format stream-json` を起動し、出力を Tauri の `Channel` で画面に流す。
- Pico の USB シリアルは DTR を有効にして接続する。1200bps で開閉すると BOOTSEL モードに入る。
- ビルドと書き込みは `shell::script` で実行する。Finder から起動したアプリには PATH や `PICO_SDK_PATH` がないため、ユーザーのログインシェルを経由する。スクリプトは固定とし、パスなどの値は必ず引数で渡す。
- 書き込みは、1200bps で BOOTSEL モードにしてから `picotool load` を使う。Pico SDK と MicroPython の両方で動くため、`picotool -f` は使わない。
- シリアルは、使用中のポートが消えたら戻るまで待って再接続する。書き込みもこの仕組みに任せている。
- 選んだボードは、開いたプロジェクトの `.rpide.json` に保存する。なければ `CMakeLists.txt` の `set(PICO_BOARD ...)` を使う。
- ファームウェアのビルド先はボードごとに分ける（例: `build_pico2_w/`）。`PICO_BOARD` は `pico` / `pico_w` / `pico2` / `pico2_w`。

## 開発ツールの管理

- ツールを追加・削除したら、`scripts/check-env.sh` と README の表を同じコミットで更新する。
- RISC-V 用コンパイラは任意で、現在は未導入。`check-env.sh` は導入されれば自動で検出する。
  - Pico SDK が探す名前は `riscv32-pico-elf` / `riscv32-unknown-elf` / `riscv32-corev-elf` / `riscv-none-elf`。Homebrew の `riscv64-elf-gcc` は対象外。
  - 置き場所は PATH の通った場所か `~/.pico-sdk/toolchain/<名前>/`。後者は SDK に `PICO_TOOLCHAIN_PATH` で渡す。
  - 導入したら、バージョンと入手元をここに追記する。

## 開発の進め方

1. Phase 1: 統合コンソール（ローカルシェルと USB シリアルのタブ切り替え）— 実装済み。Pico 実機でのシリアル通信と BOOTSEL 移行は未確認
2. Phase 2: ターゲット切り替え、ビルド、書き込み、シリアル再接続 — C/C++ は実装済み。実機での書き込みと再接続は未確認。MicroPython の転送（`mpremote`）は未着手
3. Phase 3: Claude Code のチャットとワンクリックレビュー
4. Phase 4: SDK・ライブラリ管理、GitHub 連携

## セキュリティ

リポジトリ（https://github.com/Toshiaki0315/rpide ）は **Public**。プッシュした内容は、すぐに誰でも見られるものとして扱う。

- 秘密情報（API キー、トークン、Wi-Fi のパスワード、署名鍵）をコード、設定、ログ、コミットメッセージに書かない。必要な設定項目は値を空にした `.env.example` で示す。
- `.gitignore` を `git add -f` で迂回しない。新しい種類の秘密ファイルや生成物を扱うときは、先に `.gitignore` に追加する。
- コミット前に `git status` と `git diff --cached` で、追加されるファイルと内容を確認する。
- プッシュ前に `git log -p origin/main..HEAD` で、途中のコミットも含めて確認する。後のコミットで消しても履歴には残る。
- 個人のパス（`/Users/<名前>/`）、メールアドレス、SSH の接続先、デバイスのシリアル番号を含めない。スクリーンショットやログの貼り付けにも注意する。
- 判断に迷うファイルはコミットせず、ユーザーに確認する。
- 秘密情報をコミットしてしまったら、履歴から消すだけでなく、必ず無効化して再発行する。
- 外部コマンドは引数を配列で渡し、ユーザー入力をシェル文字列に連結しない。
- `capabilities/` の権限は必要最小限にする。
- 未対応: Apple の署名と公証。証明書や認証情報はリポジトリに置かない。
- 未対応: `src-tauri/tauri.conf.json` の CSP が `null`（無効）。配布前に設定する。

## 言語

- コード、コメント、コミットメッセージ、PR は英語で書く。
- README とこのファイルは日本語で書く。
