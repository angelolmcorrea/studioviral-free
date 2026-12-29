import type { FastifyInstance } from "fastify";
import { config } from "../config.js";

// Páginas públicas exigidas pela auditoria do TikTok (política de privacidade e termos de uso).
// Ficam fora de /api e fora do painel: abrem sem login, em HTML estático, sem script.
// Preencha OPERADOR_NOME e OPERADOR_CONTATO no .env. O texto é um modelo: confira com quem entende antes de usar.
const ATUALIZADO = "2026-12-29";

const escapar = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const OPERADOR = escapar(config.operadorNome) || "responsável por esta instalação";
const OPERADOR_EN = escapar(config.operadorNome) || "the operator of this installation";
const EMAIL = escapar(config.operadorContato);
const CONTATO = EMAIL ? `<a href="mailto:${EMAIL}">${EMAIL}</a>` : "o endereço informado pelo operador";
const CONTATO_EN = EMAIL ? `<a href="mailto:${EMAIL}">${EMAIL}</a>` : "the address provided by the operator";

const CSS = `body{font:16px/1.6 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1a1a1a}
h1{font-size:1.6rem}h2{font-size:1.15rem;margin-top:2rem}nav{margin-bottom:1.5rem;font-size:.9rem}a{color:#0b57d0}hr{margin:2.5rem 0;border:0;border-top:1px solid #ccc}`;

function pagina(titulo: string, corpo: string): string {
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo} | StudioViral</title>
<style>${CSS}</style>
</head>
<body>
<nav><a href="/privacidade">Privacidade / Privacy</a> · <a href="/termos">Termos / Terms</a></nav>
${corpo}
<p><small>Última atualização / Last updated: ${ATUALIZADO}</small></p>
</body>
</html>
`;
}

export const PAGINA_PRIVACIDADE = pagina("Política de Privacidade", `
<h1>Política de Privacidade</h1>
<p>O StudioViral é uma ferramenta usada por ${OPERADOR} para produzir e agendar publicações em redes sociais das próprias contas de ${OPERADOR}. Não é um serviço aberto ao público e não tem cadastro de visitantes.</p>

<h2>Quais dados tratamos</h2>
<ul>
<li><strong>Dados da conta do TikTok conectada:</strong> identificador da conta (open_id) e nome de exibição, obtidos pela autorização que o próprio titular concede (escopos <code>user.info.basic</code>, <code>video.publish</code> e <code>video.upload</code>).</li>
<li><strong>Chaves de acesso (tokens) do TikTok:</strong> guardadas no servidor, em arquivo com permissão restrita, para publicar em nome do titular.</li>
<li><strong>Conteúdo que o próprio operador envia:</strong> vídeos, legendas e horários de publicação.</li>
<li><strong>Registros técnicos:</strong> data e resultado de cada publicação.</li>
</ul>
<p>Não coletamos dados de quem assiste aos vídeos, não lemos mensagens, não acessamos seguidores nem outros vídeos da conta, e não usamos cookies de rastreamento nem anúncios.</p>

<h2>Para que usamos</h2>
<p>Somente para publicar, no horário combinado, os vídeos do titular na conta que ele mesmo conectou. Não vendemos, não alugamos e não compartilhamos esses dados com terceiros, exceto o TikTok, que os recebe para executar a publicação.</p>

<h2>Onde ficam e por quanto tempo</h2>
<p>Os dados ficam no servidor onde o operador instalou o StudioViral. As chaves de acesso são mantidas enquanto a conta estiver conectada; a renovação é automática e elas expiram no TikTok em até 365 dias. Vídeos e registros de publicação são mantidos enquanto forem necessários para operar o serviço e apagados sob pedido.</p>

<h2>Seus direitos</h2>
<p>O titular pode, a qualquer momento: (a) revogar o acesso em TikTok, Configurações e privacidade, Segurança e permissões, Apps e serviços; (b) pedir acesso, correção ou exclusão dos dados escrevendo para ${CONTATO}. Responderemos em até 15 dias.</p>

<h2>Contato</h2>
<p>${OPERADOR}: ${CONTATO}.</p>

