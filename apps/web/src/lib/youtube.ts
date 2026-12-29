export const urlVideoYoutube = (videoId: string): string => `https://www.youtube.com/shorts/${encodeURIComponent(videoId)}`;

const ROTULOS: Record<string, string> = { private: "Privado", unlisted: "Não listado", public: "Público" };
export const rotuloPrivacidade = (p: string | null): string => (p === null ? "—" : (ROTULOS[p] ?? p));
