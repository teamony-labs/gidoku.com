import { createRoute } from "honox/factory";

// 公開プロフィールページのキャッシュ設定
// ページ内にログイン中ユーザー(閲覧者)の情報を描画するため、
// 共有キャッシュ(CDN)には載せずブラウザキャッシュのみに留める
export default createRoute((c, next) => {
  c.header("Cache-Control", "private, max-age=60");
  return next();
});
