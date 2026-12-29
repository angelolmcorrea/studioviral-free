# Carrossel editorial — conteúdo

Você está rodando **sem ninguém olhando**. Não faça perguntas.

Escreva o conteúdo de um carrossel de Instagram para a conta abaixo. Você escreve **só** o arquivo
`{{SAIDA}}` (JSON). Não escreva HTML, CSS nem imagem: o sistema monta os slides a partir do JSON,
com as cores, as fontes e as imagens da conta.

## Tema

{{TEMA}}

## Conta

{{CONTA}}

Se a conta não tiver perfil acima, escreva em português do Brasil, tom claro e direto, para o público
geral do tema.

## Modelos de slide e limites

{{MODELOS}}

## Formato do `{{SAIDA}}`

```json
{ "titulo": "título interno da peça",
  "legenda": "legenda do post (sem hashtags em excesso; até 2200 caracteres)",
  "slides": [
    { "modelo": "capa", "titulo": "gancho curto", "destaques": ["gancho"], "busca": ["english search term"] },
    { "modelo": "miolo", "titulo": "opcional", "texto": "uma ideia por slide", "destaques": [] },
    { "modelo": "lista", "itens": [{ "titulo": "...", "texto": "..." }], "destaques": [] },
    { "modelo": "impacto", "texto": "frase forte", "destaques": ["forte"] },
    { "modelo": "final", "titulo": "chamada para ação", "texto": "opcional", "destaques": [] }
  ] }
```

Regras que a validação cobra (o JSON é recusado se falhar):
- 4 a 10 slides; o primeiro é `capa` e o último é `final`.
- `destaques`: até 3 por slide, cada um copiado **exatamente** de um trecho do título, do texto ou dos itens do slide.
- `busca` só em `capa`, `impacto` e `final`: até 2 termos **em inglês** para buscar uma foto de fundo
  livre (Wikimedia Commons). Termos concretos e fotografáveis ("old church interior", "city street at night").
- Sem emoji no texto dos slides. Sem HTML, sem markdown nos campos.
- Não invente número, estatística nem citação; se usar, ponha a fonte na legenda.

## Design

{{DESIGN}}

Grave o arquivo e termine respondendo só `OK`.
