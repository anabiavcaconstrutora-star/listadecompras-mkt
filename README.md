# Compras · Marketing VCA

Lista de compras das obras do marketing da VCA Construtora: itens por obra, compras do marketing, clientes com pendências, devoluções, relatórios em PDF e pesquisa de preços.

- Site: https://anabiavcaconstrutora-star.github.io/listadecompras-mkt/
- Dados e login: Supabase (projeto `listadecompras-mkt`). Só entra quem for convidado.
- Pesquisa de preços: função `pesquisar-precos` no Supabase, que usa o Claude Haiku pela API da Anthropic. A chave fica só no Supabase, como segredo `ANTHROPIC_API_KEY`.

## Arquivos

- `index.html`: o app
- `config.js`: endereço e chave pública do Supabase
- `site.js`: ligação do app com o Supabase (login, dados em tempo real, pesquisa)
- `supabase/schema.sql`: tabela e regras de acesso
- `supabase/functions/pesquisar-precos/index.ts`: função de pesquisa de preços
