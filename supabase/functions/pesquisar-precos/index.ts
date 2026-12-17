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
Para cada oferta: título curto do anúncio, nome da loja, preço à vista em reais (número, ex. 1299.9), o link direto da página do produto (https) e, se aparecer na fonte, o link da foto do produto (https, termina em .jpg, .jpeg, .png ou .webp).
Em "obs" no máximo 4 palavras sobre o que vem (ex.: "inclui 4 cadeiras", "kit com 6"); vazio se não houver nada importante.
Use só preços e links que aparecem nas fontes. Não invente. Se não achar o preço ou a foto, use null.
Responda SOMENTE com JSON neste formato, sem texto antes ou depois:
{"ofertas":[{"titulo":"...","loja":"...","preco":0,"url":"https://...","imagem":null,"obs":"..."}],"resumo":"uma frase curta comparando as opções"}`;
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

    // Conversa com o Claude. Sem "pensamento" (thinking): ele gastava o limite
    // de resposta pensando e não chegava a escrever a lista.
    const mensagens: unknown[] = [{ role: "user", content: montarPrompt(q, detalhe, qtd) }];
    let r: any = null;
    const blocos: any[] = [];
    for (let volta = 0; volta < 3; volta++) {
      const resp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": chave,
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
            max_uses: Number(Deno.env.get("MAX_BUSCAS") ?? 3),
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
      r = await resp.json();
      if (!resp.ok) {
        const tipo = r?.error?.type ?? "";
        console.log("erro da API", tipo, r?.error?.message);
        return json({ erro: tipo === "rate_limit_error" ? "limite" : "api", detalhe: r?.error?.message ?? "" }, 502);
      }
      blocos.push(...(r.content ?? []));
      // Busca longa: a API pede para continuar de onde parou
      if (r.stop_reason !== "pause_turn") break;
      mensagens.push({ role: "assistant", content: r.content });
    }

    const texto = blocos
      .filter((b: { type: string }) => b.type === "text")
      .map((b: { text: string }) => b.text)
      .join("")
      .replace(/```(?:json)?/gi, "");
    const ini = texto.indexOf("{");
    const fim = texto.lastIndexOf("}");
    let v: { ofertas?: unknown[]; resumo?: string } = { ofertas: [] };
    if (ini >= 0 && fim > ini) {
      try { v = JSON.parse(texto.slice(ini, fim + 1)); } catch { v = { ofertas: [] }; }
    }
    if (!Array.isArray(v.ofertas) || v.ofertas.length === 0) {
      console.log("sem ofertas", r?.stop_reason, JSON.stringify(r?.usage), texto.slice(0, 500));
      if (r?.stop_reason === "max_tokens") return json({ erro: "api", detalhe: "resposta cortada" }, 502);
    }
    const ofertas = (Array.isArray(v.ofertas) ? v.ofertas : []).slice(0, 10) as Record<string, unknown>[];
    // Busca a foto de cada produto na própria página da loja (og:image)
    await Promise.allSettled(ofertas.map(async (o) => {
      const ok = (u: unknown) => typeof u === "string" && /^https:\/\//.test(u);
      if (ok(o.imagem) || !ok(o.url)) return;
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 4000);
      try {
        const pg = await fetch(String(o.url), {
          signal: ctl.signal,
          headers: { "User-Agent": "Mozilla/5.0 (compatible; ComprasVCA/1.0)", "Accept-Language": "pt-BR" },
        });
        const html = (await pg.text()).slice(0, 400000);
        const m = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)["']/i)
          ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i);
        if (m && ok(m[1])) o.imagem = m[1].replace(/&amp;/g, "&");
      } catch { /* sem foto */ } finally { clearTimeout(t); }
    }));
    return json({ ofertas, resumo: v.resumo ?? "", uso: r.usage ?? null });
  } catch (e) {
    return json({ erro: "falha", detalhe: String(e) }, 500);
  }
});
