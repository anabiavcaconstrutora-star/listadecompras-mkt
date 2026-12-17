// Pesquisa de preços com o Claude (Claude Console / API da Anthropic).
// A chave fica guardada como segredo no Supabase (ANTHROPIC_API_KEY),
// nunca no site. Só usuários logados conseguem chamar esta função.
//
// Segredos opcionais:
//   MODELO      → padrão "claude-haiku-5-5" (o mais barato)
//   MAX_BUSCAS  → padrão 3 buscas na web por pesquisa

import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

function montarPrompt(q: string, detalhe?: string, qtd?: number) {
  return `Você é um pesquisador de preços para compras de uma construtora no Brasil.
Pesquise na internet AGORA ofertas à venda deste produto: "${q}".${detalhe ? `\nContexto: ${detalhe}.` : ""}${qtd ? `\nQuantidade necessária: ${qtd}.` : ""}
Procure em lojas brasileiras (Mercado Livre, Amazon Brasil, Magazine Luiza, Casas Bahia, Shopee, Leroy Merlin, MadeiraMadeira, Mobly, Tok&Stok e outras).
Traga de 5 a 10 ofertas diferentes do mesmo tipo de produto, de lojas ou anúncios diferentes.

MUITO IMPORTANTE sobre os links: cada link tem que abrir a PÁGINA DE UM PRODUTO (um anúncio só, onde dá para clicar em comprar).
Nunca use link de página de busca, lista, categoria ou vitrine.
Certo: produto.mercadolivre.com.br/MLB-123..., mercadolivre.com.br/nome/p/MLB123..., amazon.com.br/nome/dp/B0..., magazineluiza.com.br/nome/p/abc123/..., casasbahia.com.br/nome/p/123..., madeiramadeira.com.br/nome-123.html
Errado: lista.mercadolivre.com.br/..., /busca/..., /s?k=..., /b?node=..., /categoria/..., resultado-busca
Para achar páginas de produto, pesquise com termos como: ${q} site:produto.mercadolivre.com.br, ${q} amazon.com.br dp, ${q} magazineluiza.com.br p.
Se para uma oferta você só achar página de busca, NÃO inclua essa oferta.

Para cada oferta: título curto do anúncio, nome da loja, preço à vista em reais (número, ex. 1299.9), o link da página do produto (https) e, se aparecer na fonte, o link da foto do produto (https, termina em .jpg, .jpeg, .png ou .webp).
Em "obs" no máximo 4 palavras sobre o que vem (ex.: "inclui 4 cadeiras", "kit com 6"); vazio se não houver nada importante.
Use só preços e links que aparecem nas fontes. Não invente. Se não achar o preço ou a foto, use null.
Responda SOMENTE com JSON neste formato, sem texto antes ou depois:
{"ofertas":[{"titulo":"...","loja":"...","preco":0,"url":"https://...","imagem":null,"obs":"..."}],"resumo":"uma frase curta comparando as opções"}`;
}

// Link de página de busca/lista/categoria (não leva ao produto)
const BUSCA = [
  /lista\.mercadolivre/i, /\/busca(\/|\?|$)/i, /\/search/i, /[?&](k|q|query|termo|busca|text|ft)=/i,
  /\/s\?/i, /\/b\?/i, /\/b\/?$/i, /resultado-busca/i, /\/categoria/i, /\/departamento/i,
  /\/c\/[^/]+\/?$/i, /\/colecao/i, /\/collections?\//i, /\/listas?\//i,
];
// Formato de página de produto nas lojas grandes
const PRODUTO: Record<string, RegExp> = {
  "mercadolivre.com.br": /MLB-?\d{6,}|\/p\/MLB|\/up\/MLBU/i,
  "amazon.com.br": /\/(dp|gp\/product)\/[A-Z0-9]{8,}/i,
  "magazineluiza.com.br": /\/p\/[a-z0-9]{6,}/i,
  "magaluempresas.com.br": /\/p\/[a-z0-9]{6,}/i,
  "casasbahia.com.br": /\/p\/\d{5,}/i,
  "pontofrio.com.br": /\/p\/\d{5,}/i,
  "extra.com.br": /\/p\/\d{5,}/i,
  "madeiramadeira.com.br": /-\d{5,}\.html/i,
  "shopee.com.br": /-i\.\d+\.\d+|\/product\/\d+\/\d+/i,
  "leroymerlin.com.br": /_\d{6,}/i,
};