<hr>
<h1>Privacy Policy</h1>
<p>StudioViral is a tool operated by ${OPERADOR_EN} to produce and schedule posts on social accounts owned by ${OPERADOR_EN}. It is not open to the public and has no visitor sign-up.</p>
<h2>Data we process</h2>
<ul>
<li><strong>Connected TikTok account data:</strong> account identifier (open_id) and display name, obtained through the authorization the account owner grants (scopes <code>user.info.basic</code>, <code>video.publish</code> and <code>video.upload</code>).</li>
<li><strong>TikTok access tokens:</strong> stored on our server in a permission-restricted file, used only to publish on the owner's behalf.</li>
<li><strong>Content the operator uploads:</strong> videos, captions and posting times.</li>
<li><strong>Technical logs:</strong> date and result of each post.</li>
</ul>
<p>We do not collect data about viewers, read messages, access followers or other videos of the account, and we use no tracking cookies or advertising.</p>
<h2>Purpose</h2>
<p>Only to publish the owner's videos, at the agreed time, to the account the owner connected. We do not sell, rent or share this data with third parties, except TikTok, which receives it to perform the post.</p>
<h2>Location and retention</h2>
<p>Data is stored on the server where the operator installed StudioViral. Access tokens are kept while the account stays connected and expire at TikTok within 365 days. Videos and post logs are kept while needed to run the service and deleted on request.</p>
<h2>Your rights</h2>
<p>The account owner can at any time revoke access in TikTok under Settings and privacy, Security and permissions, Apps and services, or request access, correction or deletion by writing to ${CONTATO_EN}. We reply within 15 days.</p>
`);

export const PAGINA_TERMOS = pagina("Termos de Uso", `
<h1>Termos de Uso</h1>
<p>Estes termos valem para o StudioViral, ferramenta usada por ${OPERADOR} para produzir e agendar publicações em redes sociais.</p>

<h2>1. Quem pode usar</h2>
<p>O acesso é restrito a usuários criados por ${OPERADOR}. Não há cadastro público. O TikTok só é conectado por quem é titular da conta ou tem autorização dele.</p>

<h2>2. O que o serviço faz</h2>
<p>Depois que o titular autoriza a conexão, o StudioViral envia vídeos para a conta dele no TikTok, no horário definido. O titular pode desconectar a conta a qualquer momento, no TikTok ou por pedido a nós.</p>

<h2>3. Conteúdo</h2>
<p>Quem envia o vídeo responde pelo conteúdo e declara ter direito de publicá-lo. O conteúdo deve respeitar as Diretrizes da Comunidade do TikTok e a lei. Podemos suspender uma publicação que as descumpra.</p>

<h2>4. Disponibilidade</h2>
<p>O serviço é oferecido como está, sem garantia de funcionamento contínuo. Publicações podem falhar por indisponibilidade do TikTok ou do nosso servidor; nesses casos tentamos reenviar ou avisamos o operador.</p>

<h2>5. Privacidade</h2>
<p>O tratamento de dados está descrito na <a href="/privacidade">Política de Privacidade</a>.</p>

<h2>6. Alterações e contato</h2>
<p>Podemos alterar estes termos; a data de atualização fica no fim da página. Dúvidas: ${CONTATO}.</p>

<hr>
<h1>Terms of Use</h1>
<p>These terms apply to StudioViral, a tool operated by ${OPERADOR_EN} to produce and schedule social media posts.</p>
<h2>1. Who can use it</h2>
<p>Access is restricted to users created by ${OPERADOR_EN}. There is no public sign-up. TikTok is connected only by the account owner or with the owner's authorization.</p>
<h2>2. What the service does</h2>
<p>Once the owner authorizes the connection, StudioViral uploads videos to the owner's TikTok account at the scheduled time. The owner may disconnect the account at any time, in TikTok or by asking us.</p>
<h2>3. Content</h2>
<p>Whoever uploads a video is responsible for it and confirms having the right to publish it. Content must follow TikTok's Community Guidelines and the law. We may suspend a post that does not.</p>
<h2>4. Availability</h2>
<p>The service is provided as is, with no uptime guarantee. Posts may fail if TikTok or our server is unavailable; we retry or notify the operator.</p>
<h2>5. Privacy</h2>
<p>Data handling is described in the <a href="/privacidade">Privacy Policy</a>.</p>
<h2>6. Changes and contact</h2>
<p>We may update these terms; the update date is at the bottom of the page. Questions: ${CONTATO_EN}.</p>
`);

export async function paginasLegaisRoutes(app: FastifyInstance): Promise<void> {
  const servir = (html: string) => async (_req: unknown, reply: import("fastify").FastifyReply) =>
    reply.header("cache-control", "no-cache").type("text/html; charset=utf-8").send(html);
  app.get("/privacidade", servir(PAGINA_PRIVACIDADE));
  app.get("/termos", servir(PAGINA_TERMOS));
}
