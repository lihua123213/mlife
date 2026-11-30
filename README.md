# Mlife · 雨夜的便利店街角，走两步才算数

Three.js 实时渲染的日式雨夜街角：湿沥青反射、雨丝、便利店 214 条 SKU、可步行人物、可撸的猫、可开的车、双地图。

- 线上演示：https://mlife-oe8bk7qf74i.qoder.zone （公开访问，点开即用）
- 参赛：2026 Qoder 高校创造力大赛 · LifeHack 生活娱乐赛道

## 运行

```bash
npm i
npm test          # node --test，49 个文件、472 项断言
npm run dev       # 本地开发
npm run build     # 生产构建（产物在 dist/）
```

`dist/` 为线上同款构建；`src/` 为全部源码；`tools/` 为取素材与验证脚本。

## 说明

- 桌面 WebGL2 作品，未适配手机端；仅验收 Edge/Chromium。
- 人物、猫、车三类模型来自公开素材，来源与许可见 [public/models/ASSET_PROVENANCE.json](public/models/ASSET_PROVENANCE.json) 与 [docs/tianchi-submission.md](docs/tianchi-submission.md) 附录。
- 本仓库仅用于参赛演示。