function ehProduto(url: unknown): boolean {
  if (typeof url !== "string" || !/^https:\/\//i.test(url)) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.pathname === "/" || u.pathname === "") return false;
  if (BUSCA.some((re) => re.test(url))) return false;
  const host = u.hostname.replace(/^www\.|^m\./, "");
  for (const [loja, re] of Object.entries(PRODUTO)) {
    if (host === loja || host.endsWith("." + loja)) return re.test(url);
  }
  return true; // lojas menores: aceita se não parece página de busca
}

function lerOfertas(blocos: any[]): { ofertas: Record<string, unknown>[]; resumo: string } {
  const texto = blocos
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("")
    .replace(/```(?:json)?/gi, "");
  const ini = texto.indexOf("{");
  const fim = texto.lastIndexOf("}");
  if (ini < 0 || fim <= ini) return { ofertas: [], resumo: "" };
  try {
    const v = JSON.parse(texto.slice(ini, fim + 1));
    return { ofertas: Array.isArray(v?.ofertas) ? v.ofertas : [], resumo: String(v?.resumo ?? "") };
  } catch {
    return { ofertas: [], resumo: "" };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "metodo" }, 405);

  try {
    // Confere se quem chamou está logado
    const auth = req.headers.get("Authorization") ?? "";
    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: auth } } },
    );
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return json({ erro: "nao_autorizado" }, 401);

    const corpo = await req.json().catch(() => ({}));
    const q = String(corpo?.q ?? "").trim().slice(0, 200);
    if (!q) return json({ erro: "consulta_vazia" }, 400);
    const detalhe = corpo?.detalhe ? String(corpo.detalhe).slice(0, 200) : undefined;
    const qtd = Number(corpo?.qtd) || undefined;

    const chave = Deno.env.get("ANTHROPIC_API_KEY");
    if (!chave) return json({ erro: "sem_chave" }, 500);
    const maxBuscas = Number(Deno.env.get("MAX_BUSCAS") ?? 3);

    // Uma rodada de conversa com o Claude (com continuação se a API pausar).
    // Sem "pensamento" (thinking): ele gastava o limite pensando e não escrevia a lista.
    const mensagens: any[] = [{ role: "user", content: montarPrompt(q, detalhe, qtd) }];
    const uso = { buscas: 0, entrada: 0, saida: 0 };
    async function rodada(buscas: number): Promise<{ blocos: any[]; parada: string } | Response> {
      const blocos: any[] = [];
      let parada = "";
      for (let volta = 0; volta < 3; volta++) {
        const resp = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "x-api-key": chave!,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: Deno.env.get("MODELO") ?? "claude-haiku-5-5",
            max_tokens: 4000,
            thinking: { type: "disabled" },
            tools: [{
              type: "web_search_20250305",
              name: "web_search",
              max_uses: buscas,
              user_location: {
                type: "approximate",
                city: "Vitória da Conquista",
                region: "Bahia",
                country: "BR",
                timezone: "America/Bahia",
              },
            }],
            messages: mensagens,
          }),
        });
        const r = await resp.json();
        if (!resp.ok) {
          const tipo = r?.error?.type ?? "";
          console.log("erro da API", tipo, r?.error?.message);
          return json({ erro: tipo === "rate_limit_error" ? "limite" : "api", detalhe: r?.error?.message ?? "" }, 502);
        }
        uso.buscas += r.usage?.server_tool_use?.web_search_requests ?? 0;
        uso.entrada += r.usage?.input_tokens ?? 0;
        uso.saida += r.usage?.output_tokens ?? 0;
        blocos.push(...(r.content ?? []));
        mensagens.push({ role: "assistant", content: r.content });
        parada = r.stop_reason ?? "";
        if (parada !== "pause_turn") break; // busca longa: a API pede para continuar
      }
      return { blocos, parada };
    }

    let res = await rodada(maxBuscas);
    if (res instanceof Response) return res;
    let { ofertas: todas, resumo } = lerOfertas(res.blocos);
    let boas = todas.filter((o) => ehProduto(o.url));
    const descartadas = todas.filter((o) => !ehProduto(o.url)).map((o) => String(o.url));

    // Poucos links de produto: pede uma vez para achar as páginas dos produtos
    if (boas.length < 4 && res.parada !== "max_tokens") {
      mensagens.push({
        role: "user",
        content: `Estes links são páginas de busca ou lista, não de produto: ${descartadas.slice(0, 10).join(" , ") || "(nenhum link válido)"}.
Pesquise de novo e traga ofertas com link da PÁGINA DO PRODUTO (anúncio único), como produto.mercadolivre.com.br/MLB-..., amazon.com.br/.../dp/..., magazineluiza.com.br/.../p/....
Responda SOMENTE com o JSON completo, no mesmo formato, com todas as ofertas boas (as que já tinham link de produto também).`,
      });
      const res2 = await rodada(2);
      if (res2 instanceof Response) return res2;
      const v2 = lerOfertas(res2.blocos);
      const boas2 = v2.ofertas.filter((o) => ehProduto(o.url));
      const vistos = new Set(boas.map((o) => String(o.url)));
      for (const o of boas2) if (!vistos.has(String(o.url))) { boas.push(o); vistos.add(String(o.url)); }
      if (v2.resumo) resumo = v2.resumo;
      res = res2;
    }

    if (boas.length === 0) {
      console.log("sem ofertas de produto", res.parada, JSON.stringify(uso), descartadas.slice(0, 5));
      if (res.parada === "max_tokens") return json({ erro: "api", detalhe: "resposta cortada" }, 502);
    }

    const ofertas = boas.slice(0, 10);
    // Busca a foto de cada produto na própria página da loja (og:image)
    await Promise.allSettled(ofertas.map(async (o) => {
      const ok = (u: unknown) => typeof u === "string" && /^https:\/\//.test(u);
      if (ok(o.imagem)) return;
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 4000);
      try {
        const pg = await fetch(String(o.url), {
          signal: ctl.signal,
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
            "Accept-Language": "pt-BR,pt;q=0.9",
          },
        });
        const html = (await pg.text()).slice(0, 400000);
        const m = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)["']/i)
          ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i);
        if (m && ok(m[1])) o.imagem = m[1].replace(/&amp;/g, "&");
      } catch { /* sem foto */ } finally { clearTimeout(t); }
    }));
    return json({ ofertas, resumo, uso });
  } catch (e) {
    return json({ erro: "falha", detalhe: String(e) }, 500);
  }
});
