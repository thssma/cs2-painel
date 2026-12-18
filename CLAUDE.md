# cs2-painel

Painel público do CS2 Skin Tracker, publicado no GitHub Pages. O código-fonte e a lógica ficam em `cs2-skin-tracker` (privado), que publica aqui automaticamente via GitHub Actions.

- Não editar à mão o que é gerado pela publicação automática: mudar no `cs2-skin-tracker`.
- Repositório **público**: nada de chaves (só chaves públicas/anon com RLS).
- UX: modo simples (Hoje, Minhas skins, Ajustes) + modo avançado. Sem telas novas.

## Arquivos
- `index.html`, `plan.js`, `sw.js` e `manifest.webmanifest` (PWA), `images.json`.
- `cs2-reader.mjs` + `start-cs2.sh`: leitor que roda no Android ligado 24h (inventário/DashSkins).
