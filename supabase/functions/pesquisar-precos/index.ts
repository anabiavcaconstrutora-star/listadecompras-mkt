// Pesquisa de preços com o Claude (Claude Console / API da Anthropic).
// A chave fica guardada como segredo no Supabase (ANTHROPIC_API_KEY),
// nunca no site. Só usuários logados conseguem chamar esta função.
//
// Segredos opcionais:
//   MODELO      → padrão "claude-haiku-5-5" (o mais barato)
//   MAX_BUSCAS  → padrão 2 buscas na web quando a IA é usada
//   LER_PAGINAS / SEGUNDA_RODADA → "sim" para a IA ler páginas ou pesquisar 2 vezes (gasta mais)
//   SERPER_API_KEY → chave do serper.dev. Com ela, a pesquisa usa o Google Shopping
//                    (sem IA). A IA só é usada se o Google não trouxer nenhuma oferta.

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
Procure em lojas brasileiras: Mercado Livre, Shopee, Amazon Brasil, Magazine Luiza, Casas Bahia, Leroy Merlin, MadeiraMadeira, Mobly, Tok&Stok e outras. Inclua ofertas da Shopee sempre que achar.
Traga de 10 a 15 ofertas diferentes do mesmo tipo de produto, de lojas ou anúncios diferentes. Pelo menos 10.

MUITO IMPORTANTE sobre os links: cada link tem que abrir a PÁGINA DE UM PRODUTO (um anúncio só, onde dá para clicar em comprar).
Nunca use link de página de busca, lista, categoria ou vitrine.
Certo: produto.mercadolivre.com.br/MLB-123..., mercadolivre.com.br/nome/p/MLB123..., shopee.com.br/nome-i.123.456, amazon.com.br/nome/dp/B0..., magazineluiza.com.br/nome/p/abc123/..., casasbahia.com.br/nome/p/123..., madeiramadeira.com.br/nome-123.html
Errado: lista.mercadolivre.com.br/..., /busca/..., /s?k=..., /b?node=..., /categoria/..., resultado-busca
Para achar páginas de produto, pesquise com termos como: ${q} site:produto.mercadolivre.com.br, ${q} site:shopee.com.br, ${q} amazon.com.br dp, ${q} magazineluiza.com.br p.
Se para uma oferta você só achar página de busca, NÃO inclua essa oferta.

O PREÇO é obrigatório em toda oferta. Se o preço não aparecer no resultado da busca, NÃO inclua a oferta.

