# Database Migrations

## マイグレーション一覧

| ファイル                  | 説明                                          |
| ------------------------- | --------------------------------------------- |
| `0001_initial_schema.sql` | 初期スキーマ（users, books, tags, book_tags） |
| `0002_add_sessions.sql`   | セッション管理テーブル                        |

D1 の操作には [`cf`](https://developers.cloudflare.com/cf/) を使う。`cf d1` のコマンドは
データベース名ではなく ID を指定する（以下の `<DB_ID>` は `cloudflare.config.ts` の `DB` の `id`）。

| 環境       | DB_ID                                  |
| ---------- | -------------------------------------- |
| production | `49c64334-1ca7-4841-9b35-9d5a33ec2cd4` |
| staging    | `12802069-e41c-41f6-aa59-7a339d9f0744` |

## セットアップ手順

### 1. D1 データベースを作成

ローカル開発用の作成は不要（`.cloudflare/state` に自動で作成される）。

```bash
# 本番用
pnpm exec cf d1 create gidoku-db
```

### 2. cloudflare.config.ts に設定を追加

```ts
worker: {
  env: {
    DB: bindings.d1({ id: "<本番用のID>", name: "gidoku-db" }),
    KV: bindings.kv({ id: "<KV Namespace ID>" }),
  },
},
```

### 3. マイグレーションを実行

```bash
# ローカル環境（適用済みのものは d1_migrations テーブルに記録され、未適用分だけ実行される）
pnpm run db:migrate:local

# 本番環境（ファイルを毎回そのまま実行する。適用状況は記録されない）
pnpm run db:migrate:prod
```

### 4. サンプルデータを投入（Optional）

```bash
# セットアップスクリプトを実行してSQLを生成
pnpm run db:seed

# 生成されたSQLを実行
pnpm exec cf d1 raw <DB_ID> --local --sql="$(cat migrations/seed.sql)"
```

## 便利なコマンド

### データベースの状態を確認

```bash
# テーブル一覧
pnpm run db:console:local "SELECT name FROM sqlite_master WHERE type='table'"

# テーブルの内容を確認
pnpm run db:console:local "SELECT * FROM users"
```

### データベースをリセット

```bash
# ローカルの D1 データを削除してマイグレーションを再実行
pnpm run db:reset:local
```

## マイグレーションの追加方法

1. 新しいマイグレーションファイルを作成（連番を付ける）

```bash
pnpm exec cf d1 migrations create
# または
touch migrations/0003_add_new_feature.sql
```

2. SQL を記述

```sql
-- Migration: 0003_add_new_feature
-- Description: 新機能の説明
-- Created: YYYY-MM-DD

ALTER TABLE books ADD COLUMN new_column TEXT;
```

3. マイグレーションを実行

```bash
# ローカル
pnpm run db:migrate:local

# 本番（追加したファイルだけを実行する）
pnpm exec cf d1 raw <DB_ID> --sql="$(cat migrations/0003_add_new_feature.sql)"
```

`--sql` には必ず `--sql=...` の形で渡す。SQL が `--` のコメントで始まると、
`--sql "..."` の形ではオプションとして解釈されて失敗する。

## 注意事項

- マイグレーションは**一方向のみ**（ロールバック機能なし）
- 本番環境での実行は慎重に
- 大きな変更は段階的に実施
- バックアップを取ってから実行

## トラブルシューティング

### "database is locked" エラー

開発サーバー（`pnpm run dev`）を停止してから実行する。

### テーブルが見つからない

```bash
# テーブル一覧を確認
pnpm run db:console:local "SELECT name FROM sqlite_master WHERE type='table'"
```

### マイグレーションの順序を間違えた

```bash
# データベースをリセットして最初から実行
pnpm run db:reset:local
```
