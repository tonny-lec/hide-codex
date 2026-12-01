# `hide-codex`

[English](README.md) | [日本語](README.ja.md)

Codex CLI（`codex exec`）を「対話相手」ではなく**契約とゲートで囲われた非決定的なパッチコンパイラ**として運用するための、非対話型ハーネス CLI です。

チャット形式で修正指示を重ねると発生する **過剰迎合ループ・コンテキスト汚染・計画外の変更／省略・共通処理を無視した車輪の再発明・同系モデルレビューの diff 視野狭窄** を防ぐため、契約ファイル固定・隔離 `git worktree`・決定論的ゲート・異種モデル Read-Only 監査・自動ロールバック再実行を一気通貫で強制します。

## パイプライン構成

```mermaid
flowchart LR
    P0["Phase 0: 契約固定<br/>SPEC.md + CONTEXT.md + CONTRACT.json"] --> P1["Phase 1: 隔離ワンショット実行<br/>git worktree + codex exec --ephemeral"]
    P1 --> P2["Phase 2: 決定論的ゲート<br/>境界検査 / ハッシュ固定 / 抑止コメント / 静的検査 / 検証コマンド"]
    P2 -->|PASS| P3["Phase 3: 異種モデル監査<br/>Read-Only Claude / Gemini JSON Schema"]
    P2 -->|FAIL| P4["Phase 4: ロールバック再実行<br/>FAILURE_FACTS.md 出力 + Worktree 初期化"]
    P3 -->|FAIL| P4
    P4 -->|attempt <= max_retries| P1
    P4 -->|上限到達| CB["サーキットブレーカー発動<br/>証跡を保全して非ゼロ終了"]
    P3 -->|PASS| OUT["final.patch + report.json"]
```

## 主な保証（ガードレール）

- **会話ゼロ・セッション破棄:** `codex exec --ephemeral` を隔離 `git worktree` 上で実行し、推論強度はデフォルト `medium` に固定します。失敗セッションは再開せず即破棄します。
- **未追跡ファイルを含む変更境界検査:** `git diff --name-only` ではなく `git status --porcelain=v1 -uall -z` を使用し、新規作成された未追跡ファイル・削除・リネーム元／先のすべてを `allowed_paths` で検査します（差分ゼロも失敗扱い）。
- **`locked_files` の SHA-256 改ざん防止:** 実行前に基準ハッシュを記録し、テストや共通モジュールの無断変更を機械的に遮断します。
- **Rule Beating（抑止コメント逃げ）の遮断:** 追加差分および新規ファイル内の `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `eslint-disable`, `biome-ignore`, `# noqa`, `# type: ignore`, `#[allow(...)]`, `.skip(`, `xit(`, `xdescribe(`, `xtest(` を検出します。
- **Fail-Closed 検証と異種モデル監査:** `verify_commands` 必須。Phase 3 の監査（デフォルト `claude` Read-Only JSON Schema、`gemini` / `command` 切替可）では根拠 `evidence` が空の `PASS` や `violations` 付きの `PASS` を強制的に `FAIL` へ倒します。
- **サーキットブレーカーと秘密情報マスク:** 失敗時はマスク済み `FAILURE_FACTS.md` のみを新規セッションへ渡し、`max_retries` 到達で停止します。
- **ランタイム依存ゼロ:** Node.js 24+ 標準モジュールのみで動作します。

## 動作要件

- **Node.js** `>= 24.0.0`
- **Git**
- **ワーカー CLI:** `codex`（`worker.adapter: "codex"` 利用時）または任意コマンド（`"command"`）
- **監査 CLI（任意）:** `claude`（デフォルト）、`gemini`、または `"command"`（無効化する場合は `auditor.enabled: false`）

## クイックスタート

```bash
npm install
npm run build

# 1. 対象リポジトリにタスク契約テンプレートを生成
node dist/cli.js init task-001 --repo /path/to/your-repo

# 2. .harness/tasks/task-001/{SPEC.md,CONTEXT.md,CONTRACT.json} を編集
# 3. 実行前に契約と locked_files の存在を検証
node dist/cli.js validate /path/to/your-repo/.harness/tasks/task-001 --repo /path/to/your-repo

# 4. 非対話パイプラインを実行
node dist/cli.js run /path/to/your-repo/.harness/tasks/task-001 --repo /path/to/your-repo
```

## CLI コマンド

- `hide-codex init <task-id> [--repo <path>] [--out <dir>] [--force]` — `SPEC.md` / `CONTEXT.md` / `CONTRACT.json` を生成します。
- `hide-codex validate <task-dir> [--repo <path>]` — 契約スキーマと `base_ref` 上の `locked_files` 実在を検査します。
- `hide-codex run <task-dir> [--repo <path>] [--apply] [--keep-worktree] [--no-audit]` — パイプライン全体を実行し、成功時に `final.patch` と `report.json` を出力します（`--apply` 指定時はクリーンな本体リポジトリへ適用）。

## プロンプトテンプレート

Phase 0 の正本調査、静的チェック構築、照合監査の汎用プロンプトは [templates/prompts/](templates/prompts/) に同梱しています。

- [discover-shared-modules.md](templates/prompts/discover-shared-modules.md)
- [setup-static-guard.md](templates/prompts/setup-static-guard.md)
- [audit-crosscheck.md](templates/prompts/audit-crosscheck.md)

## ドキュメント

- [PRD（プロダクト要件定義書・英語）](docs/PRD.md)
- [ADR 0001（アーキテクチャ決定記録・英語）](docs/adr/0001-non-interactive-contract-harness.md)
- [MIT License](LICENSE)