Para cada oferta: título curto do anúncio, nome da loja, preço à vista em reais (número, ex. 1299.9) e o link da página do produto (https).
Em "obs" no máximo 4 palavras sobre o que vem (ex.: "inclui 4 cadeiras", "kit com 6"); vazio se não houver nada importante.
Use só preços e links que aparecem nas fontes. Não invente.
Responda SOMENTE com JSON neste formato, sem texto antes ou depois:
{"ofertas":[{"titulo":"...","loja":"...","preco":0,"url":"https://...","obs":"..."}],"resumo":"uma frase curta comparando as opções"}`;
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

const temPreco = (o: Record<string, unknown>) => {
  const p = typeof o.preco === "string" ? parseFloat(o.preco.replace(/\./g, "").replace(",", ".")) : o.preco;
  if (typeof p === "number" && p > 0) { o.preco = p; return true; }
  return false;
};
const boa = (o: Record<string, unknown>) => ehProduto(o.url) && temPreco(o);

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

// Preço em texto do Google ("R$ 1.299,90", "R$ 39,90/un") → número
function numeroPreco(v: unknown): number | null {
  if (typeof v === "number") return v > 0 ? v : null;
  if (typeof v !== "string") return null;
  const m = v.replace(/\s/g, "").match(/(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,2}))?/);
  if (!m) return null;
  const n = parseFloat(m[1].replace(/\./g, "") + (m[2] ? "." + m[2] : ""));
  return n > 0 ? n : null;
}

// Pesquisa direto no Google Shopping pelo serper.dev (sem IA)
async function googleShopping(q: string, chave: string) {
  const resp = await fetch("https://google.serper.dev/shopping", {
    method: "POST",
    headers: { "X-API-KEY": chave, "Content-Type": "application/json" },
    body: JSON.stringify({ q, gl: "br", hl: "pt-br", location: "Vitoria da Conquista, State of Bahia, Brazil" }),
  });
  const r = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    console.log("erro serper", resp.status, JSON.stringify(r).slice(0, 300));
    return null;
  }
  const lista: any[] = Array.isArray(r?.shopping) ? r.shopping : [];
  const vistos = new Set<string>();
  const ofertas = lista
    .map((o) => ({
      titulo: String(o?.title ?? "").slice(0, 160),
      loja: String(o?.source ?? "").slice(0, 60),
      preco: numeroPreco(o?.price),
      url: typeof o?.link === "string" && /^https:\/\//.test(o.link) ? o.link : "",
      imagem: null,
      obs: typeof o?.delivery === "string" ? o.delivery.slice(0, 40) : "",
    }))
    .filter((o) => o.titulo && o.url && o.preco != null && !vistos.has(o.url) && (vistos.add(o.url), true))
    .sort((a, b) => (a.preco as number) - (b.preco as number))
    .slice(0, 20);
  return { ofertas, credits: r?.credits ?? null };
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

    // 1º tenta o Google Shopping (rápido, sem IA)
    const chaveSerper = Deno.env.get("SERPER_API_KEY");
    if (chaveSerper) {
      const g = await googleShopping(q, chaveSerper).catch((e) => { console.log("falha serper", String(e)); return null; });
      if (g && g.ofertas.length >= 1) {
        const lojas = new Set(g.ofertas.map((o) => o.loja)).size;
        return json({
          ofertas: g.ofertas,
          resumo: `${g.ofertas.length} ofertas do Google Shopping em ${lojas} ${lojas === 1 ? "loja" : "lojas"}.`,
          fonte: "google",
          uso: { google: 1 },
        });
      }
    }

    // Reserva (só em último caso, quando o Google não trouxe nada): pesquisa com o Claude, no modo econômico
    const chave = Deno.env.get("ANTHROPIC_API_KEY");
    if (!chave) return json({ erro: "sem_chave" }, 500);
    const maxBuscas = Number(Deno.env.get("MAX_BUSCAS") ?? 2);

    // Uma rodada de conversa com o Claude (com continuação se a API pausar).
    // Sem "pensamento" (thinking): ele gastava o limite pensando e não escrevia a lista.
    const mensagens: any[] = [{ role: "user", content: montarPrompt(q, detalhe, qtd) }];
    const uso: Record<string, number> = { buscas: 0, paginas: 0, entrada: 0, saida: 0 };
    let comFetch = Deno.env.get("LER_PAGINAS") === "sim"; // web_fetch desligado: gasta muitos tokens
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
            max_tokens: 3000,
            thinking: { type: "disabled" },
            tools: [...(comFetch ? [{
              type: "web_fetch_20250910",
              name: "web_fetch",
              max_uses: Number(Deno.env.get("MAX_PAGINAS") ?? 6),
              max_content_tokens: 6000,
            }] : []), {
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
        if (!resp.ok && comFetch && resp.status === 400 && /fetch/i.test(r?.error?.message ?? "")) {
          console.log("sem web_fetch:", r?.error?.message);
          comFetch = false; volta--; continue; // tenta de novo só com a busca
        }
        if (!resp.ok) {
          const tipo = r?.error?.type ?? "";
          console.log("erro da API", tipo, r?.error?.message);
          return json({ erro: tipo === "rate_limit_error" ? "limite" : "api", detalhe: r?.error?.message ?? "" }, 502);
        }
        uso.buscas += r.usage?.server_tool_use?.web_search_requests ?? 0;
        uso.paginas = (uso.paginas ?? 0) + (r.usage?.server_tool_use?.web_fetch_requests ?? 0);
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
    let boas = todas.filter(boa);
    const descartadas = todas.filter((o) => !boa(o)).map((o) => String(o.url));

    // Menos de 10 ofertas boas: pede uma vez para completar
    if (Deno.env.get("SEGUNDA_RODADA") === "sim" && boas.length < 10 && res.parada !== "max_tokens") {
      mensagens.push({
        role: "user",
        content: `Estas ofertas não servem porque o link não é de página de produto ou falta o preço: ${descartadas.slice(0, 10).join(" , ") || "(nenhuma oferta válida)"}.
Já temos ${boas.length} ofertas boas; preciso de pelo menos 10. Pesquise de novo (outras lojas e outros anúncios) e traga mais ofertas com link da PÁGINA DO PRODUTO (anúncio único) e com o preço, como produto.mercadolivre.com.br/MLB-..., shopee.com.br/...-i.123.456, amazon.com.br/.../dp/..., magazineluiza.com.br/.../p/.... Use web_fetch para ler o preço na página se precisar.
Responda SOMENTE com o JSON completo, no mesmo formato, com todas as ofertas boas (as que já tinham link de produto também).`,
      });
      const res2 = await rodada(3);
      if (res2 instanceof Response) return res2;
      const v2 = lerOfertas(res2.blocos);
      const boas2 = v2.ofertas.filter(boa);
      const vistos = new Set(boas.map((o) => String(o.url)));
      for (const o of boas2) if (!vistos.has(String(o.url))) { boas.push(o); vistos.add(String(o.url)); }
      if (v2.resumo) resumo = v2.resumo;
      res = res2;
    }

    if (boas.length === 0) {
      console.log("sem ofertas de produto", res.parada, JSON.stringify(uso), descartadas.slice(0, 5));
      if (res.parada === "max_tokens") return json({ erro: "api", detalhe: "resposta cortada" }, 502);
    }

    const ofertas = boas.slice(0, 20).map((o) => ({ ...o, imagem: null }));
    return json({ ofertas, resumo, uso, fonte: "claude" });
  } catch (e) {
    return json({ erro: "falha", detalhe: String(e) }, 500);
  }
});
